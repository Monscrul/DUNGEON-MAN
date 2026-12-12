import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

type Variant = "primary" | "secondary" | "ghost" | "danger";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-gold-500 text-ink-950 hover:bg-gold-400 active:bg-gold-600 shadow-[0_1px_0_rgb(255_255_255/0.25)_inset]",
  secondary: "bg-ink-700 text-ink-100 hover:bg-ink-600 border border-ink-600",
  ghost: "text-ink-200 hover:bg-ink-800 hover:text-ink-100",
  danger: "bg-blood-700/60 text-blood-400 hover:bg-blood-700 border border-blood-700",
};

export function Button({
  variant = "secondary",
  size = "md",
  busy,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" | "lg"; busy?: boolean }) {
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed select-none",
        size === "sm" && "px-2.5 py-1 text-sm",
        size === "md" && "px-4 py-2 text-sm",
        size === "lg" && "px-5 py-2.5 text-base",
        VARIANTS[variant],
        className,
      )}
    >
      {busy && <Spinner className="size-4" />}
      {children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cx("animate-spin", className ?? "size-5")} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Card({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={cx("rounded-xl border border-ink-700 bg-ink-850/80 backdrop-blur-sm", className)}>
      {children}
    </div>
  );
}

export function Field({ label, hint, error, children, className }: { label: ReactNode; hint?: ReactNode; error?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1 block text-sm font-medium text-ink-200">{label}</span>
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-ink-400">{hint}</span>}
      {error && <span className="mt-1 block text-xs text-blood-400">{error}</span>}
    </label>
  );
}

const inputBase =
  "w-full rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 text-ink-100 placeholder:text-ink-500 focus:border-gold-600 focus:outline-none focus:ring-1 focus:ring-gold-600 disabled:opacity-60";

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={cx(inputBase, className)} />;
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...rest} className={cx(inputBase, "min-h-20 resize-y", className)} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...rest} className={cx(inputBase, "pr-8", className)}>
      {children}
    </select>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cx("relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors", checked ? "bg-gold-500" : "bg-ink-600")}
      >
        <span className={cx("absolute top-0.5 size-4 rounded-full bg-ink-100 transition-all", checked ? "left-4.5" : "left-0.5")} />
      </button>
      <label htmlFor={id} className="cursor-pointer text-sm">
        <span className="text-ink-100">{label}</span>
        {hint && <span className="block text-xs text-ink-400">{hint}</span>}
      </label>
    </div>
  );
}

export function Badge({ tone = "neutral", children, className }: { tone?: "neutral" | "gold" | "green" | "red" | "purple" | "blue"; children: ReactNode; className?: string }) {
  const tones = {
    neutral: "bg-ink-700 text-ink-200",
    gold: "bg-gold-700/40 text-gold-300",
    green: "bg-moss-500/15 text-moss-400",
    red: "bg-blood-700/40 text-blood-400",
    purple: "bg-arcane-500/15 text-arcane-400",
    blue: "bg-sky-400/15 text-sky-400",
  };
  return <span className={cx("inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium", tones[tone], className)}>{children}</span>;
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = typeof error === "string" ? error : ((error as { message?: string }).message ?? String(error));
  const details = (error as { details?: string[] }).details ?? [];
  return (
    <div role="alert" className="rounded-lg border border-blood-700 bg-blood-700/20 px-3 py-2 text-sm text-blood-400">
      {msg}
      {details.length > 0 && (
        <ul className="mt-1 list-disc pl-5">
          {details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={cx(
        "m-auto w-[calc(100%-2rem)] rounded-2xl border border-ink-600 bg-ink-850 p-0 text-ink-100 shadow-2xl backdrop:bg-ink-950/70 backdrop:backdrop-blur-sm",
        wide ? "max-w-3xl" : "max-w-lg",
      )}
    >
      {open && (
        <div className="max-h-[85dvh] overflow-y-auto p-5 scroll-thin">
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2 className="text-xl">{title}</h2>
            <button onClick={onClose} className="rounded p-1 text-ink-400 hover:bg-ink-700 hover:text-ink-100" aria-label="Close">
              ✕
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, className }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (t: T) => void; className?: string }) {
  return (
    <div role="tablist" className={cx("flex gap-1 overflow-x-auto border-b border-ink-700 scroll-thin", className)}>
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cx(
            "shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition-colors",
            value === t.id ? "border-gold-500 text-gold-300" : "border-transparent text-ink-300 hover:text-ink-100",
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Empty({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-ink-600 px-6 py-10 text-center">
      <p className="font-serif text-lg text-parchment">{title}</p>
      {children && <div className="mt-2 text-sm text-ink-300">{children}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-ink-300">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-lg bg-ink-800 px-3 py-2 text-center">
      <div className="text-[0.65rem] font-semibold uppercase tracking-wider text-ink-400">{label}</div>
      <div className="font-serif text-xl text-parchment tabular-nums">{value}</div>
      {sub && <div className="text-xs text-ink-300">{sub}</div>}
    </div>
  );
}

export function Bar({ value, max, tone = "red", className }: { value: number; max: number; tone?: "red" | "gold" | "purple"; className?: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  const color = tone === "red" ? (pct > 50 ? "bg-moss-500" : pct > 25 ? "bg-gold-500" : "bg-blood-500") : tone === "gold" ? "bg-gold-500" : "bg-arcane-500";
  return (
    <div className={cx("h-2 w-full overflow-hidden rounded-full bg-ink-700", className)}>
      <div className={cx("h-full rounded-full transition-all duration-500", color)} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Portrait({ url, name, className }: { url?: string; name: string; className?: string }) {
  if (url)
    return <img src={url} alt="" className={cx("rounded-lg object-cover bg-ink-700", className ?? "size-12")} />;
  const initials = name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <div className={cx("flex items-center justify-center rounded-lg bg-gradient-to-br from-ink-600 to-ink-800 font-serif text-gold-300", className ?? "size-12")} aria-hidden>
      {initials}
    </div>
  );
}

export function confirmAction(message: string) {
  return window.confirm(message);
}
