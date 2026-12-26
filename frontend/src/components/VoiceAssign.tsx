import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Mic } from "lucide-react";
import { Fragment, useRef, useState } from "react";
import { toast } from "sonner";
import { api, type Lookups } from "@/lib/api";
import { openMic, transcribe } from "@/lib/recorder";
import { day } from "@/lib/utils";
import { type Draft } from "@/pages/Allotment";
import { Button, Dialog } from "./ui";

type Result = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
type Recognition = { lang: string; interimResults: boolean; start(): void; stop(): void; abort(): void; onstart: () => void; onresult: (e: Result) => void; onerror: (e: { error: string }) => void; onend: () => void };
const Speech = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };

const SAY = {
  "en-IN": { ask: "Tell me the task.", employee: "Which employee?", client: "Which client?", category: "What type of work?", deadline: "By which date?", task: (t: Summary) => `${t.category} for ${t.client}, to ${t.who}, due ${t.due}, ${t.priority} priority. Say yes to assign, or no to cancel.`, done: "Task assigned.", no: "Cancelled. Nothing was assigned.", again: "Please say yes or no.", stop: "I could not understand. Nothing was assigned." },
  "hi-IN": { ask: "काम बताइए।", employee: "किस कर्मचारी को?", client: "कौन सा क्लाइंट?", category: "किस तरह का काम?", deadline: "कब तक?", task: (t: Summary) => `${t.client} का ${t.category}, ${t.who} को, ${t.due} तक, ${t.priority} priority. असाइन करने के लिए हाँ कहें, रद्द करने के लिए नहीं।`, done: "काम असाइन हो गया।", no: "रद्द किया। कुछ असाइन नहीं हुआ।", again: "हाँ या नहीं कहिए।", stop: "समझ नहीं आया। कुछ असाइन नहीं हुआ।" },
  "mr-IN": { ask: "काम सांगा.", employee: "कोणत्या कर्मचाऱ्याला?", client: "कोणता क्लायंट?", category: "कोणत्या प्रकारचे काम?", deadline: "कधीपर्यंत?", task: (t: Summary) => `${t.client} चे ${t.category}, ${t.who} यांना, ${t.due} पर्यंत, ${t.priority} priority. असाइन करण्यासाठी हो म्हणा, रद्द करण्यासाठी नाही म्हणा.`, done: "काम असाइन झाले.", no: "रद्द केले. काहीही असाइन झाले नाही.", again: "हो किंवा नाही म्हणा.", stop: "समजले नाही. काहीही असाइन झाले नाही." },
};
type Lang = keyof typeof SAY;
type Summary = { category: string; client: string; who: string; due: string; priority: string };

// Only a plain, whole "yes" assigns. Anything containing a "no", or anything else, does not.
const NO = ["no", "nahi", "nahin", "nako", "cancel", "stop", "not", "dont", "नहीं", "नही", "नाही", "नको", "रद्द", "नो", "मत"];
const YES = ["yes", "yeah", "yep", "confirm", "haan", "han", "ha", "ho", "hoy", "हाँ", "हां", "हा", "हो", "होय", "यस", "येस", "कन्फर्म"];
const FILLER = ["ok", "okay", "assign", "it", "please", "kar", "karo", "kara", "de", "do", "dya", "ji", "करो", "करा", "दो", "द्या", "जी", "असाइन", "ओके"];
export function answer(said: string): "yes" | "no" | "unclear" {
  const w = said.toLowerCase().replace(/'/g, "").split(/[^a-z\u0900-\u097f]+/).filter(Boolean);
  if (w.some((x) => NO.includes(x))) return "no";
  return w.some((x) => YES.includes(x)) && w.every((x) => YES.includes(x) || FILLER.includes(x)) ? "yes" : "unclear";
}

export function VoiceAssign({ lookups }: { lookups: Lookups }) {
  const qc = useQueryClient();
  const service = useQuery({ queryKey: ["voice-engine"], queryFn: () => api<{ cloud: boolean }>("/voice/engine"), staleTime: 60_000 });
  const [open, setOpen] = useState(false);
  const [lang, setLang] = useState<Lang>(() => { try { const v = localStorage.getItem("voice-lang"); return v && v in SAY ? (v as Lang) : "en-IN"; } catch { return "en-IN"; } });
  const [status, setStatus] = useState("");
  const [heard, setHeard] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [draft, setDraft] = useState<Draft & { n: number }>();
  const rec = useRef<Recognition | null>(null);
  const mic = useRef<Promise<Awaited<ReturnType<typeof openMic>>> | null>(null);
  const cloud = useRef(false);
  const [micName, setMicName] = useState("");
  const [level, setLevel] = useState(0);
  const [engine, setEngine] = useState("");
  const turn = useRef(0); // a new or closed conversation makes older steps stop

  const say = (text: string, l: Lang) => new Promise<void>((done) => {
    setStatus(text);
    if (!("speechSynthesis" in window)) return void setTimeout(done, 300);
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = l;
    const voices = speechSynthesis.getVoices();
    const voice = voices.find((v) => v.lang.replace("_", "-") === l) ?? (l === "mr-IN" ? voices.find((v) => v.lang.startsWith("hi")) : undefined);
    if (voice) u.voice = voice;
    // some browsers never report the end of speech: also notice when it has gone quiet
    let started = false, quiet = 0, waited = 0;
    const finish = () => { clearInterval(timer); done(); };
    const timer = setInterval(() => {
      waited += 200;
      if (speechSynthesis.speaking) { started = true; quiet = 0; } else quiet += 200;
      if ((started && quiet >= 400) || (!started && waited >= 2500) || waited >= 3000 + text.length * 110) finish();
    }, 200);
    u.onend = u.onerror = finish;
    speechSynthesis.speak(u);
  });

  // Backup recogniser built into the browser. Waits about 8 seconds for speech, reopening the microphone if the phone closes it early,
  // and stops soon after the speaker pauses.
  const builtIn = (l: Lang) => new Promise<string>((done, fail) => {
    const Make = Speech.SpeechRecognition ?? Speech.webkitSpeechRecognition;
    if (!Make) return fail(new Error("Voice is not available in this browser. Use Chrome."));
    const mine = turn.current, began = Date.now();
    setHeard(""); setReady(false);
    const open = () => {
      if (mine !== turn.current) return;
      const r = new Make();
      let said = "", pause: ReturnType<typeof setTimeout> | undefined, fatal = "";
      r.lang = l; r.interimResults = true;
      r.onstart = () => { setReady(true); navigator.vibrate?.(60); };
      r.onresult = (e) => {
        said = Array.from(e.results).map((x) => x[0].transcript).join(" ");
        setHeard(said);
        clearTimeout(pause);
        pause = setTimeout(() => r.stop(), 1800);
      };
      r.onerror = (e) => {
        if (e.error === "not-allowed" || e.error === "service-not-allowed") fatal = "Allow the microphone for this site, then tap Speak again.";
        else if (e.error === "network") fatal = "Voice needs a working internet connection. Check it and tap Speak again.";
        else if (e.error === "audio-capture") fatal = "The microphone is not available. Close other apps using it.";
      };
      r.onend = () => {
        clearTimeout(pause);
        if (fatal) { setReady(false); fail(new Error(fatal)); }
        else if (!said.trim() && Date.now() - began < 8000) setTimeout(open, 250);
        else { setReady(false); done(said.trim()); }
      };
      rec.current = r;
      // some phones never report back: give up instead of showing "Please wait" for ever
      const stuck = setTimeout(() => { r.onend = () => {}; r.abort(); setReady(false); fail(new Error("The phone's voice recognition did not respond. Tap Speak again.")); }, 14000);
      const ended = r.onend;
      r.onend = () => { clearTimeout(stuck); ended(); };
      try { r.start(); } catch { setReady(false); fail(new Error("Could not start the microphone. Tap Speak again.")); }
    };
    open();
  });

  async function hear(l: Lang, confirm = false): Promise<string> {
    if (!cloud.current) return builtIn(l);
    const mine = turn.current;
    setHeard(""); setReady(false);
    const opened = await record().catch(() => { throw new Error("Allow the microphone for this site, then tap Speak again."); });
    if (mine !== turn.current) return "";
    const audio = await opened.turn(() => { setStatus(""); setReady(true); navigator.vibrate?.(60); }, confirm);
    setReady(false);
    if (!audio || mine !== turn.current) { if (mine === turn.current) setStatus("No sound was heard."); return ""; }
    setStatus("Understanding…");
    try {
      const said = await transcribe(audio, l, confirm);
      setStatus(said ? "" : "Sound was heard, but no clear words."); setHeard(said);
      return said;
    } catch {
      cloud.current = false; release(); setEngine("Phone recognition (the speech service failed)");
      await say("Please repeat that.", "en-IN");
      return builtIn(l);
    }
  }
  const record = () => {
    if (!mic.current) {
      mic.current = openMic(setLevel);
      mic.current.then((m) => setMicName(m.name), () => { mic.current = null; });
    }
    return mic.current;
  };
  const release = () => { mic.current?.then((m) => m.close(), () => {}); mic.current = null; setLevel(0); };

  const understand = (text: string) => api<Draft>("/voice/draft", "POST", { text: text.slice(0, 500) });
  const gaps = (d: Draft) => ([["employee", d.employee_ids.length], ["client", d.client_id], ["category", d.category], ["deadline", d.deadline]] as const).filter(([, v]) => !v).map(([k]) => k);

  async function converse(l: Lang) {
    const mine = ++turn.current;
    const live = () => mine === turn.current;
    const step = async <T,>(p: Promise<T>) => { const v = await p; if (!live()) throw new Error("stopped"); return v; };
    const t = SAY[l];
    setBusy(true); setDraft(undefined); setHeard(""); setStatus("");
    try {
      const ask = async (question: string, confirm = false) => { await step(say(question, l)); return step(hear(l, confirm)); };
      setEngine(cloud.current ? "Whisper (Groq)" : "Phone recognition");
      let said = await step(hear(l));
      if (said.length < 2) said = await ask(t.ask);
      if (said.length < 2) { await say(t.stop, l); return; }
      const d = await step(understand(said));
      const show = () => setDraft({ ...d, missing: gaps(d), n: Date.now() });
      for (const field of gaps(d)) {
        for (let tries = 0; tries < 2 && gaps(d).includes(field); tries++) {
          show();
          const reply = await ask(t[field]);
          if (reply.length < 2) continue;
          const more = await step(understand(reply));
          if (field === "employee") d.employee_ids = more.employee_ids;
          else if (field === "client") d.client_id = more.client_id;
          else if (field === "category") d.category = more.category;
          else d.deadline = more.deadline;
          d.instructions = `${d.instructions}. ${reply}`;
        }
        if (gaps(d).includes(field)) break;
      }
      const client = lookups.clients.find((c) => c.id === d.client_id)?.name;
      if (client && d.category) d.title = `${d.category} for ${client}`;
      show();
      if (gaps(d).length) { await say(t.stop, l); return; }
      const who = lookups.employees.filter((e) => d.employee_ids.includes(e.id)).map((e) => e.name).join(", ");
      await step(say(t.task({ category: d.category!, client: client!, who, due: day(d.deadline!), priority: d.priority }), l));
      let reply = answer(await step(hear(l, true)));
      for (let tries = 0; reply === "unclear" && tries < 2; tries++) reply = answer(await ask(t.again, true));
      if (reply === "no") { await say(t.no, l); if (live()) close(); return; }
      if (reply !== "yes") { await say(t.stop, l); return; }
      const { missing: _, ...task } = d;
      await api("/assignments", "POST", { ...task, via: "voice" });
      qc.invalidateQueries(); toast.success("Task assigned");
      await say(t.done, l);
      if (live()) close();
    } catch (e) {
      if (live()) { setStatus((e as Error).message); toast.error((e as Error).message); }
    } finally {
      if (live()) { setBusy(false); release(); }
    }
  }

  function halt() {
    turn.current++;
    if (rec.current) { rec.current.onend = () => {}; rec.current.abort(); }
    window.speechSynthesis?.cancel();
    release();
    setBusy(false); setReady(false);
  }
  function close() { halt(); setOpen(false); setStatus(""); setHeard(""); setDraft(undefined); }
  async function start(l = lang) {
    halt();
    window.speechSynthesis?.speak(new SpeechSynthesisUtterance("")); // iPhone needs a tap before it will talk
    cloud.current = !!service.data?.cloud && !!window.MediaRecorder;
    if (cloud.current) record().catch(() => {}); // open the microphone inside the tap
    converse(l);
  }

  return (
    <>
      <Button size="sm" onClick={() => { setOpen(true); start(); }}><Mic className="size-4" />Speak task</Button>
      <Dialog open={open} onClose={close} title="Assign a task by voice" description="The task is read back to you. Say yes and it is assigned.">
        <div className="grid gap-4 text-center">
          {busy && cloud.current && (
            <div className="rounded-2xl bg-white/5 p-3">
              <div className="flex h-14 items-center justify-center gap-1" role="meter" aria-label="Microphone level" aria-valuenow={Math.round(level * 100)}>
                {[0.35, 0.55, 0.75, 0.9, 1, 0.9, 0.75, 0.55, 0.35].map((k, i) => <span key={i} className="w-2 rounded-full bg-cyan transition-all duration-100" style={{ height: `${8 + level * k * 48}px` }} />)}
              </div>
              <p className={ready ? "text-lg font-medium text-cyan" : "text-sm text-muted"}>{ready ? "● Recording. Speak now" : "Please wait…"}</p>
            </div>
          )}
          {busy && !cloud.current && (ready
            ? <p className="flex items-center justify-center gap-2 rounded-2xl bg-white/10 py-5 text-xl font-medium text-cyan"><Mic className="size-6 animate-pulse" />Speak now</p>
            : <p className="py-5 text-muted">Please wait…</p>)}
          {service.data && !service.data.cloud && <p role="alert" className="rounded-2xl border border-magenta/50 p-3 text-sm text-magenta">Basic phone recognition is in use, with no sound bar. For the sound bar and better listening, add GROQ_API_KEY in Render.</p>}
          <p role="status" className="min-h-6 text-cyan">{status}</p>
          {heard && <p className="text-sm text-muted">You said: {heard}</p>}
          {engine && <p className="text-xs text-muted">Using: {engine}{micName && `. Microphone: ${micName}`}</p>}
          {draft && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-2xl bg-white/5 p-4 text-left text-sm">
              {([
                ["To", lookups.employees.filter((u) => draft.employee_ids.includes(u.id)).map((u) => u.name).join(", ")],
                ["Client", lookups.clients.find((c) => c.id === draft.client_id)?.name],
                ["Work", draft.category],
                ["Due", draft.deadline && day(draft.deadline)],
                ["Priority", draft.priority],
              ] as const).map(([k, v]) => <Fragment key={k}><dt className="text-muted">{k}</dt><dd>{v || "—"}</dd></Fragment>)}
            </dl>
          )}
          {!busy && <Button className="justify-self-center" onClick={() => start()}><Mic className="size-4" />Speak</Button>}
          {!busy && !draft && <p className="text-sm text-muted">Say, for example: “Rahul, GST for Sharma Traders, tomorrow, urgent”</p>}
          <select className="field mx-auto max-w-48" aria-label="Spoken language" value={lang} onChange={(e) => { const l = e.target.value as Lang; halt(); setLang(l); setStatus(""); try { localStorage.setItem("voice-lang", l); } catch { /* not saved */ } }}>
            <option value="en-IN">English / Hinglish</option><option value="hi-IN">हिन्दी</option><option value="mr-IN">मराठी</option>
          </select>
        </div>
      </Dialog>
    </>
  );
}
