import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useLookups } from "@/components/Layout";
import { Badge, Button, Card, Combobox, DateField, Dialog, Empty, ErrorNote, Field, Skeleton } from "@/components/ui";
import { api, type Invoice, type Lookups, type User } from "@/lib/api";
import { addDays, day, money, stamp } from "@/lib/utils";
import { useAction } from "./Allotment";
import { Exports } from "./Worksheet";

const FOLLOW = ["Pending", "Contacted", "Payment Promised", "Escalated", "Closed"];

function InvoiceForm({ lookups, invoice, onDone }: { lookups: Lookups; invoice?: Invoice; onDone: () => void }) {
  const [f, setF] = useState({
    client_id: String(invoice?.client_id ?? ""), number: invoice?.number ?? "", invoice_date: invoice?.invoice_date ?? lookups.today,
    due_date: invoice?.due_date ?? addDays(lookups.today, 15), amount: String(invoice?.amount ?? ""), assigned_to_id: String(invoice?.assigned_to_id ?? ""),
  });
  const run = useAction(onDone);
  const set = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const save = (e: FormEvent) => {
    e.preventDefault();
    run.mutate({ path: invoice ? `/invoices/${invoice.id}` : "/invoices", method: invoice ? "PUT" : "POST", done: "Invoice saved",
      body: { ...f, client_id: Number(f.client_id), assigned_to_id: f.assigned_to_id ? Number(f.assigned_to_id) : null } });
  };
  return (
    <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
      <Field label="Client"><Combobox label="Client" value={f.client_id} onChange={set("client_id")} placeholder="Search client" options={lookups.clients.filter((c) => !c.archived || c.id === invoice?.client_id).map((c) => ({ value: String(c.id), label: c.name }))} /></Field>
      <Field label="Invoice or reference number"><input className="field" required maxLength={60} value={f.number} onChange={(e) => set("number")(e.target.value)} /></Field>
      <Field label="Invoice date"><DateField label="Invoice date" value={f.invoice_date} onChange={(v) => v && set("invoice_date")(v)} /></Field>
      <Field label="Due date"><DateField label="Due date" value={f.due_date} onChange={(v) => v && set("due_date")(v)} /></Field>
      <Field label="Amount (₹)"><input className="field" type="number" step="0.01" min="0.01" required value={f.amount} onChange={(e) => set("amount")(e.target.value)} /></Field>
      <Field label="Follow-up assigned to"><select className="field" value={f.assigned_to_id} onChange={(e) => set("assigned_to_id")(e.target.value)}><option value="">Nobody</option>{lookups.employees.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      <div className="flex justify-end sm:col-span-2"><Button type="submit" disabled={run.isPending || !f.client_id}>Save invoice</Button></div>
    </form>
  );
}

function Detail({ invoice: i, admin, today, onEdit }: { invoice: Invoice; admin: boolean; today: string; onEdit: () => void }) {
  const [r, setR] = useState({ amount: "", received_on: today, note: "" });
  const [n, setN] = useState({ status: i.follow_up, remarks: "" });
  const run = useAction(() => { setR({ amount: "", received_on: today, note: "" }); setN((p) => ({ ...p, remarks: "" })); });
  return (
    <div className="mt-4 space-y-4 border-t border-line pt-4 text-sm">
      <ul className="space-y-1">
        {i.receipts.map((x) => (
          <li key={x.id} className={x.reversed ? "text-muted line-through" : ""}>{day(x.received_on)}: {money(x.amount)} received {x.note}
            {admin && !x.reversed && <Button size="sm" variant="ghost" onClick={() => window.confirm("Reverse this receipt? It stays on record.") && run.mutate({ path: `/invoices/${i.id}/receipts/${x.id}/reverse`, done: "Receipt reversed" })}>Reverse</Button>}
          </li>
        ))}
      </ul>
      {admin && i.balance > 0 && (
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); run.mutate({ path: `/invoices/${i.id}/receipts`, body: r, done: "Receipt recorded" }); }}>
          <input aria-label="Amount received" placeholder="Amount received" type="number" step="0.01" min="0.01" max={i.balance} required className="field w-40" value={r.amount} onChange={(e) => setR({ ...r, amount: e.target.value })} />
          <div className="w-44"><DateField label="Received on" value={r.received_on} max={today} onChange={(v) => v && setR({ ...r, received_on: v })} /></div>
          <input aria-label="Receipt note" placeholder="Note (mode, reference)" className="field min-w-32 flex-1" value={r.note} onChange={(e) => setR({ ...r, note: e.target.value })} />
          <Button type="submit" size="sm">Record receipt</Button>
        </form>
      )}
      <ul className="space-y-1 text-muted">{i.notes.map((x) => <li key={x.id}>{stamp(x.at)} · {x.by} · {x.status}: {x.remarks}</li>)}</ul>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); run.mutate({ path: `/invoices/${i.id}/followups`, body: n, done: "Follow-up added" }); }}>
        <select aria-label="Follow-up status" className="field w-auto" value={n.status} onChange={(e) => setN({ ...n, status: e.target.value })}>{FOLLOW.map((s) => <option key={s}>{s}</option>)}</select>
        <input aria-label="Follow-up remarks" placeholder="Follow-up remarks" required minLength={2} className="field min-w-32 flex-1" value={n.remarks} onChange={(e) => setN({ ...n, remarks: e.target.value })} />
        <Button type="submit" size="sm" variant="glass">Add follow-up</Button>
      </form>
      {admin && <div className="flex gap-1"><Button size="sm" variant="ghost" onClick={onEdit}>Edit invoice</Button><Button size="sm" variant="ghost" onClick={() => window.confirm("Archive this invoice? It stays on record.") && run.mutate({ path: `/invoices/${i.id}/archive`, done: "Archived" })}>Archive</Button></div>}
    </div>
  );
}

export function Payments({ user }: { user: User }) {
  const admin = user.role === "admin";
  const lookups = useLookups();
  const q = useQuery({ queryKey: ["invoices"], queryFn: () => api<Invoice[]>("/invoices") });
  const [f, setF] = useState({ search: "", status: "", who: "" });
  const [open, setOpen] = useState<number | null>(null);
  const [editing, setEditing] = useState<Invoice | "new" | null>(null);
  if (q.isPending || lookups.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <ErrorNote error={q.error} retry={q.refetch} />;
  const rows = q.data.filter((i) => (!f.status || i.status === f.status) && (!f.who || String(i.assigned_to_id) === f.who) && `${i.client} ${i.number}`.toLowerCase().includes(f.search.toLowerCase()));
  const sum = (list: Invoice[]) => money(list.reduce((s, i) => s + i.balance, 0));
  const today = lookups.data!.today;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Outstanding {sum(rows)} · Overdue {sum(rows.filter((i) => i.status === "Overdue"))}. This tracks payments only; no money is collected here.</p>
      <div className="flex flex-wrap gap-2">
        <input className="field min-w-40 flex-1" aria-label="Search client or invoice" placeholder="Search client or invoice" value={f.search} onChange={(e) => setF({ ...f, search: e.target.value })} />
        <select className="field w-auto" aria-label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">All statuses</option>{["Unpaid", "Partially Paid", "Overdue", "Paid"].map((s) => <option key={s}>{s}</option>)}</select>
        {admin && <select className="field w-auto" aria-label="Employee" value={f.who} onChange={(e) => setF({ ...f, who: e.target.value })}><option value="">All employees</option>{lookups.data!.employees.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>}
        {admin && <Exports kind="payments" params={{ start: today, end: today }} />}
        {admin && <Button onClick={() => setEditing("new")}>Add invoice</Button>}
      </div>
      {rows.length === 0 && <Card><Empty title="No invoices" hint={admin ? "Add an invoice to start tracking." : "Follow-ups assigned to you appear here."} /></Card>}
      {rows.map((i) => (
        <Card key={i.id}>
          <button type="button" aria-expanded={open === i.id} onClick={() => setOpen(open === i.id ? null : i.id)} className="flex w-full flex-wrap items-center justify-between gap-2 text-left">
            <span><span className="block font-medium">{i.client} · {i.number}</span><span className="text-sm text-muted">Due {day(i.due_date)} · {i.assigned_to ?? "Unassigned"} · {i.follow_up}</span></span>
            <span className="text-right"><span className="block font-medium tabular-nums">{money(i.balance)}</span><span className="text-xs text-muted">of {money(i.amount)} </span><Badge>{i.status}</Badge></span>
          </button>
          {open === i.id && <Detail invoice={i} admin={admin} today={today} onEdit={() => setEditing(i)} />}
        </Card>
      ))}
      <Dialog open={!!editing} onClose={() => setEditing(null)} title={editing === "new" ? "Add invoice" : "Edit invoice"} description="Balance is calculated from the recorded receipts.">
        {editing && <InvoiceForm lookups={lookups.data!} invoice={editing === "new" ? undefined : editing} onDone={() => setEditing(null)} />}
      </Dialog>
    </div>
  );
}
