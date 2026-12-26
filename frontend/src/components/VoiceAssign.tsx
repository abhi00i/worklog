import { useQueryClient } from "@tanstack/react-query";
import { Mic, Square } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { api, type Lookups } from "@/lib/api";
import { day } from "@/lib/utils";
import { AssignForm, type Draft } from "@/pages/Allotment";
import { Button, Dialog } from "./ui";

type Result = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
type Recognition = { lang: string; interimResults: boolean; start(): void; stop(): void; abort(): void; onresult: (e: Result) => void; onerror: (e: { error: string }) => void; onend: () => void };
const Speech = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };

const SAY = {
  "en-IN": { ask: "Tell me the task.", employee: "Which employee?", client: "Which client?", category: "What type of work?", deadline: "By which date?", task: (t: Summary) => `${t.category} for ${t.client}, to ${t.who}, due ${t.due}, ${t.priority} priority. Say yes to assign, or no to cancel.`, done: "Task assigned.", no: "Cancelled. Nothing was assigned.", again: "Please say yes or no.", stop: "I could not understand. Please check the screen." },
  "hi-IN": { ask: "काम बताइए।", employee: "किस कर्मचारी को?", client: "कौन सा क्लाइंट?", category: "किस तरह का काम?", deadline: "कब तक?", task: (t: Summary) => `${t.client} का ${t.category}, ${t.who} को, ${t.due} तक, ${t.priority} priority. असाइन करने के लिए हाँ कहें, रद्द करने के लिए नहीं।`, done: "काम असाइन हो गया।", no: "रद्द किया। कुछ असाइन नहीं हुआ।", again: "हाँ या नहीं कहिए।", stop: "समझ नहीं आया। स्क्रीन देखिए।" },
  "mr-IN": { ask: "काम सांगा.", employee: "कोणत्या कर्मचाऱ्याला?", client: "कोणता क्लायंट?", category: "कोणत्या प्रकारचे काम?", deadline: "कधीपर्यंत?", task: (t: Summary) => `${t.client} चे ${t.category}, ${t.who} यांना, ${t.due} पर्यंत, ${t.priority} priority. असाइन करण्यासाठी हो म्हणा, रद्द करण्यासाठी नाही म्हणा.`, done: "काम असाइन झाले.", no: "रद्द केले. काहीही असाइन झाले नाही.", again: "हो किंवा नाही म्हणा.", stop: "समजले नाही. स्क्रीन पहा." },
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
  const [open, setOpen] = useState(false);
  const [lang, setLang] = useState<Lang>(() => { try { const v = localStorage.getItem("voice-lang"); return v && v in SAY ? (v as Lang) : "en-IN"; } catch { return "en-IN"; } });
  const [status, setStatus] = useState("");
  const [heard, setHeard] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft & { n: number }>();
  const rec = useRef<Recognition | null>(null);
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
    // some browsers never report the end of speech, so do not wait for ever
    const timer = setTimeout(done, 3000 + text.length * 110);
    u.onend = u.onerror = () => { clearTimeout(timer); done(); };
    speechSynthesis.speak(u);
  });

  const hear = (l: Lang) => new Promise<string>((done, fail) => {
    const Make = Speech.SpeechRecognition ?? Speech.webkitSpeechRecognition;
    if (!Make) return fail(new Error("Voice is not available in this browser. Use the form below."));
    const r = new Make();
    let said = "";
    r.lang = l; r.interimResults = true;
    r.onresult = (e) => { said = Array.from(e.results).map((x) => x[0].transcript).join(" "); setHeard(said); };
    r.onerror = (e) => { if (e.error === "not-allowed" || e.error === "service-not-allowed") fail(new Error("Allow the microphone for this site, then tap Speak again.")); };
    r.onend = () => done(said.trim());
    rec.current = r; setHeard("");
    try { r.start(); } catch { fail(new Error("Could not start the microphone")); }
  });

  const understand = (text: string) => api<Draft>("/voice/draft", "POST", { text: text.slice(0, 500) });
  const gaps = (d: Draft) => ([["employee", d.employee_ids.length], ["client", d.client_id], ["category", d.category], ["deadline", d.deadline]] as const).filter(([, v]) => !v).map(([k]) => k);

  async function converse(l: Lang) {
    const mine = ++turn.current;
    const live = () => mine === turn.current;
    const step = async <T,>(p: Promise<T>) => { const v = await p; if (!live()) throw new Error("stopped"); return v; };
    const t = SAY[l];
    setBusy(true); setDraft(undefined); setHeard(""); setStatus("Listening…");
    try {
      let said = await step(hear(l));
      if (said.length < 2) { await step(say(t.ask, l)); said = await step(hear(l)); }
      if (said.length < 2) { await say(t.stop, l); return; }
      const d = await step(understand(said));
      const show = () => setDraft({ ...d, missing: gaps(d), n: Date.now() });
      for (const field of gaps(d)) {
        show();
        await step(say(t[field], l));
        const reply = await step(hear(l));
        if (reply.length < 2) break;
        const more = await step(understand(reply));
        if (field === "employee") d.employee_ids = more.employee_ids;
        else if (field === "client") d.client_id = more.client_id;
        else if (field === "category") d.category = more.category;
        else d.deadline = more.deadline;
        d.instructions = `${d.instructions}. ${reply}`;
      }
      const client = lookups.clients.find((c) => c.id === d.client_id)?.name;
      if (client && d.category) d.title = `${d.category} for ${client}`;
      show();
      if (gaps(d).length) { await say(t.stop, l); return; }
      const who = lookups.employees.filter((e) => d.employee_ids.includes(e.id)).map((e) => e.name).join(", ");
      await step(say(t.task({ category: d.category!, client: client!, who, due: day(d.deadline!), priority: d.priority }), l));
      let reply = answer(await step(hear(l)));
      if (reply === "unclear") { await step(say(t.again, l)); reply = answer(await step(hear(l))); }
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
      if (live()) setBusy(false);
    }
  }

  function halt() {
    turn.current++;
    if (rec.current) { rec.current.onend = () => {}; rec.current.abort(); }
    window.speechSynthesis?.cancel();
    setBusy(false);
  }
  function close() { halt(); setOpen(false); setStatus(""); setHeard(""); setDraft(undefined); }
  function start(l = lang) {
    halt();
    window.speechSynthesis?.speak(new SpeechSynthesisUtterance("")); // iPhone needs a tap before it will talk
    converse(l);
  }

  return (
    <>
      <Button size="sm" onClick={() => { setOpen(true); start(); }}><Mic className="size-4" />Speak task</Button>
      <Dialog open={open} onClose={close} title="Assign a task by voice" description="The task is read back to you. It is assigned only when you say yes.">
        <div className="grid gap-4">
          <p className="text-sm text-muted">Say, for example: “Rahul, GST for Sharma Traders, tomorrow, urgent”</p>
          <div className="flex flex-wrap items-center gap-3">
            {busy ? <Button variant="glass" onClick={() => { halt(); setStatus("Stopped. Nothing was assigned."); }}><Square className="size-4" />Stop</Button>
                  : <Button onClick={() => start()}><Mic className="size-4" />Speak</Button>}
            <select className="field max-w-48" aria-label="Spoken language" value={lang} onChange={(e) => { const l = e.target.value as Lang; halt(); setLang(l); setStatus(""); try { localStorage.setItem("voice-lang", l); } catch { /* not saved */ } }}>
              <option value="en-IN">English / Hinglish</option><option value="hi-IN">हिन्दी</option><option value="mr-IN">मराठी</option>
            </select>
          </div>
          <p role="status" className="min-h-6 text-cyan">{status}</p>
          {heard && <p className="text-sm text-muted">You said: {heard}</p>}
          {draft && (
            <>
              <p className="text-sm text-muted">You can also correct the details here and press Assign task.</p>
              {/* touching the form ends the voice conversation, so the task cannot be assigned twice */}
              <div onPointerDownCapture={() => busy && halt()} onKeyDownCapture={() => busy && halt()}>
                <AssignForm key={draft.n} lookups={lookups} draft={draft} onDone={close} />
              </div>
            </>
          )}
        </div>
      </Dialog>
    </>
  );
}
