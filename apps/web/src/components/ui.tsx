import { clsx } from "clsx";
import {
  forwardRef,
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";

export function Button({
  variant = "primary",
  className,
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" | "quiet" }) {
  return (
    <button
      {...p}
      className={clsx(
        "inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" && "bg-notary text-white shadow-sm hover:bg-notary/90 active:bg-notary",
        variant === "secondary" && "border border-rule bg-surface text-ink hover:border-muted/40 hover:bg-paper",
        variant === "danger" && "border border-danger/40 bg-surface text-danger hover:bg-danger/10",
        variant === "quiet" && "px-2 text-muted hover:text-ink",
        className,
      )}
    />
  );
}

interface FieldProps {
  label: string;
  error?: string | undefined;
  hint?: string;
}

export const TextField = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & FieldProps>(
  function TextField({ label, error, hint, className, ...p }, ref) {
    const id = useId();
    const msgId = `${id}-msg`;
    return (
      <div className={clsx("flex flex-col gap-1.5", className)}>
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        <input
          ref={ref}
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? msgId : undefined}
          className={clsx("h-10 rounded-lg border bg-surface px-3 text-sm", error ? "border-danger" : "border-rule")}
          {...p}
        />
        {(error || hint) && (
          <p id={msgId} className={clsx("text-sm", error ? "text-danger" : "text-muted")}>
            {error ?? hint}
          </p>
        )}
      </div>
    );
  },
);

export const SelectField = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement> & { label: string; hideLabel?: boolean }
>(function SelectField({ label, hideLabel, className, children, ...p }, ref) {
  const id = useId();
  return (
    <div className={clsx("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className={clsx("text-sm font-semibold", hideLabel && "sr-only")}>
        {label}
      </label>
      <select ref={ref} id={id} className="h-10 rounded-lg border border-rule bg-surface px-2.5 text-sm" {...p}>
        {children}
      </select>
    </div>
  );
});

export function Notice({
  tone = "info",
  children,
}: {
  tone?: "info" | "success" | "error" | "warning";
  children: ReactNode;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={clsx(
        "flex gap-3 rounded-lg border px-4 py-3 text-sm",
        tone === "info" && "border-rule bg-surface",
        tone === "success" && "border-notary/30 bg-notary/[0.07]",
        tone === "error" && "border-danger/30 bg-danger/[0.07]",
        tone === "warning" && "border-caution/30 bg-caution/[0.08]",
      )}
    >
      <span
        aria-hidden="true"
        className={clsx(
          "mt-1.5 h-2 w-2 shrink-0 rounded-full",
          tone === "info" && "bg-muted",
          tone === "success" && "bg-notary",
          tone === "error" && "bg-danger",
          tone === "warning" && "bg-caution",
        )}
      />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** A panel on a page: a titled block of related content. */
export function Section({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-rule bg-surface p-5 shadow-panel md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{title}</h2>
          {description && <p className="mt-0.5 max-w-prose text-sm text-muted">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-col gap-2">
      <h1 className="text-display">{title}</h1>
      {children && <div className="max-w-3xl text-sm text-muted">{children}</div>}
    </header>
  );
}

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "notary" | "good" | "caution" | "danger";
}) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold",
        tone === "neutral" && "bg-rule/70 text-ink",
        tone === "notary" && "bg-notary/10 text-notary",
        tone === "good" && "bg-success/10 text-success",
        tone === "caution" && "bg-caution/15 text-caution",
        tone === "danger" && "bg-danger/10 text-danger",
      )}
    >
      {children}
    </span>
  );
}

export function Table({ head, children, caption }: { head: string[]; children: ReactNode; caption: string }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-rule bg-surface">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b border-rule bg-paper/70">
          <tr>
            {head.map((h) => (
              <th key={h} scope="col" className="px-4 py-2.5">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-rule [&_td]:px-4 [&_td]:py-3">{children}</tbody>
      </table>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-rule bg-paper/50 px-6 py-10 text-center">
      <span aria-hidden="true" className="mb-3 grid h-10 w-10 place-items-center rounded-full border border-rule bg-surface text-muted">
        <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="3.5" y="4" width="13" height="12" rx="2" />
          <path d="M3.5 8h13M7 11.5h6" strokeLinecap="round" />
        </svg>
      </span>
      <p className="font-semibold">{title}</p>
      {children && <div className="mt-1 max-w-prose text-sm text-muted">{children}</div>}
    </div>
  );
}

/** The organization's seal: its initials in a ringed stamp. The one ornamental element of the app. */
export function Seal({ name, size = "md" }: { name: string; size?: "sm" | "md" | "lg" }) {
  const initials =
    name
      .replace(/\(.*?\)/g, "")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "C";
  return (
    <span
      aria-hidden="true"
      className={clsx(
        "relative grid shrink-0 place-items-center rounded-full border-2 border-seal font-bold text-seal",
        size === "sm" && "h-8 w-8 text-[0.7rem]",
        size === "md" && "h-10 w-10 text-sm",
        size === "lg" && "h-14 w-14 text-lg",
      )}
    >
      <span className="absolute inset-[3px] rounded-full border border-dashed border-seal/60" />
      <span className="relative tracking-wide">{initials}</span>
    </span>
  );
}
