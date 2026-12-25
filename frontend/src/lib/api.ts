export type Ref = { id: number; name: string };
export type User = { id: number; name: string; user_id: string; role: "employee" | "admin" };
export type Task = {
  id: number; employee: Ref; client: Ref; assignment_id: number | null; category: string; description: string; work_date: string;
  minutes: number; work_status: string; remarks: string; review_status: string | null;
  review_comment: string | null; reviewed_by: Ref | null; reviewed_at: string | null;
  submitted_at: string | null; created_at: string; updated_at: string; version: number;
};
export type TaskDetail = Task & {
  events: { id: number; action: string; actor: Ref; comment: string | null; version: number; created_at: string }[];
  revisions: { version: number; snapshot: Record<string, string | number>; edited_by: Ref; created_at: string }[];
};
export type Lookups = {
  clients: (Ref & { archived: boolean })[]; employees: Ref[]; categories: string[];
  work_statuses: string[]; today: string;
};
type Period = { tasks: number; minutes: number };
export type Dashboard = {
  counts: { total: number; draft: number; submitted: number; approved: number; correction: number };
  today: Period; month: Period;
  daily: { date: string; hours: number; tasks: number }[];
  recent: { id: number; task_id: number; action: string; actor: string; client: string; category: string; at: string }[];
  completed?: number; pending?: number; today_tasks?: Task[]; corrections?: Task[]; queue?: Task[];
  assignments: { total: number; completed: number; pending: number; review: number; correction: number; overdue: number };
  reminders: CalendarItem[]; employees?: number; outstanding?: number;
  attendance?: { present: number; absent: number; not_marked: number };
  team?: { id: number; name: string; today_minutes: number; month_minutes: number; waiting: number }[];
};

export type Assignment = {
  id: number; employee_id: number; employee: string; client_id: number; client: string; category: string;
  title: string; instructions: string; deadline: string; priority: string; status: string; remarks: string;
  review_status: string | null; review_comment: string | null; cancelled: boolean; version: number;
};
export type CalendarItem = {
  id: number; kind: "statutory" | "firm" | "personal" | "note" | "task"; title: string; date: string; owner: string;
  done: boolean; editable: boolean; description?: string; remarks?: string; original?: string; day?: string; recurrence?: string;
};
export type Invoice = {
  id: number; client_id: number; client: string; number: string; invoice_date: string; due_date: string;
  amount: number; paid: number; balance: number; status: string; follow_up: string;
  assigned_to_id: number | null; assigned_to: string | null;
  receipts: { id: number; amount: number; note: string; received_on: string; reversed: boolean }[];
  notes: { id: number; by: string; status: string; remarks: string; at: string }[];
};

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { "X-Requested-With": "worklog", ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const d = data?.detail;
    const message = Array.isArray(d)
      ? d.map((e) => `${e.loc.at(-1)}: ${e.msg}`).join(". ")
      : d ?? "The server could not be reached";
    if (res.status === 401 && path !== "/auth/login" && path !== "/auth/me" && path !== "/setup") window.location.assign("/");
    throw new ApiError(res.status, message);
  }
  return data as T;
}
