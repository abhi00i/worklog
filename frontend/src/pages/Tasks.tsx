import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useLookups } from "@/components/Layout";
import { TaskTable, type Sort } from "@/components/TaskTable";
import { Button, Card, Combobox, DateField, Empty, ErrorNote, Field, Skeleton } from "@/components/ui";
import { api, type Task, type User } from "@/lib/api";

const SIZE = 20;

export function Tasks({ user }: { user: User }) {
  const [params, setParams] = useSearchParams();
  const lookups = useLookups().data;
  const admin = user.role === "admin";
  const get = (k: string) => params.get(k) ?? "";
  const set = (changes: Record<string, string>) => setParams((p) => {
    const next = new URLSearchParams(p);
    if (!("offset" in changes)) next.delete("offset");
    Object.entries(changes).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    return next;
  }, { replace: true });

  const [search, setSearch] = useState(get("q"));
  useEffect(() => {
    if (search === get("q")) return;
    const id = setTimeout(() => set({ q: search }), 300);
    return () => clearTimeout(id);
  }, [search]);

  const offset = Number(get("offset") || 0);
  const sort: Sort = { sort: get("sort") || "work_date", order: get("order") === "asc" ? "asc" : "desc" };
  const query = new URLSearchParams(params);
  query.set("limit", String(SIZE));
  const q = useQuery({
    queryKey: ["tasks", query.toString()],
    queryFn: () => api<{ items: Task[]; total: number }>(`/tasks?${query}`),
    placeholderData: keepPreviousData,
  });

  const any = { value: "", label: "All" };
  const combo = (label: string, key: string, options: { value: string; label: string }[]) => (
    <Field label={label}><Combobox label={label} value={get(key)} onChange={(v) => set({ [key]: v })} placeholder="All" options={[any, ...options]} /></Field>
  );
  const statuses = ["Submitted", "Approved", "Correction Requested", ...(admin ? [] : ["Draft"])];

  return (
    <div className="space-y-4">
      <Card>
        <div className="relative mb-3">
          <Search className="absolute left-3.5 top-3.5 size-4 text-muted" />
          <input className="field !pl-10" aria-label="Search tasks" placeholder="Search description, remarks or client" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          {admin && combo("Employee", "employee_id", (lookups?.employees ?? []).map((e) => ({ value: String(e.id), label: e.name })))}
          {combo("Client", "client_id", (lookups?.clients ?? []).map((c) => ({ value: String(c.id), label: c.name })))}
          {combo("Category", "category", (lookups?.categories ?? []).map((c) => ({ value: c, label: c })))}
          {combo("Work status", "work_status", [...(lookups?.work_statuses ?? []).map((c) => ({ value: c, label: c })), { value: "Open", label: "Pending or in progress" }])}
          {combo("Review status", "review_status", statuses.map((s) => ({ value: s, label: s === "Draft" ? "Not submitted" : s })))}
          <Field label="From"><DateField label="From date" value={get("date_from")} onChange={(v) => set({ date_from: v })} /></Field>
          <Field label="To"><DateField label="To date" value={get("date_to")} onChange={(v) => set({ date_to: v })} /></Field>
          <div className="flex items-end"><Button variant="ghost" onClick={() => { setSearch(""); setParams({}, { replace: true }); }}>Clear filters</Button></div>
        </div>
      </Card>

      <Card>
        {q.isPending ? <div className="space-y-2">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-12" />)}</div>
          : q.isError ? <ErrorNote error={q.error} retry={q.refetch} />
          : q.data.items.length === 0 ? <Empty title="No tasks match" hint="Try clearing a filter or widening the dates." />
          : (
            <>
              <TaskTable tasks={q.data.items} showEmployee={admin} sort={sort} onSort={(s) => set(s)} />
              <div className="mt-4 flex items-center justify-between text-sm text-muted">
                <span>{offset + 1} to {offset + q.data.items.length} of {q.data.total}</span>
                <div className="flex gap-2">
                  <Button variant="glass" size="sm" disabled={offset === 0} onClick={() => set({ offset: String(Math.max(0, offset - SIZE)) })}>Previous</Button>
                  <Button variant="glass" size="sm" disabled={offset + SIZE >= q.data.total} onClick={() => set({ offset: String(offset + SIZE) })}>Next</Button>
                </div>
              </div>
            </>
          )}
      </Card>
    </div>
  );
}
