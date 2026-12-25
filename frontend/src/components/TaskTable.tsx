import { ArrowDown, ArrowUp } from "lucide-react";
import { Link } from "react-router-dom";
import type { Task } from "@/lib/api";
import { day, hours } from "@/lib/utils";
import { Badge } from "./ui";

export type Sort = { sort: string; order: "asc" | "desc" };

export function TaskTable({ tasks, showEmployee, sort, onSort }: { tasks: Task[]; showEmployee?: boolean; sort?: Sort; onSort?: (s: Sort) => void }) {
  const head = (label: string, key?: string) => {
    const active = sort && key === sort.sort;
    return (
      <th className="px-3 py-2 font-normal" aria-sort={active ? (sort.order === "asc" ? "ascending" : "descending") : undefined}>
        {key && onSort ? (
          <button type="button" className="inline-flex items-center gap-1 hover:text-ink" onClick={() => onSort({ sort: key, order: active && sort.order === "desc" ? "asc" : "desc" })}>
            {label}{active && (sort.order === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
          </button>
        ) : label}
      </th>
    );
  };
  return (
    <>
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted">
            <tr>{head("Date", "work_date")}{showEmployee && head("Employee")}{head("Client and task")}{head("Category", "category")}{head("Time", "minutes")}{head("Work")}{head("Review")}</tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.id} className="border-t border-line/60 transition hover:bg-white/5">
                <td className="whitespace-nowrap px-3 py-3 text-muted">{day(t.work_date)}</td>
                {showEmployee && <td className="whitespace-nowrap px-3 py-3">{t.employee.name}</td>}
                <td className="w-full max-w-0 px-3 py-3">
                  <Link to={`/tasks/${t.id}`} className="block truncate font-medium hover:text-cyan">{t.client.name}</Link>
                  <span className="block truncate text-muted">{t.description}</span>
                </td>
                <td className="whitespace-nowrap px-3 py-3">{t.category}</td>
                <td className="whitespace-nowrap px-3 py-3 tabular-nums">{hours(t.minutes)}</td>
                <td className="px-3 py-3"><Badge>{t.work_status}</Badge></td>
                <td className="px-3 py-3"><Badge>{t.review_status}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 lg:hidden">
        {tasks.map((t) => (
          <li key={t.id}>
            <Link to={`/tasks/${t.id}`} className="block rounded-2xl border border-line/70 bg-white/3 p-4 transition hover:bg-white/7">
              <div className="flex justify-between gap-3 text-xs text-muted">
                <span>{day(t.work_date)}{showEmployee && ` · ${t.employee.name}`}</span>
                <span>{t.category} · {hours(t.minutes)}</span>
              </div>
              <p className="mt-1.5 font-medium">{t.client.name}</p>
              <p className="line-clamp-2 text-sm text-muted">{t.description}</p>
              <div className="mt-2 flex flex-wrap gap-1.5"><Badge>{t.work_status}</Badge><Badge>{t.review_status}</Badge></div>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
