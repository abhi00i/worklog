import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button, Card, Empty, ErrorNote, Field, Skeleton } from "@/components/ui";
import { api, type User } from "@/lib/api";
import { currentSubscription, disablePush, enablePush, installPrompt, supported } from "@/lib/push";
import { cn, stamp } from "@/lib/utils";

export type Centre = {
  unread: number; muted: string[]; topics: string[];
  items: { id: number; topic: string; title: string; body: string; url: string; read: boolean; at: string }[];
};
export const useCentre = () => useQuery({ queryKey: ["notifications"], queryFn: () => api<Centre>("/notifications"), refetchInterval: 60_000 });

const TOPIC: Record<string, string> = { task: "Tasks", review: "Reviews", calendar: "Calendar", payment: "Payment follow-ups", announcement: "Announcements" };

function Device() {
  const [on, setOn] = useState(false);
  useEffect(() => { currentSubscription().then((s) => setOn(!!s)).catch(() => {}); }, []);
  const act = async (fn: () => Promise<unknown>, done: string) => {
    try { await fn(); toast.success(done); setOn(!!(await currentSubscription())); } catch (e) { toast.error((e as Error).message); }
  };
  return (
    <Card title="This device">
      {!supported() ? <p className="text-sm text-muted">{/iPhone|iPad/.test(navigator.userAgent) ? "On iPhone or iPad: open this site in Safari, tap Share, then Add to Home Screen. Open WorkLog from that icon and turn notifications on there." : "This browser cannot receive notifications. Use Chrome or Edge."}</p> : (
        <div className="flex flex-wrap gap-2">
          {on ? <Button variant="glass" size="sm" onClick={() => act(disablePush, "Notifications turned off")}>Turn off</Button>
              : <Button size="sm" onClick={() => act(enablePush, "Notifications turned on")}>Turn on notifications</Button>}
          {on && <Button variant="glass" size="sm" onClick={() => act(() => api("/push/test", "POST"), "Test sent. It should appear shortly.")}>Send a test</Button>}
          <Button variant="ghost" size="sm" onClick={() => installPrompt ? installPrompt.prompt() : toast.info("Use the browser menu: Install app, or Add to Home screen")}>Install app</Button>
        </div>
      )}
      <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-muted">
        <li>Android: in Chrome, open the menu, then Add to Home screen and Install.</li>
        <li>Windows: in Chrome or Edge, use the install icon at the right of the address bar.</li>
        <li>No alerts? Allow notifications for this site and for the browser in phone or Windows settings, and turn off battery saving for it.</li>
        <li>Delivery depends on the device, browser, permission and internet. On Windows the browser may need to be running in the background.</li>
      </ul>
    </Card>
  );
}

export function Notifications({ user }: { user: User }) {
  const q = useCentre();
  const qc = useQueryClient();
  const [news, setNews] = useState({ title: "", body: "" });
  const run = async (path: string, method: string, body?: unknown) => {
    try { await api(path, method, body); await qc.invalidateQueries({ queryKey: ["notifications"] }); return true; }
    catch (e) { toast.error((e as Error).message); return false; }
  };
  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <ErrorNote error={q.error} retry={q.refetch} />;
  const d = q.data;
  async function announce(e: FormEvent) {
    e.preventDefault();
    if (await run("/announcements", "POST", news)) { toast.success("Announcement sent"); setNews({ title: "", body: "" }); }
  }
  return (
    <div className="grid gap-5 xl:grid-cols-5">
      <Card title={`Notifications (${d.unread} unread)`} className="xl:col-span-3" action={d.unread > 0 && <Button size="sm" variant="glass" onClick={() => run("/notifications/read", "POST")}>Mark all as read</Button>}>
        {d.items.length === 0 ? <Empty title="No notifications yet" /> : (
          <ul className="space-y-2">{d.items.map((n) => (
            <li key={n.id}>
              <Link to={n.url} onClick={() => !n.read && run(`/notifications/${n.id}/read`, "POST")} className={cn("block rounded-2xl px-4 py-3 text-sm hover:bg-white/10", n.read ? "bg-white/3 text-muted" : "bg-white/8")}>
                <span className="flex justify-between gap-3"><span className="font-medium">{n.title}</span>{!n.read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-cyan" aria-label="Unread" />}</span>
                <span className="block">{n.body}</span><span className="text-xs text-muted">{stamp(n.at)}</span>
              </Link>
            </li>
          ))}</ul>
        )}
      </Card>
      <div className="space-y-5 xl:col-span-2">
        <Device />
        <Card title="Alert me about">
          {d.topics.map((t) => (
            <label key={t} className="flex min-h-10 items-center gap-3 text-sm">
              <input type="checkbox" checked={!d.muted.includes(t)} onChange={(e) => run("/notifications/preferences", "PUT", { muted: e.target.checked ? d.muted.filter((m) => m !== t) : [...d.muted, t] })} />{TOPIC[t]}
            </label>
          ))}
        </Card>
        {user.role === "admin" && (
          <Card title="Announcement to everyone">
            <form onSubmit={announce} className="grid gap-3">
              <Field label="Title"><input className="field" required minLength={3} maxLength={120} value={news.title} onChange={(e) => setNews({ ...news, title: e.target.value })} /></Field>
              <Field label="Message"><textarea className="field" rows={3} required minLength={3} maxLength={500} value={news.body} onChange={(e) => setNews({ ...news, body: e.target.value })} /></Field>
              <Button type="submit" size="sm">Send</Button>
            </form>
          </Card>
        )}
      </div>
    </div>
  );
}
