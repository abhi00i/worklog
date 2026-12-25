import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { TaskForm } from "@/components/TaskForm";
import { useLookups } from "@/components/Layout";
import { TaskTable } from "@/components/TaskTable";
import { Button, Card, DateField, Dialog, Empty, ErrorNote, Skeleton } from "@/components/ui";
import { api, type Task, type User } from "@/lib/api";
import { day, hours, monthRange } from "@/lib/utils";

export const query = (params: Record<string, string>) =>
  new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();

export function Exports({ kind, params }: { kind: string; params: Record<string, string> }) {
  const link = "glass rounded-full px-4 py-2 text-sm hover:bg-white/10";
  return (
    <span className="ml-auto flex gap-2">
      <a className={link} download href={`/api/export/${kind}?${query({ ...params, format: "xlsx" })}`}>Excel</a>
      <a className={link} download href={`/api/export/${kind}?${query({ ...params, format: "pdf" })}`}>PDF</a>
    </span>
  );
}

export function Worksheet({ user }: { user: User }) {
  const admin = user.role === "admin";
  const lookups = useLookups();
  const [mode, setMode] = useState("day");
  const [date, setDate] = useState("");
  const [filters, setFilters] = useState({ employee_id: "", client_id: "", category: "", work_status: "" });
  const [adding, setAdding] = useState(false);
  const today = lookups.data?.today ?? "";
  const d = date || today;
  const range = mode === "day" ? { start: d, end: d } : monthRange(d.slice(0, 7) || "2000-01");
  const params = { ...range, ...filters };
  const q = useQuery({ queryKey: ["worksheet", params], enabled: !!d, queryFn: () => api<Task[]>(`/worksheet?${query(params)}`) });
  if (lookups.isPending || q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <ErrorNote error={q.error} retry={q.refetch} />;
  const total = q.data.reduce((sum, t) => sum + t.minutes, 0);
  const count = (s: string) => q.data.filter((t) => t.work_status === s).length;
  const select = (key: keyof typeof filters, label: string, options: [string, string][]) => (
    <select className="field w-auto" aria-label={label} value={filters[key]} onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}>
      <option value="">{label}</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select className="field w-auto" aria-label="Report type" value={mode} onChange={(e) => setMode(e.target.value)}><option value="day">Daily</option><option value="month">Monthly</option></select>
        <div className="w-48"><DateField label="Worksheet date" value={d} max={today} onChange={(v) => v && setDate(v)} /></div>
        {admin && select("employee_id", "All employees", lookups.data!.employees.map((u) => [String(u.id), u.name]))}
        {select("client_id", "All clients", lookups.data!.clients.map((c) => [String(c.id), c.name]))}
        {select("category", "All categories", lookups.data!.categories.map((c) => [c, c]))}
        {select("work_status", "All statuses", lookups.data!.work_statuses.map((s) => [s, s]))}
        <Exports kind="worksheet" params={params} />
      </div>
      <p className="text-sm text-muted">{q.data.length} entries · {hours(total)} · {count("Completed")} completed, {count("In Progress")} in progress, {count("Pending")} pending</p>
      <Card title={mode === "day" ? `Entries on ${day(d)}` : "Entries this month"} action={!admin && <Button size="sm" onClick={() => setAdding(true)}>Add entry</Button>}>
        {q.data.length ? <TaskTable tasks={q.data} showEmployee={admin} /> : <Empty title="No entries" hint={admin ? "Only entries submitted for review appear here." : "Add the work you did on this date."} />}
      </Card>
      <Dialog open={adding} onClose={() => setAdding(false)} title="Add entry" description="Record one piece of work for one client.">
        {adding && <TaskForm lookups={lookups.data!} date={d} onDone={() => setAdding(false)} />}
      </Dialog>
    </div>
  );
}
