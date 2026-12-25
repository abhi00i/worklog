import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export const cn = (...c: ClassValue[]) => twMerge(clsx(c));
export const hours = (m: number) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`);
export const toDate = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };
export const toIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const day = (iso: string) => toDate(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
export const stamp = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
export const money = (n: number) => n.toLocaleString("en-IN", { style: "currency", currency: "INR" });
export const addDays = (iso: string, n: number) => { const d = toDate(iso); d.setDate(d.getDate() + n); return toIso(d); };
export const monthRange = (month: string) => { const [y, m] = month.split("-").map(Number); return { start: `${month}-01`, end: toIso(new Date(y, m, 0)) }; };
export const ACTIONS: Record<string, string> = {
  created: "created", edited: "edited", submitted: "submitted", resubmitted: "resubmitted",
  approved: "approved", correction_requested: "requested a correction on",
};
