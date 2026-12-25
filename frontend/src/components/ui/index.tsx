import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { cva, type VariantProps } from "class-variance-authority";
import { Command } from "cmdk";
import { CalendarDays, Check, ChevronsUpDown, Inbox, X } from "lucide-react";
import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { DayPicker } from "react-day-picker";
import { cn, day, toDate, toIso } from "@/lib/utils";

const button = cva(
  "inline-flex items-center justify-center gap-2 rounded-full font-medium transition duration-150 ease-entrance disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap",
  {
    variants: {
      variant: {
        primary: "bg-white text-[#2f2f33] hover:bg-white/85",
        glass: "glass hover:bg-white/10",
        ghost: "text-muted hover:text-ink hover:bg-white/8",
        warn: "border border-magenta/40 bg-magenta/10 text-pink-200 hover:bg-magenta/20",
      },
      size: { md: "h-11 px-5 text-sm", sm: "h-9 px-3.5 text-sm", icon: "size-10" },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export function Button({ className, variant, size, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof button>) {
  return <button type="button" className={cn(button({ variant, size }), className)} {...props} />;
}

export function Card({ title, action, className, children }: { title?: string; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn("glass min-w-0 rounded-3xl p-5 animate-rise", className)}>
      {title && (
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-medium">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

const TONES: Record<string, string> = {
  Paid: "border-cyan/40 bg-cyan/10 text-cyan-200",
  Overdue: "border-magenta/40 bg-magenta/10 text-pink-200",
  "Partially Paid": "border-violet/40 bg-violet/10 text-violet-200",
  Unpaid: "border-amber-300/30 bg-amber-300/10 text-amber-200",
  Urgent: "border-magenta/40 bg-magenta/10 text-pink-200",
  High: "border-amber-300/30 bg-amber-300/10 text-amber-200",
  Medium: "border-azure/40 bg-azure/15 text-blue-200",
  Approved: "border-cyan/40 bg-cyan/10 text-cyan-200",
  Submitted: "border-azure/40 bg-azure/15 text-blue-200",
  "Correction Requested": "border-magenta/40 bg-magenta/10 text-pink-200",
  Completed: "border-line bg-white/6 text-ink",
  "In Progress": "border-violet/40 bg-violet/10 text-violet-200",
  Pending: "border-amber-300/30 bg-amber-300/10 text-amber-200",
};
export function Badge({ children }: { children: string | null }) {
  const label = children ?? "Not submitted";
  return <span className={cn("inline-block whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs", TONES[label] ?? "border-dashed border-line text-muted")}>{label}</span>;
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block min-w-0", className)}>
      <span className="mb-1.5 block text-xs text-muted">{label}</span>
      {children}
    </label>
  );
}

export function Dialog({ open, onClose, title, description, children }: { open: boolean; onClose: () => void; title: string; description: string; children: ReactNode }) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-base/70 backdrop-blur-sm" />
        <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 max-h-[92dvh] w-[min(40rem,calc(100vw-1.5rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl border border-line bg-raised p-6 shadow-2xl">
          <div className="mb-5 flex items-start justify-between gap-4">
            <div>
              <DialogPrimitive.Title className="text-xl font-medium">{title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-1 text-sm text-muted">{description}</DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close asChild><Button variant="ghost" size="icon" aria-label="Close"><X className="size-4" /></Button></DialogPrimitive.Close>
          </div>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

const popover = "z-[60] rounded-2xl border border-line bg-raised p-1.5 shadow-2xl";

export function Combobox({ value, onChange, options, placeholder, label }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder: string; label: string }) {
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.value === value);
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen} modal>
      <PopoverPrimitive.Trigger asChild>
        <button type="button" role="combobox" aria-expanded={open} aria-label={label} className="field flex items-center justify-between gap-2 text-left">
          <span className={cn("truncate", !selected && "text-muted/60")}>{selected?.label ?? placeholder}</span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted" />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content align="start" sideOffset={6} className={cn(popover, "w-[var(--radix-popover-trigger-width)] min-w-56")}>
          <Command>
            <Command.Input placeholder="Type to search" className="field mb-1.5" />
            <Command.List className="max-h-56 overflow-y-auto">
              <Command.Empty className="px-3 py-4 text-sm text-muted">No match</Command.Empty>
              {options.map((o) => (
                <Command.Item key={o.value} value={o.label} onSelect={() => { onChange(o.value); setOpen(false); }}
                  className="flex cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-sm data-[selected=true]:bg-white/10">
                  {o.label}{o.value === value && <Check className="size-4 text-cyan" />}
                </Command.Item>
              ))}
            </Command.List>
          </Command>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export function DateField({ value, onChange, max, label }: { value: string; onChange: (v: string) => void; max?: string; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen} modal>
      <PopoverPrimitive.Trigger asChild>
        <button type="button" aria-label={label} className="field flex items-center justify-between gap-2 text-left">
          <span className={cn(!value && "text-muted/60")}>{value ? day(value) : "Any date"}</span>
          <CalendarDays className="size-4 shrink-0 text-muted" />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content sideOffset={6} className={cn(popover, "p-3")}>
          <DayPicker mode="single" selected={value ? toDate(value) : undefined} defaultMonth={value ? toDate(value) : undefined}
            disabled={max ? { after: toDate(max) } : undefined}
            onSelect={(d) => { onChange(d ? toIso(d) : ""); setOpen(false); }} />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export const Skeleton = ({ className }: { className?: string }) => <div className={cn("animate-pulse rounded-2xl bg-white/6", className)} />;

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center py-10 text-center">
      <Inbox className="mb-3 size-7 text-violet" />
      <p className="font-medium">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-sm text-muted">{hint}</p>}
    </div>
  );
}

export function ErrorNote({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <div role="alert" className="glass rounded-3xl p-6 text-center">
      <p className="mb-3 text-sm">{error.message}</p>
      <Button variant="glass" size="sm" onClick={retry}>Try again</Button>
    </div>
  );
}
