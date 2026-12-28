import "../auth-modern.css";
import "../auth-flow.css";
import { zodResolver } from "@hookform/resolvers/zod";
import { forgotPasswordSchema, loginSchema, registerSchema, resetPasswordSchema } from "@consentos/validation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useForm, type FieldValues, type Path, type UseFormSetError } from "react-hook-form";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { z } from "zod";
import { Button, Notice, TextField } from "../components/ui";
import { api, ApiError, tokenFromFragment, type Session } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useTenant } from "../lib/tenant";
import { LegalLinks } from "./legal";

/** Server-side field errors land on the matching inputs; everything else becomes a form-level message. */
function applyServerErrors<T extends FieldValues>(
  err: unknown,
  setError: UseFormSetError<T>,
  fields: string[],
): string | null {
  if (!(err instanceof ApiError)) return "The service could not be reached. Check your connection and try again.";
  let placed = false;
  for (const f of fields) {
    const m = err.field(f);
    if (m) {
      setError(f as Path<T>, { message: m });
      placed = true;
    }
  }
  if (err.status === 429) return `Too many attempts. Try again in ${err.retryAfter ?? 60} seconds.`;
  return placed ? null : err.message;
}

/** Reads a single-use token from the URL fragment once, then removes it from the address bar and history. */
function useFragmentToken(): string | null {
  const [token] = useState(() => tokenFromFragment(window.location.hash));
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }, []);
  return token;
}

const FEATURES: { title: string; text: string; icon: ReactNode }[] = [
  { title: "Signed consent receipts", text: "Every choice is stored as proof you can show a regulator.",
    icon: <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 3 4 5.5v4.2c0 3.6 2.5 6.3 6 7.3 3.5-1 6-3.7 6-7.3V5.5L10 3Z" /><path d="m7.5 10 1.8 1.8 3.4-3.6" /></svg> },
  { title: "Automatic cookie scans", text: "Find every cookie and tracker, and catch tracking before consent.",
    icon: <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="m13 13 4 4" /></svg> },
  { title: "Privacy requests on time", text: "Deadlines, reminders and replies for every access or erasure request.",
    icon: <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="7" /><path d="M10 6v4.2l2.8 1.8" /></svg> },
];

export function AuthFrame({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
      <aside className="auth-hero hidden flex-col justify-between overflow-hidden p-12 lg:flex">
        <div className="auth-grid" aria-hidden="true" />
        <p className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="auth-logo" aria-hidden="true">
            <svg viewBox="0 0 20 20" className="h-5 w-5 text-white" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M10 3 4 5.5v4.2c0 3.6 2.5 6.3 6 7.3 3.5-1 6-3.7 6-7.3V5.5L10 3Z" /><path d="m7.5 10 1.8 1.8 3.4-3.6" /></svg>
          </span>
          <span>ANTI<span className="text-indigo-300">MORA</span></span>
        </p>
        <div className="max-w-xl">
          <div className="auth-rise mb-6 flex flex-wrap gap-2">
            <span className="auth-chip"><i />DPDP Act</span>
            <span className="auth-chip"><i />GDPR</span>
          </div>
          <h2 className="auth-rise text-5xl font-semibold leading-[1.12] tracking-tight">
            <span className="auth-headline">Every</span>{" "}
            <span className="auth-words" aria-hidden="true">
              <span>consent</span><span>cookie</span><span>request</span><span>vendor</span>
            </span>
            <span className="sr-only">consent, cookie, request and vendor</span>
            <br /><span className="auth-headline">on record.</span>
          </h2>
          <p className="auth-lead auth-rise mt-5 text-lg leading-8" style={{ "--i": 1 } as React.CSSProperties}>One place for consent, cookies and privacy requests, built for the DPDP Act and GDPR.</p>
          <ul className="mt-9 grid gap-3">
            {FEATURES.map((f, i) => (
              <li key={f.title} className="auth-feature auth-rise" style={{ "--i": i + 2 } as React.CSSProperties}>
                {f.icon}
                <span>
                  <span className="block text-sm font-semibold text-white">{f.title}</span>
                  <span className="block text-sm leading-6 text-white/60">{f.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-sm text-white/50">Records are hash-chained, so any change to history is detectable.</p>
      </aside>
      <main className="auth-main flex items-center justify-center px-5 py-10">
        <div className="auth-card flex flex-col gap-7">
          <div>
            <p className="mb-3 flex items-center gap-2 text-base font-bold tracking-tight lg:hidden">
              <span className="auth-logo !h-8 !w-8 !rounded-lg" aria-hidden="true">
                <svg viewBox="0 0 20 20" className="h-4 w-4 text-white" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M10 3 4 5.5v4.2c0 3.6 2.5 6.3 6 7.3 3.5-1 6-3.7 6-7.3V5.5L10 3Z" /><path d="m7.5 10 1.8 1.8 3.4-3.6" /></svg>
              </span>
              <span>ANTI<span className="text-seal">MORA</span></span>
            </p>
            <h1 className="mt-1 text-display">{title}</h1>
          </div>
          {children}
          {footer && <div className="text-sm text-muted">{footer}</div>}
          <LegalLinks />
        </div>
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- sign in

const mfaCodeForm = z.object({
  code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code from your authenticator app"),
});
const recoveryForm = z.object({
  recoveryCode: z.string().regex(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/i, "Use the format ABCDE-FGHJK"),
});

const SSO_MESSAGE: Record<string, string> = {
  cancelled: "Sign-in was cancelled.",
  no_account: "There is no ANTIMORA account that can sign in this way for that email. Ask an administrator to invite you, or sign in with your password.",
  unavailable: "That sign-in is not available right now. Try again later, or use your password.",
  unsafe_email: "The provider did not confirm that email address, so we could not sign you in.",
  not_set_up: "Company sign-in is not turned on for that organization. Ask an administrator, or use your password.",
  failed: "Sign-in did not complete. Try again.",
};
/** What the provider sign-in left in the address: a second-factor challenge (in the fragment) or an error code (in the query). */
function readSsoReturn(): { challenge: string | null; error: string | null } {
  const m = /^#sso_mfa=([A-Za-z0-9_.-]+)$/.exec(window.location.hash);
  const e = new URLSearchParams(window.location.search).get("sso_error");
  return { challenge: m ? m[1]! : null, error: e ? (SSO_MESSAGE[e] ?? SSO_MESSAGE.failed!) : null };
}

/** Buttons for the providers the server has switched on (Google, Microsoft). Nothing is shown when none are. */
function SsoButtons() {
  const [providers, setProviders] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    let live = true;
    api.get<{ providers: { id: string; name: string }[] }>("/auth/oidc/providers").then((r) => { if (live) setProviders(r.providers); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  if (!providers.length) return null;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-center text-sm text-muted">or</p>
      {providers.map((p) => (
        <a key={p.id} href={`/api/v1/auth/oidc/${p.id}/start`} className="rounded-md border border-rule px-4 py-2 text-center text-sm font-semibold hover:bg-paper">Sign in with {p.name}</a>
      ))}
    </div>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? "/";
  const [sso] = useState(readSsoReturn);
  const [challenge, setChallenge] = useState<string | null>(sso.challenge);
  const [formError, setFormError] = useState<string | null>(sso.error);
  const { data: tenant } = useTenant();
  useEffect(() => {
    // The challenge token and error code are single-use; take them out of the address bar.
    if (sso.challenge || sso.error) window.history.replaceState(null, "", window.location.pathname);
  }, [sso]);
  const done = (s: Session) => {
    api.setSession(s);
    navigate(from, { replace: true });
  };

  const form = useForm<z.input<typeof loginSchema>>({ resolver: zodResolver(loginSchema) });
  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const r = await api.post<Session | { mfaRequired: true; challengeToken: string }>("/auth/login", values);
      if ("mfaRequired" in r) setChallenge(r.challengeToken);
      else done(r);
    } catch (err) {
      if (err instanceof ApiError && err.code === "email_not_verified")
        setFormError("Verify your email address first. Check your inbox for the link.");
      else setFormError(applyServerErrors(err, form.setError, ["email", "password"]));
    }
  });

  if (challenge) return <MfaStep challengeToken={challenge} onDone={done} onRestart={() => setChallenge(null)} />;
  return (
    <AuthFrame
      title={tenant ? `Sign in to ${tenant.name}` : "Sign in"}
      footer={
        <>
          New to ANTIMORA?{" "}
          <Link className="font-semibold text-notary underline" to="/register">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {formError && <Notice tone="error">{formError}</Notice>}
        <TextField
          label="Email"
          type="email"
          autoComplete="username"
          {...form.register("email")}
          error={form.formState.errors.email?.message}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          {...form.register("password")}
          error={form.formState.errors.password?.message}
        />
        <Button type="submit" disabled={form.formState.isSubmitting}>
          Sign in
        </Button>
        <SsoButtons />
        <Link to="/forgot-password" className="text-sm text-muted underline">
          Forgot your password?
        </Link>
      </form>
    </AuthFrame>
  );
}

function MfaStep({
  challengeToken,
  onDone,
  onRestart,
}: {
  challengeToken: string;
  onDone: (s: Session) => void;
  onRestart: () => void;
}) {
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const codeForm = useForm<z.input<typeof mfaCodeForm>>({ resolver: zodResolver(mfaCodeForm) });
  const recForm = useForm<z.input<typeof recoveryForm>>({ resolver: zodResolver(recoveryForm) });
  const verify = async (proof: { code: string } | { recoveryCode: string }) => {
    setError(null);
    try {
      onDone(await api.post<Session>("/auth/mfa/verify", { challengeToken, ...proof }));
    } catch (err) {
      if (err instanceof ApiError && /expired/.test(err.message)) {
        setError("This sign-in attempt expired or had too many wrong codes. Sign in again.");
      } else setError(err instanceof ApiError ? err.message : "The service could not be reached.");
    }
  };
  return (
    <AuthFrame
      title="Confirm it’s you"
      footer={
        <button className="underline" onClick={onRestart}>
          Start over
        </button>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      {!useRecovery ? (
        <form
          onSubmit={codeForm.handleSubmit((v) => verify({ code: v.code }))}
          className="flex flex-col gap-4"
          noValidate
        >
          <TextField
            label="Authentication code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            autoFocus
            {...codeForm.register("code")}
            error={codeForm.formState.errors.code?.message}
          />
          <Button type="submit" disabled={codeForm.formState.isSubmitting}>
            Verify
          </Button>
          <button type="button" className="text-left text-sm text-muted underline" onClick={() => setUseRecovery(true)}>
            Use a recovery code instead
          </button>
        </form>
      ) : (
        <form
          onSubmit={recForm.handleSubmit((v) => verify({ recoveryCode: v.recoveryCode.toUpperCase() }))}
          className="flex flex-col gap-4"
          noValidate
        >
          <TextField
            label="Recovery code"
            autoComplete="off"
            autoFocus
            {...recForm.register("recoveryCode")}
            error={recForm.formState.errors.recoveryCode?.message}
            hint="Each recovery code works once."
          />
          <Button type="submit" disabled={recForm.formState.isSubmitting}>
            Verify
          </Button>
          <button
            type="button"
            className="text-left text-sm text-muted underline"
            onClick={() => setUseRecovery(false)}
          >
            Use your authenticator app
          </button>
        </form>
      )}
    </AuthFrame>
  );
}

// ---------------------------------------------------------------------------------------------- register & verify

export function RegisterPage() {
  const [sent, setSent] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<z.input<typeof registerSchema>>({ resolver: zodResolver(registerSchema) });
  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      await api.post("/auth/register", values);
      setSent(true);
    } catch (err) {
      setFormError(applyServerErrors(err, form.setError, ["email", "password", "displayName"]));
    }
  });
  if (sent) {
    return (
      <AuthFrame
        title="Check your email"
        footer={
          <Link className="underline" to="/login">
            Back to sign in
          </Link>
        }
      >
        <p>
          We sent a verification link to the address you entered. Open it to activate your account. The link works once
          and expires in 24 hours.
        </p>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame
      title="Create your account"
      footer={
        <>
          Already have an account?{" "}
          <Link className="font-semibold text-notary underline" to="/login">
            Sign in
          </Link>
          {" · "}
          <Link className="underline" to="/pricing">
            See pricing
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {formError && <Notice tone="error">{formError}</Notice>}
        <TextField
          label="Your name"
          autoComplete="name"
          {...form.register("displayName")}
          error={form.formState.errors.displayName?.message}
        />
        <TextField
          label="Work email"
          type="email"
          autoComplete="email"
          {...form.register("email")}
          error={form.formState.errors.email?.message}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters. A short phrase is easier to remember than symbols."
          {...form.register("password")}
          error={form.formState.errors.password?.message}
        />
        <p className="text-xs text-muted">
          By creating an account you accept the <Link className="underline" to="/terms">Terms of service</Link> and the <Link className="underline" to="/privacy-policy">Privacy policy</Link>.
        </p>
        <Button type="submit" disabled={form.formState.isSubmitting}>
          Create account
        </Button>
      </form>
    </AuthFrame>
  );
}

export function VerifyEmailPage() {
  const token = useFragmentToken();
  const [state, setState] = useState<"working" | "done" | "failed">(token ? "working" : "failed");
  const started = useRef(false);
  useEffect(() => {
    if (!token || started.current) return;
    started.current = true; // single-use token: never submit twice (React strict mode runs effects twice)
    api.post("/auth/verify-email", { token }).then(
      () => setState("done"),
      () => setState("failed"),
    );
  }, [token]);
  return (
    <AuthFrame
      title={state === "done" ? "Email verified" : state === "failed" ? "This link can’t be used" : "Verifying…"}
      footer={
        <Link className="underline" to="/login">
          Go to sign in
        </Link>
      }
    >
      {state === "done" && <Notice tone="success">Your email address is verified. You can sign in now.</Notice>}
      {state === "failed" && (
        <Notice tone="error">The link is invalid, already used, or expired. Sign in to request a new one.</Notice>
      )}
    </AuthFrame>
  );
}

// ---------------------------------------------------------------------------------------------- password reset

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const form = useForm<z.input<typeof forgotPasswordSchema>>({ resolver: zodResolver(forgotPasswordSchema) });
  const [formError, setFormError] = useState<string | null>(null);
  const submit = form.handleSubmit(async (v) => {
    try {
      await api.post("/auth/forgot-password", v);
      setSent(true);
    } catch (err) {
      setFormError(applyServerErrors(err, form.setError, ["email"]));
    }
  });
  return (
    <AuthFrame
      title="Reset your password"
      footer={
        <Link className="underline" to="/login">
          Back to sign in
        </Link>
      }
    >
      {sent ? (
        <p>If an account exists for that address, we sent a reset link. It works once and expires in 30 minutes.</p>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          {formError && <Notice tone="error">{formError}</Notice>}
          <TextField
            label="Email"
            type="email"
            autoComplete="email"
            {...form.register("email")}
            error={form.formState.errors.email?.message}
          />
          <Button type="submit" disabled={form.formState.isSubmitting}>
            Send reset link
          </Button>
        </form>
      )}
    </AuthFrame>
  );
}

const resetForm = resetPasswordSchema.pick({ password: true });

export function ResetPasswordPage() {
  const token = useFragmentToken();
  const [state, setState] = useState<"form" | "done">("form");
  const [formError, setFormError] = useState<string | null>(
    token ? null : "This reset link is incomplete. Request a new one.",
  );
  const form = useForm<z.input<typeof resetForm>>({ resolver: zodResolver(resetForm) });
  const submit = form.handleSubmit(async (v) => {
    try {
      await api.post("/auth/reset-password", { token, password: v.password });
      setState("done");
    } catch (err) {
      setFormError(applyServerErrors(err, form.setError, ["password"]));
    }
  });
  return (
    <AuthFrame
      title={state === "done" ? "Password changed" : "Choose a new password"}
      footer={
        <Link className="underline" to="/login">
          Go to sign in
        </Link>
      }
    >
      {state === "done" ? (
        <Notice tone="success">
          Your password is changed and every session was signed out. Sign in with the new password.
        </Notice>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          {formError && <Notice tone="error">{formError}</Notice>}
          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            hint="At least 12 characters."
            {...form.register("password")}
            error={form.formState.errors.password?.message}
          />
          <Button type="submit" disabled={!token || form.formState.isSubmitting}>
            Change password
          </Button>
        </form>
      )}
    </AuthFrame>
  );
}

// ---------------------------------------------------------------------------------------------- invitations

export function AcceptInvitationPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  // Keep the fragment until the user is signed in: RequireAuth carries it through the login redirect.
  const token = tokenFromFragment(window.location.hash);
  const [error, setError] = useState<string | null>(token ? null : "This invitation link is incomplete.");
  const accept = async () => {
    try {
      const r = await api.post<{ organization: { id: string } }>("/invitations/accept", { token });
      window.history.replaceState(null, "", window.location.pathname);
      navigate(`/o/${r.organization.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The service could not be reached.");
    }
  };
  return (
    <AuthFrame title="Join an organization">
      {error && <Notice tone="error">{error}</Notice>}
      <p>
        You’re signed in as <strong>{user?.email}</strong>. Invitations only work for the address they were sent to.
      </p>
      <Button onClick={accept} disabled={!token}>
        Accept invitation
      </Button>
    </AuthFrame>
  );
}
