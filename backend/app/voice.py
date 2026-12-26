"""Turns a spoken or typed instruction into a task DRAFT. It never writes anything, and it leaves
a field empty when the words do not clearly identify it. English, Hindi, Marathi and Hinglish."""
import re
from datetime import date, timedelta
from difflib import SequenceMatcher

import requests
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import office_today, settings
from .db import get_db
from .models import CATEGORIES, Client, User
from .schemas_base import In
from .security import require_admin

router = APIRouter(prefix="/api/voice", tags=["voice"])

_CONS = dict(zip("कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसहळ",
                 "k kh g gh n ch chh j jh n t th d dh n t th d dh n p f b bh m y r l v sh sh s h l"
                 .split()))
_CATEGORY = (
    ("GSTR-3B", r"gstr[\s-]*3\s*b|3\s*b\b|three\s*b|थ्री\s*बी|३\s*बी"),
    ("GSTR-1", r"gstr[\s-]*(1|one)\b|जीएसटीआर\s*(1|वन)"),
    ("TDS", r"\bt\.?d\.?s\b|टीडीएस|टी\s*डी\s*एस"),
    ("Income Tax", r"income\s*tax|\bitr\b|इनकम\s*ट[ैॅ]क्स|आयकर|आयटीआर"),
    ("GST", r"\bgst|जीएसटी"),
    ("Audit", r"\baudit|ऑडिट|ओडिट"),
    ("Accounting", r"account|\btally\b|अकाउंट|अकाऊंट|टॅली|टैली"),
    ("Scanning", r"\bscan|स्कॅन|स्कैन"),
    ("Data Entry", r"data\s*entry|डेटा\s*एंट्री"),
    ("Certifications", r"certificat|सर्टिफिक|प्रमाणपत्र"),
)
_PRIORITY = (
    ("Urgent", r"urgent|asap|immediately|तातडी|अर्जंट|अर्जेंट|तुरंत|लगेच|jaldi|lagech"),
    ("High", r"high\s*priority|important|महत्त?्?वाच|ज़रूरी|जरूरी|zaroori"),
    ("Low", r"low\s*priority|no\s*rush"),
)
_DAYS = (r"monday|सोमवार", r"tuesday|मंगळवार|मंगलवार", r"wednesday|बुधवार",
         r"thursday|गुरुवार|गुरूवार", r"friday|शुक्रवार", r"saturday|शनिवार",
         r"sunday|रविवार")
_MONTHS = ("jan|जानेवारी|जनवरी", "feb|फेब्रुवारी|फरवरी", "mar|मार्च", "apr|एप्रिल|अप्रैल",
           "may|मे|मई", "jun|जून", "jul|जुलै|जुलाई", "aug|ऑगस्ट|अगस्त", "sep|सप्टेंबर|सितंबर",
           "oct|ऑक्टोबर|अक्टूबर", "nov|नोव्हेंबर|नवंबर", "dec|डिसेंबर|दिसंबर")
_SUFFIX = ("साठी", "कडे", "ला", "ना", "चा", "ची", "चे", "को")
_GENERIC = {"pvt", "private", "ltd", "limited", "llp", "and", "co", "company", "the", "of",
            "enterprises", "enterprise", "industries", "traders", "services", "associates"}
_DEVA_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")


def words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9\u0900-\u097f]+", text.lower())


def _skeleton(word: str) -> str:
    """Consonant outline, so that राहुल and Rahul compare as the same name."""
    if re.search(r"[\u0900-\u097f]", word):
        word = "".join(_CONS.get(c, "n" if c == "ं" else "") for c in word)
    word = word.replace("ph", "f").replace("w", "v")
    word = re.sub(r"(?<=[bcdgjkpst])h", "", word)
    return re.sub(r"(.)\1+", r"\1", re.sub(r"[aeiouy]", "", word))


def _heard(part: str, spoken: list[str]) -> bool:
    for w in spoken:
        if re.search(r"[\u0900-\u097f]", w):
            forms = [w] + [w[:-len(s)] for s in _SUFFIX if w.endswith(s)]
            if len(_skeleton(part)) >= 2 and _skeleton(part) in map(_skeleton, forms):
                return True
        elif w == part or (len(part) >= 4 and SequenceMatcher(None, w, part).ratio() >= 0.85):
            return True
    return False


def match_people(people: list, spoken: list[str]) -> tuple[list[int], bool]:
    hits = {p.id: {x for x in words(p.name) if len(x) >= 3 and _heard(x, spoken)} for p in people}
    chosen, unclear = [], False
    for pid, found in hits.items():
        if not found:
            continue
        # someone else explains the same words at least as well: do not pick between them
        if any(o != pid and found <= other for o, other in hits.items()):
            unclear = True
        else:
            chosen.append(pid)
    return chosen, unclear


def match_client(clients: list, spoken: list[str]) -> tuple[int | None, bool]:
    scored = []
    for c in clients:
        parts = [x for x in words(c.name) if x not in _GENERIC] or words(c.name)
        found = sum(_heard(x, spoken) for x in parts)
        if found:
            full = sum(_heard(x, spoken) for x in words(c.name))
            scored.append(((found, full, found / len(parts)), c.id))
    if not scored:
        return None, False
    scored.sort(reverse=True)
    if len(scored) > 1 and scored[0][0] == scored[1][0]:
        return None, True
    return scored[0][1], False


def find_date(text: str, today: date) -> date | None:
    t = f" {text.lower().translate(_DEVA_DIGITS)} "
    edge = lambda p: rf"(?<![a-z\u0900-\u097f])(?:{p})(?![a-z\u0900-\u097f])"
    for i, month in enumerate(_MONTHS, 1):
        name = rf"(?:{month})[a-z\u0900-\u097f]*"
        m = (re.search(rf"(\d{{1,2}})(?:st|nd|rd|th)?\s*(?:of\s+)?{name}", t)
             or re.search(rf"{edge(name)}\s*(\d{{1,2}})(?!\d)", t))
        if m:
            try:
                found = date(today.year, i, int(m.group(1)))
                return found if found >= today else found.replace(year=today.year + 1)
            except ValueError:
                return None
    if re.search(edge(r"day after tomorrow|parso|parva|परवा|परसों"), t):
        return today + timedelta(days=2)
    if re.search(edge(r"tomorrow|udya|kal|उद्या|कल"), t):
        return today + timedelta(days=1)
    if re.search(edge(r"today|aaj|aj|आज"), t):
        return today
    m = re.search(r"(?:in\s+)?(\d{1,2})\s*(?:days?|दिन|दिवस)", t)
    if m:
        return today + timedelta(days=int(m.group(1)))
    for i, name in enumerate(_DAYS):
        if re.search(name, t):
            return today + timedelta(days=(i - today.weekday()) % 7)
    return None


def closest(rows: list, spoken: list[str]) -> int | None:
    """For an answer to "which employee / client?": the one clearly nearest name, even if the
    speech service misspelt it. It is read back and needs a yes before anything is assigned."""
    def score(row):
        parts = [x for x in words(row.name) if x not in _GENERIC] or words(row.name)
        return max((SequenceMatcher(None, _skeleton(p) if len(_skeleton(p)) > 2 else p,
                                    _skeleton(w) if len(_skeleton(p)) > 2 else w).ratio()
                    for p in parts for w in spoken), default=0)
    ranked = sorted(((score(r), r.id) for r in rows), reverse=True)
    if ranked and ranked[0][0] >= 0.66 and (len(ranked) == 1 or ranked[0][0] - ranked[1][0] >= 0.15):
        return ranked[0][1]
    return None


def understand(text: str, employees: list, clients: list, today: date,
               expect: str = "") -> dict:
    spoken = words(text)
    who, who_unclear = match_people(employees, spoken)
    client_id, client_unclear = match_client(clients, spoken)
    if expect == "employee" and not who and not who_unclear:
        who = [x for x in [closest(employees, spoken)] if x]
    if expect == "client" and not client_id and not client_unclear:
        client_id = closest(clients, spoken)
    low = text.lower().translate(_DEVA_DIGITS)
    category = next((c for c, p in _CATEGORY if re.search(p, low)), None)
    priority = next((v for v, p in _PRIORITY if re.search(p, low)), "Medium")
    deadline = find_date(text, today)
    if expect == "deadline" and not deadline:  # "by which date?" "28th"
        m = re.fullmatch(r"\D{0,12}?(\d{1,2})(?:st|nd|rd|th)?\D{0,12}", low.strip())
        if m:
            try:
                deadline = today.replace(day=int(m.group(1)))
                if deadline < today:
                    nxt = (today.replace(day=1) + timedelta(days=32)).replace(day=1)
                    deadline = nxt.replace(day=int(m.group(1)))
            except ValueError:
                deadline = None
    client = next((c.name for c in clients if c.id == client_id), None)
    title = " for ".join(x for x in (category, client) if x) or text[:200]
    missing = []
    if who_unclear or not who:
        missing.append("Employee: more than one could be meant" if who_unclear else "Employee")
    if not client_id:
        missing.append("Client: more than one could be meant" if client_unclear else "Client")
    missing += [label for label, value in (("Category", category), ("Deadline", deadline))
                if not value]
    return {"employee_ids": who, "client_id": client_id, "category": category, "title": title[:200],
            "instructions": text, "deadline": deadline, "priority": priority, "missing": missing}


class SpokenIn(In):
    text: str = Field(min_length=2, max_length=500)
    expect: str = Field(default="", max_length=10)


@router.post("/draft")
def draft(body: SpokenIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    return understand(body.text,
                      db.scalars(select(User).where(User.role == "employee", User.is_active)).all(),
                      db.scalars(select(Client).where(~Client.is_archived)).all(),
                      office_today(), body.expect)


GROQ_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
_EXT = {"audio/webm": "webm", "audio/mp4": "mp4", "audio/ogg": "ogg", "audio/wav": "wav"}


@router.get("/engine")
def engine(admin: User = Depends(require_admin)):
    return {"cloud": bool(settings.groq_api_key)}


def _send(audio: bytes, kind: str, data: dict) -> dict:
    r = requests.post(GROQ_URL, headers={"Authorization": f"Bearer {settings.groq_api_key}"},
                      files={"file": (f"speech.{_EXT[kind]}", audio, kind)}, data=data, timeout=20)
    r.raise_for_status()
    return r.json()


async def _audio(request: Request) -> bytes:
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > 2_000_000:
            raise HTTPException(413, "Recording is too long")
    return bytes(body)


@router.post("/transcribe")
def transcribe(request: Request, audio: bytes = Depends(_audio), lang: str = "en",
               confirm: bool = False, db: Session = Depends(get_db),
               admin: User = Depends(require_admin)):
    """Speech to text. The recording is passed on and not stored."""
    kind = request.headers.get("content-type", "").split(";")[0]
    if not settings.groq_api_key or kind not in _EXT or lang not in ("en", "hi", "mr") or not audio:
        raise HTTPException(422, "Speech service is not available for this recording")
    data = {"model": settings.speech_model, "language": lang, "temperature": "0",
            "response_format": "verbose_json"}
    if not confirm:  # never hint the yes/no answer: a hint can be "heard" in plain noise
        names = db.scalars(select(User.name).where(User.role == "employee", User.is_active))
        clients = db.scalars(select(Client.name).where(~Client.is_archived))
        data["prompt"] = f"Staff: {', '.join(names)}. Clients: {', '.join(clients)}."[:500] + \
            f" Work: {', '.join(CATEGORIES[:6])}."
    try:
        result = _send(audio, kind, data)
    except requests.RequestException:
        raise HTTPException(502, "The speech service did not respond") from None
    parts = result.get("segments") or []
    # unsure it is speech AND unsure of the words; accented speech often fails only one of these
    noise = bool(parts) and all(p.get("no_speech_prob", 0) > 0.6 and
                                (confirm or p.get("avg_logprob", -1) < -0.8) for p in parts)
    return {"text": "" if noise else str(result.get("text", "")).strip()[:500]}
