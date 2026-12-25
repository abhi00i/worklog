import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api, type Assignment, type Lookups, type Task } from "@/lib/api";
import { Button, Combobox, DateField, Field } from "./ui";

export function TaskForm({ lookups, task, date, onDone }: { lookups: Lookups; task?: Task; date?: string; onDone: () => void }) {
  const qc = useQueryClient();
  const blank = () => ({
    assignment_id: String(task?.assignment_id ?? ""), client_id: String(task?.client.id ?? ""), category: task?.category ?? "", description: task?.description ?? "",
    work_date: task?.work_date ?? date ?? lookups.today, h: String(task ? Math.floor(task.minutes / 60) : 1),
    m: String(task ? task.minutes % 60 : 0), work_status: task?.work_status ?? "Completed", remarks: task?.remarks ?? "",
  });
  const [f, setF] = useState(blank);
  const set = (k: keyof ReturnType<typeof blank>) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const minutes = Number(f.h || 0) * 60 + Number(f.m || 0);

  const assigned = useQuery({ queryKey: ["assignments"], queryFn: () => api<Assignment[]>("/assignments") });
  const open = (assigned.data ?? []).filter((a) => !a.cancelled && (a.status !== "Completed" || String(a.id) === f.assignment_id));
  const pick = (id: string) => {
    const a = open.find((x) => String(x.id) === id);
    setF((p) => ({ ...p, assignment_id: id, ...(a ? { client_id: String(a.client_id), category: a.category, description: p.description || a.title } : {}) }));
  };

  const save = useMutation({
    mutationFn: (submit: boolean) => {
      const { h: _h, m: _m, ...rest } = f;
      const body = { ...rest, assignment_id: f.assignment_id ? Number(f.assignment_id) : null, client_id: Number(f.client_id), minutes, submit };
      return task ? api<Task>(`/tasks/${task.id}`, "PUT", { ...body, version: task.version }) : api<Task>("/tasks", "POST", body);
    },
    onSuccess: (_, submit) => {
      toast.success(submit ? "Sent to the CA for review" : "Saved. Submit it when ready.");
      qc.invalidateQueries();
      onDone();
    },
    onError: (e) => toast.error(e.message),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const submit = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "submit";
    if (!f.client_id) return toast.error("Choose a client");
    if (!f.category) return toast.error("Choose a work category");
    if (minutes < 1 || minutes > 1440) return toast.error("Enter time spent, up to 24 hours");
    save.mutate(submit);
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
      {open.length > 0 && (
        <Field label="Assigned task (optional)" className="sm:col-span-2">
          <select className="field" value={f.assignment_id} onChange={(e) => pick(e.target.value)}>
            <option value="">Not linked to an assignment</option>
            {open.map((a) => <option key={a.id} value={a.id}>{a.title} · {a.client}</option>)}
          </select>
        </Field>
      )}
      <Field label="Client">
        <Combobox label="Client" value={f.client_id} onChange={set("client_id")} placeholder="Search client"
          options={lookups.clients.filter((c) => !c.archived || c.id === task?.client.id).map((c) => ({ value: String(c.id), label: c.name }))} />
      </Field>
      <Field label="Work category">
        <Combobox label="Work category" value={f.category} onChange={set("category")} placeholder="Search category"
          options={lookups.categories.map((c) => ({ value: c, label: c }))} />
      </Field>
      <Field label="Task description" className="sm:col-span-2">
        <textarea className="field" rows={3} required minLength={3} maxLength={4000} value={f.description} onChange={(e) => set("description")(e.target.value)} placeholder="What did you work on?" />
      </Field>
      <Field label="Date"><DateField label="Date" value={f.work_date} max={lookups.today} onChange={(v) => v && set("work_date")(v)} /></Field>
      <fieldset>
        <legend className="mb-1.5 text-xs text-muted">Time spent</legend>
        <div className="flex items-center gap-2">
          <input aria-label="Hours" className="field" type="number" min={0} max={24} value={f.h} onChange={(e) => set("h")(e.target.value)} /><span className="text-sm text-muted">h</span>
          <input aria-label="Minutes" className="field" type="number" min={0} max={59} value={f.m} onChange={(e) => set("m")(e.target.value)} /><span className="text-sm text-muted">min</span>
        </div>
      </fieldset>
      <Field label="Work status">
        <select className="field" value={f.work_status} onChange={(e) => set("work_status")(e.target.value)}>
          {lookups.work_statuses.map((s) => <option key={s}>{s}</option>)}
        </select>
      </Field>
      <Field label="Remarks (optional)">
        <input className="field" maxLength={2000} value={f.remarks} onChange={(e) => set("remarks")(e.target.value)} />
      </Field>
      <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">
        <Button type="submit" variant="glass" value="save" disabled={save.isPending}>{task?.review_status ? "Save changes" : "Save draft"}</Button>
        <Button type="submit" value="submit" disabled={save.isPending}>{task?.review_status ? "Save and resubmit" : "Submit for review"}</Button>
      </div>
    </form>
  );
}
