import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, PencilLine, RotateCcw, Send } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { toast } from "sonner";
import { useLookups } from "@/components/Layout";
import { TaskForm } from "@/components/TaskForm";
import { Badge, Button, Card, Dialog, ErrorNote, Skeleton } from "@/components/ui";
import { api, type TaskDetail as Detail, type User } from "@/lib/api";
import { ACTIONS, day, hours, stamp } from "@/lib/utils";

export function TaskDetail({ user }: { user: User }) {
  const { id } = useParams();
  const qc = useQueryClient();
  const lookups = useLookups().data;
  const q = useQuery({ queryKey: ["task", id], queryFn: () => api<Detail>(`/tasks/${id}`) });
  const [dialog, setDialog] = useState<"" | "edit" | "approve" | "correct" | "submit">("");
  const [comment, setComment] = useState("");

  const act = useMutation({
    mutationFn: (path: string) => api(`/tasks/${id}/${path}`, "POST", path === "submit" ? { version: q.data!.version } : { version: q.data!.version, comment }),
    onSuccess: (_, path) => {
      toast.success(path === "approve" ? "Task approved" : path === "submit" ? "Sent to the CA for review" : "Correction requested");
      setDialog(""); setComment(""); qc.invalidateQueries();
    },
    onError: (e) => { toast.error(e.message); q.refetch(); },
  });

  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.isError) return <ErrorNote error={q.error} retry={q.refetch} />;
  const t = q.data;
  const canEdit = user.role === "employee" && (t.review_status === null || t.review_status === "Correction Requested");
  const canReview = user.role === "admin" && t.review_status === "Submitted";
  const info = (label: string, value: ReactNode) => <div><dt className="text-xs text-muted">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words">{value}</dd></div>;

  return (
    <div className="grid gap-5 xl:grid-cols-5">
      <div className="space-y-5 xl:col-span-3">
        {t.review_status === "Correction Requested" && (
          <div role="status" className="rounded-3xl border border-magenta/40 bg-magenta/10 p-5">
            <p className="font-medium">{t.reviewed_by?.name} requested a correction</p>
            <p className="mt-1 text-sm">{t.review_comment}</p>
          </div>
        )}
        <Card>
          <div className="mb-4 flex flex-wrap items-center gap-2"><Badge>{t.work_status}</Badge><Badge>{t.review_status}</Badge><span className="text-xs text-muted">Version {t.version}</span></div>
          <h2 className="text-2xl font-medium tracking-tight">{t.client.name}</h2>
          <dl className="mt-5 grid gap-5 sm:grid-cols-2">
            {info("Employee", t.employee.name)}{info("Category", t.category)}{info("Work date", day(t.work_date))}{info("Time spent", hours(t.minutes))}
            <div className="sm:col-span-2">{info("Description", t.description)}</div>
            <div className="sm:col-span-2">{info("Remarks", t.remarks || "None")}</div>
            {t.review_status === "Approved" && info("Approved by", `${t.reviewed_by?.name}, ${stamp(t.reviewed_at!)}`)}
            {t.review_status === "Approved" && t.review_comment && info("CA comment", t.review_comment)}
          </dl>
          {(canEdit || canReview) && (
            <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-line pt-5">
              {canEdit && <Button variant="glass" onClick={() => setDialog("edit")}><PencilLine className="size-4" />{t.review_status ? "Correct and resubmit" : "Edit"}</Button>}
              {canEdit && t.review_status === null && <Button onClick={() => setDialog("submit")}><Send className="size-4" />Submit for review</Button>}
              {canReview && <Button variant="warn" onClick={() => setDialog("correct")}><RotateCcw className="size-4" />Request correction</Button>}
              {canReview && <Button onClick={() => setDialog("approve")}><Check className="size-4" />Approve</Button>}
            </div>
          )}
        </Card>
      </div>

      <div className="space-y-5 xl:col-span-2">
        <Card title="Review history">
          <ol className="space-y-4 border-l border-line pl-4 text-sm">
            {t.events.map((e) => (
              <li key={e.id} className="relative">
                <span className="absolute -left-[1.3rem] top-1.5 size-2 rounded-full bg-gradient-to-br from-cyan to-violet" />
                <p>{e.actor.name} {ACTIONS[e.action]} {e.action === "correction_requested" ? "this task" : ""}</p>
                {e.comment && <p className="mt-1 rounded-xl bg-white/6 px-3 py-2 text-muted">{e.comment}</p>}
                <p className="text-xs text-muted">{stamp(e.created_at)} · version {e.version}</p>
              </li>
            ))}
          </ol>
        </Card>
        <Card title="Saved versions">
          <div className="space-y-2 text-sm">
            {t.revisions.map((r) => (
              <details key={r.version} className="rounded-2xl border border-line/70 px-4 py-2.5">
                <summary className="cursor-pointer">Version {r.version} <span className="text-muted">by {r.edited_by.name}, {stamp(r.created_at)}</span></summary>
                <dl className="mt-3 space-y-2">
                  {info("Client", r.snapshot.client_name)}{info("Category", r.snapshot.category)}{info("Work date", day(String(r.snapshot.work_date)))}
                  {info("Time", hours(Number(r.snapshot.minutes)))}{info("Work status", r.snapshot.work_status)}{info("Description", r.snapshot.description)}{info("Remarks", r.snapshot.remarks || "None")}
                </dl>
              </details>
            ))}
          </div>
        </Card>
      </div>

      {lookups && (
        <Dialog open={dialog === "edit"} onClose={() => setDialog("")} title="Edit task" description="The previous version stays on record.">
          <TaskForm lookups={lookups} task={t} onDone={() => setDialog("")} />
        </Dialog>
      )}
      <Dialog open={dialog === "submit" || dialog === "approve"} onClose={() => setDialog("")}
        title={dialog === "approve" ? "Approve this task?" : "Submit for review?"}
        description={dialog === "approve" ? "An approved task is locked and cannot be edited." : "You cannot edit it while the CA is reviewing."}>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDialog("")}>Cancel</Button>
          <Button disabled={act.isPending} onClick={() => act.mutate(dialog)}>{dialog === "approve" ? "Approve" : "Submit"}</Button>
        </div>
      </Dialog>
      <Dialog open={dialog === "correct"} onClose={() => setDialog("")} title="Request correction" description="Tell the employee what needs to change. A comment is required.">
        <textarea className="field" rows={4} maxLength={2000} aria-label="Correction comment" value={comment} onChange={(e) => setComment(e.target.value)} />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDialog("")}>Cancel</Button>
          <Button disabled={act.isPending || comment.trim().length < 3} onClick={() => act.mutate("request-correction")}>Send back</Button>
        </div>
      </Dialog>
    </div>
  );
}
