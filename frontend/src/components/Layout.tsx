import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, ClipboardCheck, LayoutDashboard, LogOut, Plus, Users, Waves } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { api, type Lookups, type User } from "@/lib/api";
import { cn, day } from "@/lib/utils";
import { TaskForm } from "./TaskForm";
import { Button, Dialog } from "./ui";

export const useLookups = () => useQuery({ queryKey: ["lookups"], queryFn: () => api<Lookups>("/lookups") });

export const Brand = () => (
  <span className="flex items-center gap-2.5 text-lg font-medium tracking-tight"><Waves className="size-6 text-cyan" />WorkLog</span>
);

export function Layout({ user, children }: { user: User; children: ReactNode }) {
  const [adding, setAdding] = useState(false);
  const lookups = useLookups();
  const qc = useQueryClient();
  const { pathname } = useLocation();
  const admin = user.role === "admin";
  const nav = admin
    ? [{ to: "/", label: "Overview", icon: LayoutDashboard }, { to: "/tasks", label: "Task review", icon: ClipboardCheck }, { to: "/manage", label: "Team and clients", icon: Users }]
    : [{ to: "/", label: "Dashboard", icon: LayoutDashboard }, { to: "/tasks", label: "My diary", icon: BookOpen }];
  const current = pathname.startsWith("/tasks") ? nav[1] : pathname === "/manage" ? nav[2] ?? nav[0] : nav[0];
  const detail = /^\/tasks\/\d+/.test(pathname);

  async function logout() {
    try {
      await api("/auth/logout", "POST");
      qc.clear();
      window.location.assign("/");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const links = nav.map(({ to, label, icon: Icon }) => (
    <NavLink key={to} to={to} end={to === "/"}
      className={({ isActive }) => cn("flex flex-1 items-center justify-center gap-3 rounded-full px-4 py-2.5 text-sm transition md:flex-none md:justify-start", isActive ? "bg-white/10 text-ink" : "text-muted hover:bg-white/6 hover:text-ink")}>
      <Icon className="size-4" />{label}
    </NavLink>
  ));

  return (
    <div className="md:pl-64">
      <aside className="glass fixed inset-y-3 left-3 hidden w-58 flex-col rounded-3xl p-4 md:flex">
        <Link to="/" className="mb-8 px-2 pt-1"><Brand /></Link>
        <nav className="space-y-1">{links}</nav>
        <div className="mt-auto border-t border-line pt-4">
          <p className="truncate px-2 text-sm font-medium">{user.name}</p>
          <p className="mb-2 px-2 text-xs text-muted">{admin ? "CA / Admin" : "Employee"}</p>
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
          {!admin && <Button size="sm" onClick={() => setAdding(true)} disabled={!lookups.data}><Plus className="size-4" />New task</Button>}
          <Button variant="ghost" size="icon" onClick={logout} className="md:hidden" aria-label="Sign out"><LogOut className="size-4" /></Button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pb-28 pt-6 md:px-8 md:pb-12">{children}</main>
      <nav className="fixed inset-x-3 bottom-3 z-30 flex gap-1 rounded-full border border-line bg-raised/95 p-1.5 backdrop-blur md:hidden">{links}</nav>

      {lookups.data && (
        <Dialog open={adding} onClose={() => setAdding(false)} title="New task" description="Record one piece of work for one client.">
          <TaskForm lookups={lookups.data} onDone={() => setAdding(false)} />
        </Dialog>
      )}
    </div>
  );
}
