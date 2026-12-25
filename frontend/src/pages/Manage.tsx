import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { useLookups } from "@/components/Layout";
import { Button, Card, Dialog, Empty, ErrorNote, Field, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";

type Employee = { id: number; name: string; user_id: string; active: boolean };

function FirmSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["settings"], queryFn: () => api<{ reporting_time: string }>("/settings") });
  const [value, setValue] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api("/settings", "PUT", { reporting_time: value }),
    onSuccess: () => { toast.success("Reporting time saved"); qc.invalidateQueries(); },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Card title="Firm settings and records" className="xl:col-span-2">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Regular reporting time" className="w-44"><input type="time" className="field" value={value ?? q.data?.reporting_time ?? ""} onChange={(e) => setValue(e.target.value)} /></Field>
        <Button size="sm" disabled={!value || save.isPending} onClick={() => save.mutate()}>Save time</Button>
        <a className="glass ml-auto rounded-full px-4 py-2 text-sm hover:bg-white/10" href="/api/records-export" download>Download all records</a>
      </div>
      <p className="mt-3 text-xs text-muted">The download is a readable copy without passwords. It does not replace the daily database backup.</p>
    </Card>
  );
}

export function Manage() {
  const qc = useQueryClient();
  const team = useQuery({ queryKey: ["employees"], queryFn: () => api<Employee[]>("/employees") });
  const lookups = useLookups();
  const [form, setForm] = useState({ name: "", user_id: "", password: "" });
  const [names, setNames] = useState("");
  const [filter, setFilter] = useState("");
  const [confirm, setConfirm] = useState<{ title: string; path: string; active: boolean } | null>(null);
  const [reset, setReset] = useState<Employee | null>(null);
  const [password, setPassword] = useState("");

  const run = useMutation({
    mutationFn: (a: { path: string; body: unknown; done: string }) => api<{ added?: number; skipped?: number } | undefined>(a.path, "POST", a.body),
    onSuccess: (r, a) => {
      toast.success(r?.added !== undefined ? `Added ${r.added}, skipped ${r.skipped} already present` : a.done);
      if (a.path === "/employees") setForm({ name: "", user_id: "", password: "" });
      if (a.path === "/clients") setNames("");
      setConfirm(null); setReset(null); setPassword(""); qc.invalidateQueries();
    },
    onError: (e) => toast.error(e.message),
  });

  const addEmployee = (e: FormEvent) => { e.preventDefault(); run.mutate({ path: "/employees", body: form, done: "Employee added" }); };
  const addClients = (e: FormEvent) => { e.preventDefault(); run.mutate({ path: "/clients", body: { names: names.split("\n").filter((n) => n.trim()) }, done: "Clients added" }); };
  const input = (k: keyof typeof form, label: string, type = "text") => (
    <Field label={label}><input className="field" type={type} required minLength={k === "password" ? 10 : k === "user_id" ? 3 : 2} autoComplete={k === "password" ? "new-password" : "off"} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></Field>
  );
  const clients = (lookups.data?.clients ?? []).filter((c) => c.name.toLowerCase().includes(filter.toLowerCase()));
  const row = "flex flex-wrap items-center justify-between gap-2 border-t border-line/60 py-2.5 text-sm";

  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card title="Employees">
        <form onSubmit={addEmployee} className="mb-5 grid gap-3 sm:grid-cols-3">
          {input("name", "Name")}{input("user_id", "User ID (e.g. EMP001)")}{input("password", "Password (10+ characters)", "password")}
          <div className="sm:col-span-3"><Button type="submit" size="sm" disabled={run.isPending}>Add employee</Button></div>
        </form>
        {team.isPending ? <Skeleton className="h-32" /> : team.isError ? <ErrorNote error={team.error} retry={team.refetch} />
          : team.data.length === 0 ? <Empty title="No employees yet" />
          : team.data.map((u) => (
            <div key={u.id} className={row}>
              <div className="min-w-0"><p className="font-medium">{u.name}{!u.active && <span className="text-muted"> (deactivated)</span>}</p><p className="truncate text-muted">{u.user_id}</p></div>
              <div className="flex gap-1">
                <Button variant="ghost" size="sm" onClick={() => setReset(u)}>Reset password</Button>
                <Button variant="glass" size="sm" onClick={() => setConfirm({ title: `${u.active ? "Deactivate" : "Activate"} ${u.name}?`, path: `/employees/${u.id}/active`, active: !u.active })}>{u.active ? "Deactivate" : "Activate"}</Button>
              </div>
            </div>
          ))}
      </Card>

      <Card title="Clients">
        <form onSubmit={addClients} className="mb-5">
          <Field label="Add clients, one name per line"><textarea className="field" rows={4} required value={names} onChange={(e) => setNames(e.target.value)} /></Field>
          <Button type="submit" size="sm" className="mt-3" disabled={run.isPending}>Add clients</Button>
        </form>
        <input className="field mb-2" aria-label="Find a client" placeholder="Find a client" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <div className="max-h-96 overflow-y-auto">
          {clients.length === 0 ? <Empty title="No clients found" /> : clients.map((c) => (
            <div key={c.id} className={row}>
              <span>{c.name}{c.archived && <span className="text-muted"> (archived)</span>}</span>
              <Button variant="ghost" size="sm" onClick={() => setConfirm({ title: `${c.archived ? "Restore" : "Archive"} ${c.name}?`, path: `/clients/${c.id}/archived`, active: c.archived })}>{c.archived ? "Restore" : "Archive"}</Button>
            </div>
          ))}
        </div>
      </Card>

      <FirmSettings />

      <Dialog open={!!confirm} onClose={() => setConfirm(null)} title={confirm?.title ?? ""} description="Past work records are kept either way.">
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
          <Button disabled={run.isPending} onClick={() => run.mutate({ path: confirm!.path, body: { active: confirm!.active }, done: "Updated" })}>Confirm</Button>
        </div>
      </Dialog>
      <Dialog open={!!reset} onClose={() => { setReset(null); setPassword(""); }} title={`New password for ${reset?.name ?? ""}`} description="They will be signed out and must use the new password.">
        <input className="field" type="password" autoComplete="new-password" aria-label="New password" placeholder="10 or more characters" value={password} onChange={(e) => setPassword(e.target.value)} />
        <div className="mt-4 flex justify-end"><Button disabled={run.isPending || password.length < 10} onClick={() => run.mutate({ path: `/employees/${reset!.id}/password`, body: { password }, done: "Password changed" })}>Save password</Button></div>
      </Dialog>
    </div>
  );
}
