import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { useLookups } from "@/components/Layout";
import { Badge, Button, Card, Combobox, DateField, Dialog, Empty, ErrorNote, Field, Skeleton } from "@/components/ui";
import { api, type Assignment, type Lookups, type User } from "@/lib/api";
import { day, stamp } from "@/lib/utils";

const PRIORITIES = ["Low", "Medium", "High", "Urgent"];
const PROGRESS = ["Not Started", "In Progress", "Completed"];

export function useAction(done?: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { path: string; method?: string; body?: unknown; done: string }) => api(a.path, a.method ?? "POST", a.body),
    onSuccess: (_, a) => { toast.success(a.done); qc.invalidateQueries(); done?.(); },
    onError: (e) => toast.error(e.message),
  });
}

export type Draft = { employee_ids: number[]; client_id: number | null; category: string | null; title: string; instructions: string; deadline: string | null; priority: string; missing: string[] };

export function AssignForm({ lookups, task, draft, onDone }: { lookups: Lookups; task?: Assignment; draft?: Draft; onDone: () => void }) {
  const [f, setF] = useState({
    client_id: String(task?.client_id ?? draft?.client_id ?? ""), category: task?.category ?? draft?.category ?? "", title: task?.title ?? draft?.title ?? "",
    instructions: task?.instructions ?? draft?.instructions ?? "", deadline: task?.deadline ?? (draft ? draft.deadline ?? "" : lookups.today), priority: task?.priority ?? draft?.priority ?? "Medium",
  });
  const [who, setWho] = useState<number[]>(task ? [task.employee_id] : draft?.employee_ids ?? []);
  const run = useAction(onDone);
  const set = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.client_id || !f.category || !f.deadline || !who.length) return toast.error("Choose employee, client, category and deadline");
    const body = { ...f, client_id: Number(f.client_id) };
    run.mutate(task
      ? { path: `/assignments/${task.id}`, method: "PUT", body: { ...body, employee_id: who[0], version: task.version }, done: "Task updated" }
      : { path: "/assignments", body: { ...body, employee_ids: who, via: draft ? "voice" : "form" }, done: "Task assigned" });
  }
  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
      <fieldset className="sm:col-span-2">
        <legend className="mb-1.5 text-xs text-muted">{task ? "Assigned to" : "Assign to (one or more)"}</legend>
        <div className="flex flex-wrap gap-2">
          {lookups.employees.map((u) => (
            <label key={u.id} className="glass flex cursor-pointer items-center gap-2 rounded-full px-3 py-1.5 text-sm">
              <input type={task ? "radio" : "checkbox"} name="who" checked={who.includes(u.id)}
                onChange={(e) => setWho(task ? [u.id] : e.target.checked ? [...who, u.id] : who.filter((x) => x !== u.id))} />{u.name}
            </label>
          ))}
          {!lookups.employees.length && <p className="text-sm text-muted">Add employees first, under Team and settings.</p>}
        </div>
      </fieldset>
      <Field label="Client"><Combobox label="Client" value={f.client_id} onChange={set("client_id")} placeholder="Search client"
        options={lookups.clients.filter((c) => !c.archived || c.id === task?.client_id).map((c) => ({ value: String(c.id), label: c.name }))} /></Field>
      <Field label="Category"><Combobox label="Category" value={f.category} onChange={set("category")} placeholder="Search category"
        options={lookups.categories.map((c) => ({ value: c, label: c }))} /></Field>
      <Field label="Task title" className="sm:col-span-2"><input className="field" required minLength={3} maxLength={200} value={f.title} onChange={(e) => set("title")(e.target.value)} /></Field>
      <Field label="Instructions" className="sm:col-span-2"><textarea className="field" rows={3} maxLength={4000} value={f.instructions} onChange={(e) => set("instructions")(e.target.value)} /></Field>
      <Field label="Deadline"><DateField label="Deadline" value={f.deadline} onChange={(v) => v && set("deadline")(v)} /></Field>
      <Field label="Priority"><select className="field" value={f.priority} onChange={(e) => set("priority")(e.target.value)}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select></Field>
      <div className="flex justify-end sm:col-span-2"><Button type="submit" disabled={run.isPending}>{task ? "Save changes" : "Assign task"}</Button></div>
    </form>
  );
}

function Work({ task, admin, onEdit }: { task: Assignment; admin: boolean; onEdit: () => void }) {
  const [status, setStatus] = useState(task.status);
  const [remarks, setRemarks] = useState(task.remarks);
  const [comment, setComment] = useState("");
  const [history, setHistory] = useState(false);
  const run = useAction();
  const past = useQuery({ queryKey: ["history", task.id], enabled: history, queryFn: () => api<{ at: string; by: string; action: string; previous: { status: string; remarks: string } | null }[]>(`/assignments/${task.id}/history`) });
  const locked = task.review_status === "Submitted" || task.review_status === "Approved";
  const act = (path: string, body: object, done: string) => run.mutate({ path: `/assignments/${task.id}/${path}`, body: { version: task.version, ...body }, done });
  return (
    <Card className={task.cancelled ? "opacity-60" : ""}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-medium">{task.title}</h3>
          <p className="text-sm text-muted">{task.client} · {task.category} · due {day(task.deadline)}{admin && ` · ${task.employee}`}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Badge>{task.priority}</Badge><Badge>{task.cancelled ? "Cancelled" : task.status}</Badge>
          {task.review_status && <Badge>{task.review_status}</Badge>}
        </div>
      </div>
      {task.instructions && <p className="mt-3 whitespace-pre-wrap text-sm">{task.instructions}</p>}
      {task.review_comment && <p className="mt-2 text-sm text-pink-200">CA comment: {task.review_comment}</p>}
      {(admin || locked) && task.remarks && <p className="mt-2 text-sm text-muted">Remarks: {task.remarks}</p>}

      {!task.cancelled && !admin && !locked && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <select aria-label="Status" className="field w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>{PROGRESS.map((p) => <option key={p}>{p}</option>)}</select>
          <input aria-label="Remarks" placeholder="Remarks" className="field min-w-40 flex-1" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          <Button size="sm" variant="glass" disabled={run.isPending} onClick={() => act("progress", { status, remarks }, "Saved")}>Save</Button>
          <Button size="sm" disabled={run.isPending || status !== "Completed"} onClick={() => act("progress", { status, remarks, submit: true }, "Sent to the CA")}>Submit</Button>
        </div>
      )}
      {!task.cancelled && admin && task.review_status === "Submitted" && (
        <div className="mt-4 flex flex-wrap gap-2">
          <input aria-label="Review comment" placeholder="Comment (needed for correction)" className="field min-w-40 flex-1" value={comment} onChange={(e) => setComment(e.target.value)} />
          <Button size="sm" variant="warn" onClick={() => act("review", { approve: false, comment }, "Correction requested")}>Request correction</Button>
          <Button size="sm" onClick={() => act("review", { approve: true, comment }, "Approved")}>Approve</Button>
        </div>
      )}
      <div className="mt-3 flex gap-1">
        {admin && !task.cancelled && <Button size="sm" variant="ghost" onClick={onEdit}>Edit / reassign</Button>}
        {admin && !task.cancelled && <Button size="sm" variant="ghost" onClick={() => window.confirm("Cancel this task? Its history is kept.") && act("cancel", {}, "Task cancelled")}>Cancel task</Button>}
        <Button size="sm" variant="ghost" onClick={() => setHistory(!history)}>History</Button>
      </div>
      {history && <ul className="mt-2 space-y-1 text-xs text-muted">{past.data?.map((h, i) => (
        <li key={i}>{stamp(h.at)}: {h.by} · {h.action.replace("_", " ")}{h.previous && ` (before: ${h.previous.status}${h.previous.remarks ? `, “${h.previous.remarks}”` : ""})`}</li>
      ))}</ul>}
    </Card>
  );
}

export function Allotment({ user }: { user: User }) {
  const admin = user.role === "admin";
  const lookups = useLookups();
  const q = useQuery({ queryKey: ["assignments"], queryFn: () => api<Assignment[]>("/assignments"), refetchInterval: 30_000 });
  const [show, setShow] = useState("Open");
  const [who, setWho] = useState("");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Assignment | "new" | null>(null);
  if (q.isPending || lookups.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <ErrorNote error={q.error} retry={q.refetch} />;
  const rows = q.data.filter((a) =>
    (show === "All" || (show === "Open" ? !a.cancelled && a.review_status !== "Approved" : show === "Cancelled" ? a.cancelled : !a.cancelled && a.review_status === show)) &&
    (!who || String(a.employee_id) === who) &&
    `${a.title} ${a.client} ${a.category}`.toLowerCase().includes(search.toLowerCase()));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <input className="field min-w-40 flex-1" placeholder="Search tasks" aria-label="Search tasks" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="field w-auto" aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)}>{["Open", "Submitted", "Correction Requested", "Approved", "Cancelled", "All"].map((s) => <option key={s}>{s}</option>)}</select>
        {admin && <select className="field w-auto" aria-label="Employee" value={who} onChange={(e) => setWho(e.target.value)}><option value="">All employees</option>{lookups.data!.employees.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>}
        {admin && <Button onClick={() => setEditing("new")}>Assign task</Button>}
      </div>
      {rows.length ? rows.map((a) => <Work key={`${a.id}-${a.version}`} task={a} admin={admin} onEdit={() => setEditing(a)} />) : <Card><Empty title="No tasks here" hint={admin ? "Use Assign task." : "Tasks from the CA appear here."} /></Card>}
      <Dialog open={!!editing} onClose={() => setEditing(null)} title={editing === "new" ? "Assign task" : "Edit task"} description="The employee sees this right after signing in.">
        {editing && lookups.data && <AssignForm lookups={lookups.data} task={editing === "new" ? undefined : editing} onDone={() => setEditing(null)} />}
      </Dialog>
    </div>
  );
}
