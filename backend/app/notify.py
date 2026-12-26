"""Notification centre, Web Push to every registered device, and timed reminders."""
import base64
import hmac
import json
import logging
import threading
from datetime import timedelta
from urllib.parse import urlsplit

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import Field
from pywebpush import WebPushException, webpush
from sqlalchemy import delete, event, func, select, text, update
from sqlalchemy.orm import Session

from .config import office_today, settings
from .db import SessionLocal, get_db
from .models import Assignment, Event, Invoice, Notification, PushKey, PushSubscription, User
from .schemas_base import In
from .security import audit, current_user, require_admin

router = APIRouter(prefix="/api", tags=["notifications"])
log = logging.getLogger("worklog.push")
TOPICS = ("task", "review", "calendar", "payment", "announcement")
PUSH_HOSTS = ("fcm.googleapis.com", ".notify.windows.com", ".push.services.mozilla.com",
              ".push.apple.com")


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def keys(db: Session) -> PushKey:
    """One VAPID key pair per installation, created on first use and kept in the database."""
    row = db.get(PushKey, 1)
    if not row:
        db.execute(select(func.pg_advisory_xact_lock(727003)))
        row = db.get(PushKey, 1)
    if not row:
        key = ec.generate_private_key(ec.SECP256R1())
        row = PushKey(id=1,
                      private=b64(key.private_numbers().private_value.to_bytes(32, "big")),
                      public=b64(key.public_key().public_bytes(
                          serialization.Encoding.X962,
                          serialization.PublicFormat.UncompressedPoint)))
        db.add(row)
        db.commit()
    return row


def notify(db: Session, user_ids, topic: str, title: str, body: str, url: str,
           actor: int | None = None, key: str | None = None) -> None:
    """Adds to the centre; the push is sent only after the surrounding change commits."""
    for uid in dict.fromkeys(user_ids):
        user = db.get(User, uid)
        if not user or not user.is_active or uid == actor:
            continue
        if key and db.scalar(select(Notification.id).where(Notification.user_id == uid,
                                                           Notification.key == key)):
            continue
        db.add(Notification(user_id=uid, topic=topic, title=title[:200], body=body[:500],
                            url=url, key=key))
        if topic not in user.muted:
            db.info.setdefault("push", []).append(
                (uid, {"title": title[:120], "body": body[:200], "url": url}))


def admins(db: Session) -> list[int]:
    return list(db.scalars(select(User.id).where(User.role == "admin", User.is_active)))


def everyone(db: Session) -> list[int]:
    return list(db.scalars(select(User.id).where(User.is_active)))


def deliver(messages: list) -> None:
    try:
        with SessionLocal() as db:
            private = keys(db).private
            for uid, payload in messages:
                for sub in db.scalars(select(PushSubscription).where(
                        PushSubscription.user_id == uid)).all():
                    try:
                        webpush({"endpoint": sub.endpoint,
                                 "keys": {"p256dh": sub.p256dh, "auth": sub.auth}},
                                json.dumps(payload), vapid_private_key=private,
                                vapid_claims={"sub": settings.push_contact},
                                ttl=86400, timeout=10)
                    except WebPushException as e:
                        if e.response is not None and e.response.status_code in (404, 410):
                            db.delete(sub)  # the browser dropped this device
                        else:
                            log.warning("push failed: %s", e)
                    except Exception:  # one bad device must not stop the rest
                        log.exception("push failed")
            db.commit()
    except Exception:
        log.exception("push delivery failed")


@event.listens_for(SessionLocal, "after_commit")
def _send(session):
    messages = session.info.pop("push", None)
    if messages:
        threading.Thread(target=deliver, args=(messages,), daemon=True).start()


@event.listens_for(SessionLocal, "after_rollback")
def _discard(session):
    session.info.pop("push", None)


# ---------- timed reminders ----------

def run_due(db: Session) -> None:
    """Safe to call often: each reminder has a key, so it is created only once."""
    from .office import occurrences

    today = office_today()
    db.execute(select(func.pg_advisory_xact_lock(727004)))
    soon = today + timedelta(days=1)
    for a in db.scalars(select(Assignment).where(
            Assignment.cancelled_at.is_(None), Assignment.status != "Completed",
            Assignment.deadline <= soon)).unique():
        late = a.deadline < today
        notify(db, [a.employee_id] + (admins(db) if late else []), "task",
               "Task overdue" if late else "Deadline approaching",
               f"{a.title} ({a.client.name}), due {a.deadline:%d %b}", "/allotment",
               key=f"a{a.id}:{'late' if late else 'soon'}:{a.deadline}")
    for e in db.scalars(select(Event).where(Event.archived_at.is_(None),
                                            Event.kind != "note")).unique():
        for original, shown in occurrences(e, today, soon):
            if original.isoformat() in e.done:
                continue
            notify(db, [e.owner_id] if e.kind == "personal" else everyone(db), "calendar",
                   "Due today" if shown == today else "Due tomorrow", e.title,
                   f"/calendar?date={shown}", key=f"e{e.id}:{shown}")
    for i in db.scalars(select(Invoice).where(Invoice.archived_at.is_(None),
                                              Invoice.assigned_to_id.is_not(None),
                                              Invoice.due_date <= soon)).unique():
        if i.amount <= sum(r.amount for r in i.receipts if not r.reversed_at):
            continue
        late = i.due_date < today
        notify(db, [i.assigned_to_id], "payment",
               "Follow-up overdue" if late else "Follow-up due",
               f"{i.client.name}, invoice {i.number}", "/payments",
               key=f"i{i.id}:{'late' if late else 'soon'}:{i.due_date}")
    db.commit()


@router.get("/cron/reminders")
def cron(request: Request, db: Session = Depends(get_db)):
    """For an outside scheduler. It only creates reminders already due; no data is returned."""
    given = request.headers.get("x-cron-key") or request.query_params.get("key", "")
    if len(settings.cron_key) < 16 or not hmac.compare_digest(
            given.encode(), settings.cron_key.encode()):
        raise HTTPException(404, "Not found")
    run_due(db)
    return {"ok": True}


# ---------- centre, devices, preferences ----------


class Keys(In):
    p256dh: str = Field(min_length=20, max_length=200)
    auth: str = Field(min_length=8, max_length=100)


class SubscribeIn(In):
    endpoint: str = Field(max_length=1000)
    keys: Keys


class EndpointIn(In):
    endpoint: str = Field(max_length=1000)


class PrefsIn(In):
    muted: list[str] = Field(max_length=10)


class AnnounceIn(In):
    title: str = Field(min_length=3, max_length=120)
    body: str = Field(min_length=3, max_length=500)


@router.get("/notifications")
def centre(db: Session = Depends(get_db), user: User = Depends(current_user)):
    run_due(db)
    mine = Notification.user_id == user.id
    rows = db.scalars(select(Notification).where(mine).order_by(Notification.id.desc())
                      .limit(200)).all()
    return {"unread": db.scalar(select(func.count()).select_from(Notification)
                                .where(mine, Notification.read_at.is_(None))),
            "muted": user.muted, "topics": TOPICS,
            "items": [{"id": n.id, "topic": n.topic, "title": n.title, "body": n.body,
                       "url": n.url, "read": n.read_at is not None, "at": n.created_at}
                      for n in rows]}


@router.post("/notifications/read", status_code=204)
def read_all(db: Session = Depends(get_db), user: User = Depends(current_user)):
    db.execute(update(Notification).where(Notification.user_id == user.id,
                                          Notification.read_at.is_(None))
               .values(read_at=func.now()))
    db.commit()


@router.post("/notifications/{nid}/read", status_code=204)
def read_one(nid: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    row = db.get(Notification, nid)
    if not row or row.user_id != user.id:
        raise HTTPException(404, "Notification not found")
    row.read_at = row.read_at or func.now()
    db.commit()


@router.put("/notifications/preferences", status_code=204)
def preferences(body: PrefsIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    user.muted = sorted(set(body.muted) & set(TOPICS))
    db.commit()


@router.get("/push/key")
def public_key(db: Session = Depends(get_db), user: User = Depends(current_user)):
    return {"key": keys(db).public}


@router.post("/push/subscribe", status_code=204)
def subscribe(body: SubscribeIn, db: Session = Depends(get_db),
              user: User = Depends(current_user)):
    url = urlsplit(body.endpoint)
    host = url.hostname or ""
    if url.scheme != "https" or not any(
            host == h or (h.startswith(".") and host.endswith(h)) for h in PUSH_HOSTS):
        raise HTTPException(422, "This browser's notification service is not supported")
    db.execute(select(func.pg_advisory_xact_lock(727005)))
    row = db.scalar(select(PushSubscription).where(PushSubscription.endpoint == body.endpoint))
    if not row:
        row = PushSubscription(endpoint=body.endpoint)
        db.add(row)
    row.user_id, row.p256dh, row.auth = user.id, body.keys.p256dh, body.keys.auth
    db.commit()


@router.post("/push/unsubscribe", status_code=204)
def unsubscribe(body: EndpointIn, db: Session = Depends(get_db),
                user: User = Depends(current_user)):
    db.execute(delete(PushSubscription).where(PushSubscription.endpoint == body.endpoint,
                                              PushSubscription.user_id == user.id))
    db.commit()


@router.post("/push/test", status_code=204)
def test_push(db: Session = Depends(get_db), user: User = Depends(current_user)):
    notify(db, [user.id], "announcement", "Test notification",
           "Notifications are working on this device.", "/notifications")
    db.commit()


@router.post("/announcements", status_code=204)
def announce(body: AnnounceIn, request: Request, db: Session = Depends(get_db),
             admin: User = Depends(require_admin)):
    notify(db, everyone(db), "announcement", body.title, body.body, "/notifications",
           actor=admin.id)
    audit(db, request, admin.id, "announcement.sent", "announcement", 0, title=body.title)
    db.commit()
