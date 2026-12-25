import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Clock, Hourglass, Layers, Send, Timer } from "lucide-react";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { TaskTable } from "@/components/TaskTable";
import { Card, Empty, ErrorNote, Skeleton } from "@/components/ui";
import { api, type Dashboard as Data, type User } from "@/lib/api";
import { ACTIONS, day, hours, money, stamp, toDate } from "@/lib/utils";
import { KINDS } from "@/pages/Calendar";

function Overview({ d, admin }: { d: Data; admin: boolean }) {
  const a = d.assignments;
  const tiles: [string, string | number, string][] = [
    ...(admin ? [["Employees", d.employees!, "/manage"], ["Present today", d.attendance!.present, "/attendance"], ["Absent today", d.attendance!.absent, "/attendance"], ["Not marked", d.attendance!.not_marked, "/attendance"]] as [string, number, string][] : []),
    [admin ? "Tasks allotted" : "Assigned to me", a.total, "/allotment"], ["Completed", a.completed, "/allotment"], ["Pending", a.pending, "/allotment"],
    ["Awaiting review", a.review, "/allotment"], ["Correction requests", a.correction, "/allotment"], ["Past deadline", a.overdue, "/allotment"],
    ...(admin ? [["Outstanding payments", money(d.outstanding!), "/payments"]] as [string, string, string][] : []),
  ];
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {tiles.map(([label, value, to]) => (
          <Link key={label} to={to} className="glass rounded-2xl px-4 py-3 transition hover:bg-white/8">
            <p className="text-2xl font-medium tabular-nums">{value}</p><p className="text-sm text-muted">{label}</p>
          </Link>
        ))}
      </div>
      <Card title="Reminders and deadlines, next 14 days">
        {d.reminders.length ? (
          <ul className="space-y-1 text-sm">
            {d.reminders.map((r) => (
              <li key={`${r.kind}-${r.id}-${r.date}`}>
                <Link to={`/calendar?date=${r.date}`} className="flex flex-wrap gap-x-3 rounded-xl px-3 py-2 hover:bg-white/8">
                  <span className="w-28 text-muted">{day(r.date)}</span><span className="flex-1">{r.title}</span><span className="text-muted">{KINDS[r.kind]}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <Empty title="Nothing due soon" />}
      </Card>
    </>
  );
}

export function Dashboard({ user }: { user: User }) {
  const q = useQuery({ queryKey: ["dashboard"], queryFn: () => api<Data>("/dashboard"), refetchInterval: 30_000 });
  if (q.isPending) return <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-28" />)}</div>;
  if (q.isError) return <ErrorNote error={q.error} retry={q.refetch} />;
  const d = q.data;
  const admin = user.role === "admin";

  const stats = admin ? [
    { label: "Total entries", value: d.counts.total, icon: Layers, tone: "text-cyan", to: "/tasks" },
    { label: "Pending reviews", value: d.counts.submitted, icon: Hourglass, tone: "text-azure", to: "/tasks?review_status=Submitted" },
    { label: "Approved", value: d.counts.approved, icon: CheckCircle2, tone: "text-violet", to: "/tasks?review_status=Approved" },
    { label: "Correction requests", value: d.counts.correction, icon: AlertTriangle, tone: "text-magenta", to: "/tasks?review_status=Correction+Requested" },
  ] : [
    { label: "Completed tasks", value: d.completed!, icon: CheckCircle2, tone: "text-cyan", to: "/tasks?work_status=Completed" },
    { label: "Pending and in progress", value: d.pending!, icon: Clock, tone: "text-violet", to: "/tasks?work_status=Open" },
    { label: "Awaiting CA review", value: d.counts.submitted, icon: Send, tone: "text-azure", to: "/tasks?review_status=Submitted" },
    { label: "Need correction", value: d.counts.correction, icon: AlertTriangle, tone: "text-magenta", to: "/tasks?review_status=Correction+Requested" },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted">
        <span className="inline-flex items-center gap-2"><Timer className="size-4 text-cyan" />Today: {d.today.tasks} tasks, {hours(d.today.minutes)}</span>
        <span>This month: {d.month.tasks} tasks, {hours(d.month.minutes)}</span>
        {!admin && d.counts.draft > 0 && <Link className="text-amber-200 underline underline-offset-4" to="/tasks?review_status=Draft">{d.counts.draft} not yet submitted</Link>}
      </div>
      <Overview d={d} admin={admin} />
      <h2 className="font-medium">Work entries</h2>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {stats.map(({ label, value, icon: Icon, tone, to }) => (
          <Link key={label} to={to} className="glass animate-rise rounded-3xl p-5 transition hover:-translate-y-0.5 hover:bg-white/8">
            <Icon className={`size-5 ${tone}`} />
            <p className="mt-4 text-3xl font-medium tabular-nums">{value}</p>
            <p className="text-sm text-muted">{label}</p>
          </Link>
        ))}
      </div>

      {!admin && d.corrections!.length > 0 && (
        <Card title="Fix and resubmit" className="border-magenta/30">
          <ul className="space-y-2">
            {d.corrections!.map((t) => (
              <li key={t.id}><Link to={`/tasks/${t.id}`} className="block rounded-2xl bg-magenta/8 px-4 py-3 text-sm transition hover:bg-magenta/15">
                <span className="font-medium">{t.client.name} · {t.category}</span>
                <span className="block text-muted">CA comment: {t.review_comment}</span>
              </Link></li>
            ))}
          </ul>
        </Card>
      )}

      <Card title={admin ? "Waiting for your review" : "Today's tasks"}>
        {(admin ? d.queue! : d.today_tasks!).length
          ? <TaskTable tasks={admin ? d.queue! : d.today_tasks!} showEmployee={admin} />
          : <Empty title={admin ? "Nothing to review" : "No tasks recorded today"} hint={admin ? "Submitted work will appear here." : "Use New task to start today's diary."} />}
      </Card>

      <div className="grid gap-5 xl:grid-cols-5">
        <Card title="Hours recorded, last 14 days" className="xl:col-span-3">
          <div className="h-60" role="img" aria-label="Bar chart of hours recorded per day">
            <ResponsiveContainer>
              <BarChart data={d.daily} margin={{ left: -22 }}>
                <defs><linearGradient id="bar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#38d9f5" /><stop offset="1" stopColor="#9d7bff" /></linearGradient></defs>
                <CartesianGrid stroke="rgba(255,255,255,0.07)" vertical={false} />
                <XAxis dataKey="date" tickFormatter={(v) => String(toDate(v).getDate())} tick={{ fill: "#b9becf", fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: "#b9becf", fontSize: 12 }} axisLine={false} tickLine={false} />
                <Tooltip cursor={{ fill: "rgba(255,255,255,0.05)" }} contentStyle={{ background: "#0b0d18", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 14 }}
                  labelFormatter={(v) => toDate(String(v)).toDateString()} formatter={(v) => [`${v} h`, "Recorded"]} />
                <Bar isAnimationActive={false} dataKey="hours" fill="url(#bar)" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Recent activity" className="xl:col-span-2">
          {d.recent.length ? (
            <ul className="space-y-3 text-sm">
              {d.recent.map((e) => (
                <li key={e.id} className="flex gap-3">
                  <span className="mt-1.5 size-2 shrink-0 rounded-full bg-gradient-to-br from-cyan to-violet" />
                  <Link to={`/tasks/${e.task_id}`} className="hover:text-cyan">
                    {e.actor} {ACTIONS[e.action]} {e.category} for {e.client}
                    <span className="block text-xs text-muted">{stamp(e.at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <Empty title="No activity yet" />}
        </Card>
      </div>

      {admin && (
        <Card title="Employee activity">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-muted"><tr><th className="py-2 font-normal">Employee</th><th className="px-3 font-normal">Today</th><th className="px-3 font-normal">This month</th><th className="px-3 font-normal">To review</th></tr></thead>
              <tbody>{d.team!.map((e) => (
                <tr key={e.id} className="border-t border-line/60 hover:bg-white/5">
                  <td className="py-3"><Link className="font-medium hover:text-cyan" to={`/tasks?employee_id=${e.id}`}>{e.name}</Link></td>
                  <td className="px-3 tabular-nums">{hours(e.today_minutes)}</td><td className="px-3 tabular-nums">{hours(e.month_minutes)}</td><td className="px-3 tabular-nums">{e.waiting}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
