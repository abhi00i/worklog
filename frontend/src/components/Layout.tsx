import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BookOpen, CalendarDays, ClipboardCheck, IndianRupee, KeyRound, LayoutDashboard, ListTodo, LogOut, Plus, Sheet, UserCheck, Users, Waves } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { api, type Lookups, type User } from "@/lib/api";
import { cn, day } from "@/lib/utils";
import { disablePush } from "@/lib/push";
import { useCentre } from "@/pages/Notifications";
import { TaskForm } from "./TaskForm";
import { VoiceAssign } from "./VoiceAssign";
import { Button, Dialog } from "./ui";

export const useLookups = () => useQuery({ queryKey: ["lookups"], queryFn: () => api<Lookups>("/lookups") });

export const Brand = () => (
  <span className="flex items-center gap-2.5 text-lg font-medium tracking-tight"><Waves className="size-6 text-cyan" />WorkLog</span>
);

function PasswordForm({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ current: "", password: "" });
  async function save(e: FormEvent) {
    e.preventDefault();
    try { await api("/auth/password", "POST", f); toast.success("Password changed"); onDone(); }
    catch (err) { toast.error((err as Error).message); }
  }
  return (
    <form onSubmit={save} className="grid gap-3">
      <input className="field" type="password" required autoComplete="current-password" aria-label="Current password" placeholder="Current password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} />
      <input className="field" type="password" required minLength={10} autoComplete="new-password" aria-label="New password" placeholder="New password (10+ characters)" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
      <Button type="submit">Save password</Button>
    </form>
  );
}

export function Layout({ user, children }: { user: User; children: ReactNode }) {
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState(false);
  const lookups = useLookups();
  const qc = useQueryClient();
  const { pathname } = useLocation();
  const admin = user.role === "admin";
  const nav = [
    { to: "/", label: admin ? "Overview" : "Dashboard", icon: LayoutDashboard },
    { to: "/notifications", label: "Notifications", icon: Bell },
    { to: "/allotment", label: admin ? "Task allotment" : "My tasks", icon: ListTodo },
    { to: "/attendance", label: "Attendance", icon: UserCheck },
    { to: "/worksheet", label: "Daily worksheet", icon: Sheet },
    { to: "/payments", label: "Payments", icon: IndianRupee },
    { to: "/calendar", label: "Calendar", icon: CalendarDays },
    { to: "/tasks", label: admin ? "Entry review" : "My diary", icon: admin ? ClipboardCheck : BookOpen },
    ...(admin ? [{ to: "/manage", label: "Team and settings", icon: Users }] : []),
  ];
  const current = nav.find((n) => n.to !== "/" && pathname.startsWith(n.to)) ?? nav[0];
  const detail = /^\/tasks\/\d+/.test(pathname);

  const unread = useCentre().data?.unread ?? 0;

  async function logout() {
    try {
      await disablePush().catch(() => {});
      await api("/auth/logout", "POST");
      qc.clear();
      window.location.assign("/");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const links = nav.map(({ to, label, icon: Icon }) => (
    <NavLink key={to} to={to} end={to === "/"}
      className={({ isActive }) => cn("flex shrink-0 items-center gap-3 whitespace-nowrap rounded-full px-4 py-2.5 text-sm transition", isActive ? "bg-white/10 text-ink" : "text-muted hover:bg-white/6 hover:text-ink")}>
      <Icon className="size-4" />{label}
    </NavLink>
  ));

  return (
    <div className="md:pl-64">
      <aside className="glass fixed inset-y-3 left-3 hidden w-58 flex-col overflow-y-auto rounded-3xl p-4 md:flex">
        <Link to="/" className="mb-8 px-2 pt-1"><Brand /></Link>
        <nav className="space-y-1">{links}</nav>
        <div className="mt-auto border-t border-line pt-4">
          <p className="truncate px-2 text-sm font-medium">{user.name}</p>
          <p className="mb-2 px-2 text-xs text-muted">{admin ? "CA / Admin" : "Employee"}</p>
          <Button variant="ghost" size="sm" onClick={() => setChanging(true)} className="w-full justify-start"><KeyRound className="size-4" />Change password</Button>
          <Button variant="ghost" size="sm" onClick={logout} className="w-full justify-start"><LogOut className="size-4" />Sign out</Button>
        </div>
      </aside>

      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-line/60 bg-base/80 px-4 py-3 backdrop-blur-xl md:px-8">
        <div className="min-w-0">
          <nav aria-label="Breadcrumb" className="text-xs text-muted">
            <span className="md:hidden">{user.name} · </span>
            <Link to="/" className="hover:text-ink">Home</Link>
            {current.to !== "/" && <> / <Link to={current.to} className="hover:text-ink">{current.label}</Link></>}
            {detail && <> / Details</>}
          </nav>
          <h1 className="truncate text-xl font-medium tracking-tight">{detail ? "Task details" : current.label}</h1>
        </div>
        <div className="flex items-center gap-2">
          {lookups.data && <span className="hidden text-sm text-muted sm:block">{day(lookups.data.today)}</span>}
          {admin && lookups.data && <VoiceAssign lookups={lookups.data} />}
          {!admin && <Button size="sm" onClick={() => setAdding(true)} disabled={!lookups.data}><Plus className="size-4" /><span className="max-sm:sr-only">New task</span></Button>}
          <Link to="/notifications" aria-label={`Notifications, ${unread} unread`} className="relative grid size-10 place-items-center rounded-full hover:bg-white/8"><Bell className="size-5" />{unread > 0 && <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-magenta px-1 text-center text-[10px] text-base">{unread > 99 ? "99+" : unread}</span>}</Link>
          <Button variant="ghost" size="icon" onClick={() => setChanging(true)} className="md:hidden" aria-label="Change password"><KeyRound className="size-4" /></Button>
          <Button variant="ghost" size="icon" onClick={logout} className="md:hidden" aria-label="Sign out"><LogOut className="size-4" /></Button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pb-28 pt-6 md:px-8 md:pb-12">{children}</main>
      <nav className="fixed inset-x-3 bottom-3 z-30 flex gap-1 overflow-x-auto rounded-full border border-line bg-raised/95 p-1.5 backdrop-blur md:hidden">{links}</nav>

      <Dialog open={changing} onClose={() => setChanging(false)} title="Change password" description="Other devices will be signed out.">
        <PasswordForm onDone={() => setChanging(false)} />
      </Dialog>
      {lookups.data && (
        <Dialog open={adding} onClose={() => setAdding(false)} title="New task" description="Record one piece of work for one client.">
          <TaskForm lookups={lookups.data} onDone={() => setAdding(false)} />
        </Dialog>
      )}
    </div>
  );
}
