import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useLookups } from "@/components/Layout";
import { Button, Card, DateField, Dialog, Empty, ErrorNote, Field, Skeleton } from "@/components/ui";
import { api, type CalendarItem, type User } from "@/lib/api";
import { cn, day, monthRange, toDate } from "@/lib/utils";
import { useAction } from "./Allotment";

export const KINDS: Record<string, string> = { statutory: "Statutory date", firm: "Firm-wide", personal: "Personal", note: "Shared note", task: "Task deadline" };
const DOTS: Record<string, string> = { statutory: "bg-magenta", firm: "bg-violet", personal: "bg-cyan", note: "bg-azure", task: "bg-amber-300" };
const TITLES = ["GSTR-1", "GSTR-3B", "TDS payment", "TDS return", "Advance tax", "Income-tax return", "Audit deadline"];

function EventForm({ admin, date, item, onDone }: { admin: boolean; date: string; item?: CalendarItem; onDone: () => void }) {
  const [f, setF] = useState({ kind: item?.kind ?? "personal", title: item?.title ?? "", description: item?.description ?? "", remarks: item?.remarks ?? "", day: item?.day ?? date, recurrence: item?.recurrence ?? "none" });
  const [moved, setMoved] = useState(item?.date ?? "");
  const run = useAction(onDone);
  const save = (e: FormEvent) => {
    e.preventDefault();
    run.mutate({ path: item ? `/events/${item.id}` : "/events", method: item ? "PUT" : "POST", body: f, done: "Saved" });
  };
  const input = (k: "description" | "remarks", label: string) => (
    <Field label={label} className="sm:col-span-2"><textarea className="field" rows={2} maxLength={2000} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>
  );
  return (
    <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
      <Field label="Type"><select className="field" disabled={!!item} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as CalendarItem["kind"] })}>
        {(admin ? ["statutory", "firm", "personal", "note"] : ["personal", "note"]).map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}
      </select></Field>
      <Field label={item && f.recurrence !== "none" ? "Series start date" : "Date"}><DateField label="Date" value={f.day} onChange={(v) => v && setF({ ...f, day: v })} /></Field>
      <Field label="Title" className="sm:col-span-2">
        <input className="field" list="titles" required minLength={2} maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        <datalist id="titles">{TITLES.map((t) => <option key={t} value={t} />)}</datalist>
      </Field>
      {input("description", "Description")}{input("remarks", "Remarks")}
      <Field label="Repeats"><select className="field" value={f.recurrence} onChange={(e) => setF({ ...f, recurrence: e.target.value })}><option value="none">Does not repeat</option><option value="monthly">Every month</option><option value="annual">Every year</option></select></Field>
      <div className="flex items-end justify-end"><Button type="submit" disabled={run.isPending}>Save</Button></div>
      {item && (
        <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3 sm:col-span-2">
          <Field label="Move only this date (e.g. extended due date)" className="w-52"><DateField label="New date" value={moved} onChange={(v) => v && setMoved(v)} /></Field>
          <Button size="sm" variant="glass" onClick={() => run.mutate({ path: `/events/${item.id}/occurrence`, body: { original: item.original, new_day: moved }, done: "Date moved" })}>Move</Button>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => window.confirm("Remove this event from the calendar? The record is kept.") && run.mutate({ path: `/events/${item.id}/archive`, done: "Removed" })}>Remove event</Button>
        </div>
      )}
    </form>
  );
}

export function CalendarPage({ user }: { user: User }) {
  const lookups = useLookups();
  const [params] = useSearchParams();
  const [picked, setPicked] = useState(params.get("date") ?? "");
  const [shown, setShown] = useState("");
  const [editing, setEditing] = useState<CalendarItem | "new" | null>(null);
  const today = lookups.data?.today ?? "";
  const date = picked || today;
  const month = shown || date.slice(0, 7);
  const range = month ? monthRange(month) : { start: "", end: "" };
  const q = useQuery({ queryKey: ["calendar", month], enabled: !!month, queryFn: () => api<CalendarItem[]>(`/calendar?start=${range.start}&end=${range.end}`) });
  const run = useAction();
  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.isError) return <ErrorNote error={q.error} retry={q.refetch} />;
  const blanks = (toDate(range.start).getDay() + 6) % 7;
  const days = Array.from({ length: Number(range.end.slice(8)) }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const items = q.data.filter((i) => i.date === date);
  return (
    <div className="grid gap-5 xl:grid-cols-5">
      <Card className="xl:col-span-3">
        <input type="month" aria-label="Month" className="field mb-3 w-48" value={month} onChange={(e) => e.target.value && (setShown(e.target.value), setPicked(`${e.target.value}-01`))} />
        <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((w) => <span key={w}>{w}</span>)}</div>
        <div className="mt-1 grid grid-cols-7 gap-1">
          {Array.from({ length: blanks }, (_, i) => <span key={i} />)}
          {days.map((d) => (
            <button key={d} type="button" aria-label={day(d)} aria-pressed={d === date} onClick={() => setPicked(d)}
              className={cn("min-h-14 rounded-xl border border-transparent bg-white/4 p-1.5 text-left text-sm hover:bg-white/10", d === date && "border-cyan", d === today && "font-medium text-cyan")}>
              {Number(d.slice(8))}
              <span className="mt-1 flex flex-wrap gap-0.5">{q.data.filter((i) => i.date === d).map((i) => <span key={`${i.kind}-${i.id}-${i.original}`} className={cn("size-1.5 rounded-full", DOTS[i.kind])} />)}</span>
            </button>
          ))}
        </div>
      </Card>
      <Card title={date ? day(date) : ""} className="xl:col-span-2" action={<Button size="sm" onClick={() => setEditing("new")}>Add</Button>}>
        {items.length === 0 && <Empty title="Nothing on this date" />}
        <ul className="space-y-3">
          {items.map((i) => (
            <li key={`${i.kind}-${i.id}-${i.original}`} className="rounded-2xl bg-white/5 p-3 text-sm">
              <p className={cn("font-medium", i.done && "text-muted line-through")}><span className={cn("mr-2 inline-block size-2 rounded-full", DOTS[i.kind])} />{i.title}</p>
              <p className="text-xs text-muted">{KINDS[i.kind]} · {i.owner}</p>
              {i.description && <p className="mt-1">{i.description}</p>}
              {i.remarks && <p className="mt-1 text-muted">{i.remarks}</p>}
              {i.editable && (
                <div className="mt-2 flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => run.mutate({ path: `/events/${i.id}/occurrence`, body: { original: i.original, done: !i.done }, done: "Updated" })}>{i.done ? "Mark not done" : "Mark completed"}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(i)}>Edit</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-muted">Statutory dates are reminders entered by the firm. They are not legal advice: check the current due date with the department.</p>
      </Card>
      <Dialog open={!!editing} onClose={() => setEditing(null)} title={editing === "new" ? "Add to calendar" : "Edit event"} description="Personal reminders are visible to you and the CA.">
        {editing && <EventForm admin={user.role === "admin"} date={date} item={editing === "new" ? undefined : editing} onDone={() => setEditing(null)} />}
      </Dialog>
    </div>
  );
}
