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
        "inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" && "bg-notary text-white hover:bg-notary/90",
        variant === "secondary" && "border border-rule bg-surface hover:bg-paper",
        variant === "danger" && "border border-danger/40 text-danger hover:bg-danger/10",
        variant === "quiet" && "text-muted hover:text-ink",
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
          className={clsx("rounded-md border bg-surface px-3 py-2 text-sm", error ? "border-danger" : "border-rule")}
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
      <select ref={ref} id={id} className="rounded-md border border-rule bg-surface px-2.5 py-2 text-sm" {...p}>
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
        "rounded-md border-l-4 px-4 py-3 text-sm",
        tone === "info" && "border-rule bg-surface",
        tone === "success" && "border-notary bg-notary/10",
        tone === "error" && "border-danger bg-danger/10",
        tone === "warning" && "border-caution bg-caution/10",
      )}
    >
      {children}
    </div>
  );
}

/** A section of a page. Not a card grid: sections are separated by space and a heading, not boxes everywhere. */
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
    <section className="flex flex-col gap-4 border-t border-rule pt-6 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{title}</h2>
          {description && <p className="max-w-prose text-sm text-muted">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-col gap-2">
      <h1 className="text-display">{title}</h1>
      {children && <div className="max-w-prose text-muted">{children}</div>}
    </header>
  );
}

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "notary" | "caution" | "danger";
}) {
  return (
    <span
      className={clsx(
        "inline-flex items-center rounded px-1.5 py-0.5 text-xs font-semibold",
        tone === "neutral" && "bg-rule/60 text-ink",
        tone === "notary" && "bg-notary/15 text-notary",
        tone === "caution" && "bg-caution/15 text-caution",
        tone === "danger" && "bg-danger/15 text-danger",
      )}
    >
      {children}
    </span>
  );
}

export function Table({ head, children, caption }: { head: string[]; children: ReactNode; caption: string }) {
  return (
    <div className="overflow-x-auto rounded-md border border-rule bg-surface">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b border-rule text-muted">
          <tr>
            {head.map((h) => (
              <th key={h} scope="col" className="px-3 py-2 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-rule">{children}</tbody>
      </table>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-md border border-dashed border-rule px-6 py-10 text-center">
      <p className="font-semibold">{title}</p>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </div>
  );
}
