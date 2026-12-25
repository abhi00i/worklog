import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useLookups } from "@/components/Layout";
import { Button, Card, DateField, Empty, ErrorNote, Skeleton } from "@/components/ui";
import { api, type User } from "@/lib/api";
import { day, monthRange } from "@/lib/utils";
import { useAction } from "./Allotment";
import { Exports } from "./Worksheet";

type Row = { employee_id: number; employee: string; day: string; present: boolean; regular: boolean; arrival: string | null; remarks: string };
type Mark = { present?: boolean; regular: boolean; arrival: string; remarks: string };

function Sheet({ date, people, saved }: { date: string; people: { id: number; name: string }[]; saved: Row[] }) {
  const initial = (id: number): Mark => {
    const r = saved.find((x) => x.employee_id === id);
    return { present: r?.present, regular: r ? r.regular || !r.present : true, arrival: r?.arrival ?? "", remarks: r?.remarks ?? "" };
  };
  const [edits, setEdits] = useState<Record<number, Mark>>({});
  const run = useAction(() => setEdits({}));
  const get = (id: number) => edits[id] ?? initial(id);
  const put = (id: number, patch: Partial<Mark>) => setEdits((p) => ({ ...p, [id]: { ...get(id), ...patch } }));
  const marks = Object.entries(edits).filter(([, m]) => m.present !== undefined)
    .map(([id, m]) => ({ employee_id: Number(id), present: m.present, regular: m.regular, arrival: m.regular ? null : m.arrival || null, remarks: m.remarks }));
  return (
    <Card title={`Attendance for ${day(date)}`}>
      {people.length === 0 && <Empty title="No employees yet" />}
      {people.map((u) => {
        const m = get(u.id);
        return (
          <div key={u.id} className="flex flex-wrap items-center gap-2 border-t border-line/60 py-3 text-sm">
            <span className="w-36 font-medium">{u.name}{m.present === undefined && <span className="block text-xs font-normal text-amber-200">Not marked</span>}</span>
            <Button size="sm" variant={m.present === true ? "primary" : "glass"} aria-pressed={m.present === true} onClick={() => put(u.id, { present: true })}>Present</Button>
            <Button size="sm" variant={m.present === false ? "warn" : "glass"} aria-pressed={m.present === false} onClick={() => put(u.id, { present: false })}>Absent</Button>
            {m.present && <select className="field w-auto" aria-label={`Timing for ${u.name}`} value={m.regular ? "r" : "c"} onChange={(e) => put(u.id, { regular: e.target.value === "r" })}><option value="r">Regular time</option><option value="c">Custom time</option></select>}
            {m.present && !m.regular && <input type="time" className="field w-32" aria-label={`Arrival of ${u.name}`} value={m.arrival} onChange={(e) => put(u.id, { arrival: e.target.value })} />}
            {m.present && m.regular && m.arrival && <span className="text-muted">{m.arrival}</span>}
            <input className="field min-w-32 flex-1" aria-label={`Remarks for ${u.name}`} placeholder="Remarks" value={m.remarks} onChange={(e) => put(u.id, { remarks: e.target.value })} />
          </div>
        );
      })}
      <div className="mt-3 flex justify-end"><Button disabled={!marks.length || run.isPending} onClick={() => run.mutate({ path: "/attendance", method: "PUT", body: { day: date, marks }, done: "Attendance saved" })}>Save changes</Button></div>
    </Card>
  );
}

export function Attendance({ user }: { user: User }) {
  const admin = user.role === "admin";
  const lookups = useLookups();
  const [date, setDate] = useState("");
  const [month, setMonth] = useState("");
  const [who, setWho] = useState("");
  const today = lookups.data?.today ?? "";
  const d = date || today;
  const m = month || today.slice(0, 7);
  const range = m ? monthRange(m) : { start: "", end: "" };
  const daily = useQuery({ queryKey: ["attendance", d], enabled: admin && !!d, queryFn: () => api<Row[]>(`/attendance?start=${d}&end=${d}`) });
  const history = useQuery({ queryKey: ["attendance", m, who], enabled: !!m, queryFn: () => api<Row[]>(`/attendance?start=${range.start}&end=${range.end}${who ? `&employee_id=${who}` : ""}`) });
  if (lookups.isPending || history.isPending) return <Skeleton className="h-64" />;
  if (history.isError) return <ErrorNote error={history.error} retry={history.refetch} />;
  const summary = new Map<string, { present: number; absent: number }>();
  for (const r of history.data) {
    const s = summary.get(r.employee) ?? { present: 0, absent: 0 };
    s[r.present ? "present" : "absent"]++;
    summary.set(r.employee, s);
  }
  return (
    <div className="space-y-5">
      {admin && <div className="w-56"><DateField label="Attendance date" value={d} max={today} onChange={(v) => v && setDate(v)} /></div>}
      {admin && (daily.data ? <Sheet key={d} date={d} people={lookups.data!.employees} saved={daily.data} /> : <Skeleton className="h-48" />)}
      <Card title="Monthly summary and history">
        <div className="mb-4 flex flex-wrap gap-2">
          <input type="month" className="field w-48" aria-label="Month" value={m} onChange={(e) => setMonth(e.target.value)} />
          {admin && <select className="field w-auto" aria-label="Employee" value={who} onChange={(e) => setWho(e.target.value)}><option value="">All employees</option>{lookups.data!.employees.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>}
          <Exports kind="attendance" params={{ ...range, employee_id: who }} />
        </div>
        {[...summary].map(([name, s]) => <p key={name} className="text-sm"><span className="font-medium">{name}</span>: {s.present} present, {s.absent} absent</p>)}
        {history.data.length === 0 ? <Empty title="No attendance marked this month" /> : (
          <div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm">
            <thead className="text-xs text-muted"><tr>{["Date", "Employee", "Status", "Arrival", "Remarks"].map((h) => <th key={h} className="py-2 pr-4 font-normal">{h}</th>)}</tr></thead>
            <tbody>{history.data.map((r) => (
              <tr key={`${r.employee_id}-${r.day}`} className="border-t border-line/60">
                <td className="py-2 pr-4">{day(r.day)}</td><td className="pr-4">{r.employee}</td><td className="pr-4">{r.present ? "Present" : "Absent"}</td><td className="pr-4">{r.arrival ?? "–"}</td><td>{r.remarks}</td>
              </tr>))}
            </tbody>
          </table></div>
        )}
      </Card>
    </div>
  );
}
