import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { Badge, Button, Notice, PageHeader, Section, Table, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { fmtDateTime } from "../lib/format";

interface MfaStatus {
  enabled: boolean;
  recoveryCodesRemaining: number;
}
interface SessionRow {
  id: string;
  userAgentSummary: string | null;
  ipTruncated: string | null;
  lastSeenAt: string;
  createdAt: string;
  current: boolean;
}
interface LoginRow {
  result: string;
  ipTruncated: string | null;
  userAgentSummary: string | null;
  createdAt: string;
}

const when = (iso: string) => fmtDateTime(iso);
const msg = (e: unknown) => (e instanceof ApiError ? e.message : "The service could not be reached.");

export function SecurityPage() {
  return (
    <>
      <PageHeader title="Security">
        Protect your account with a second factor and review where you’re signed in.
      </PageHeader>
      <div className="flex flex-col gap-10">
        <PasswordSection />
        <MfaSection />
        <SessionsSection />
        <HistorySection />
      </div>
    </>
  );
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  return (
    <Notice tone="warning">
      <p className="font-semibold">Save these recovery codes now. They won’t be shown again.</p>
      <p className="mt-1">Each code signs you in once if you lose your authenticator.</p>
      <ul
        aria-label="Recovery codes"
        className="tabular mt-3 grid grid-cols-2 gap-x-6 gap-y-1 font-semibold sm:grid-cols-5"
      >
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
    </Notice>
  );
}

function PasswordSection() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const qc = useQueryClient();
  const change = useMutation({
    mutationFn: () => api.post("/auth/password", { currentPassword: current, newPassword: next }),
    onSuccess: async () => {
      setNotice({ tone: "success", text: "Password changed. Your other sessions were signed out." });
      setCurrent("");
      setNext("");
      await qc.invalidateQueries({ queryKey: ["sessions"] });
    },
    onError: (e) =>
      setNotice({ tone: "error", text: e instanceof ApiError ? (e.field("newPassword") ?? e.message) : msg(e) }),
  });
  return (
    <Section title="Password" description="Changing it signs you out everywhere else.">
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <form
        className="grid max-w-md gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          change.mutate();
        }}
      >
        <TextField
          label="Current password"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
        <TextField
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters."
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
        <div>
          <Button type="submit" disabled={!current || !next || change.isPending}>
            Change password
          </Button>
        </div>
      </form>
    </Section>
  );
}

function MfaSection() {
  const qc = useQueryClient();
  const { data: status } = useQuery({ queryKey: ["mfa"], queryFn: () => api.get<MfaStatus>("/auth/mfa") });
  const [setup, setSetup] = useState<{ otpauthUri: string; secret: string } | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (setup) void QRCode.toDataURL(setup.otpauthUri, { margin: 1, width: 192 }).then(setQr);
  }, [setup]);

  const begin = useMutation({
    mutationFn: () => api.post<{ otpauthUri: string; secret: string }>("/auth/mfa/setup", { password }),
    onSuccess: (r) => {
      setSetup(r);
      setPassword("");
      setError(null);
    },
    onError: (e) => setError(msg(e)),
  });
  const confirm = useMutation({
    mutationFn: () => api.post<{ recoveryCodes: string[] }>("/auth/mfa/setup/confirm", { code }),
    onSuccess: async (r) => {
      setCodes(r.recoveryCodes);
      setSetup(null);
      setCode("");
      setError(null);
      await qc.invalidateQueries({ queryKey: ["mfa"] });
    },
    onError: (e) => setError(msg(e)),
  });
  const disable = useMutation({
    mutationFn: () => api.post("/auth/mfa/disable", { password, code }),
    onSuccess: async () => {
      setPassword("");
      setCode("");
      setCodes(null);
      setError(null);
      await qc.invalidateQueries({ queryKey: ["mfa"] });
    },
    onError: (e) => setError(msg(e)),
  });

  return (
    <Section
      title="Two-step sign-in"
      description="After your password, you’ll also enter a code from an authenticator app such as Google Authenticator, 1Password or Microsoft Authenticator."
      actions={status && <Badge tone={status.enabled ? "notary" : "caution"}>{status.enabled ? "On" : "Off"}</Badge>}
    >
      {error && <Notice tone="error">{error}</Notice>}
      {codes && <RecoveryCodes codes={codes} />}
      {status?.enabled && !codes && (
        <>
          <p className="text-sm">{status.recoveryCodesRemaining} of 10 recovery codes left.</p>
          <form
            className="grid max-w-md gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              disable.mutate();
            }}
          >
            <p className="text-sm text-muted">To turn it off, confirm your password and a current code.</p>
            <TextField
              label="Password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <TextField
              label="Authentication code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <div>
              <Button variant="danger" type="submit" disabled={disable.isPending}>
                Turn off two-step sign-in
              </Button>
            </div>
          </form>
        </>
      )}
      {status && !status.enabled && !setup && !codes && (
        <form
          className="grid max-w-md gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            begin.mutate();
          }}
        >
          <TextField
            label="Confirm your password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <div>
            <Button type="submit" disabled={begin.isPending || !password}>
              Set up two-step sign-in
            </Button>
          </div>
        </form>
      )}
      {setup && (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          {qr && (
            <img
              src={qr}
              alt="QR code for your authenticator app"
              width={192}
              height={192}
              className="rounded border border-rule bg-white p-1"
            />
          )}
          <form
            className="grid max-w-sm gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              confirm.mutate();
            }}
          >
            <p className="text-sm">Scan the code with your authenticator app, or enter this key manually:</p>
            <code data-testid="mfa-secret" className="tabular break-all rounded bg-paper px-2 py-1 text-sm">
              {setup.secret}
            </code>
            <TextField
              label="Code from the app"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <div>
              <Button type="submit" disabled={confirm.isPending || code.length !== 6}>
                Turn on
              </Button>
            </div>
          </form>
        </div>
      )}
    </Section>
  );
}

function SessionsSection() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["sessions"],
    queryFn: () => api.get<{ data: SessionRow[] }>("/auth/sessions").then((r) => r.data),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.del(`/auth/sessions/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sessions"] }),
  });
  return (
    <Section
      title="Where you’re signed in"
      description="End any session you don’t recognise. It stops working immediately."
    >
      <Table caption="Active sessions" head={["Device", "Network", "Last active", ""]}>
        {data?.map((s) => (
          <tr key={s.id}>
            <td className="px-3 py-2">
              {s.userAgentSummary ?? "Unknown device"} {s.current && <Badge tone="notary">This device</Badge>}
            </td>
            <td className="tabular px-3 py-2 text-muted">{s.ipTruncated ?? "–"}</td>
            <td className="px-3 py-2 text-muted">{when(s.lastSeenAt)}</td>
            <td className="px-3 py-2 text-right">
              {!s.current && (
                <Button
                  variant="quiet"
                  aria-label={`End session on ${s.userAgentSummary ?? "unknown device"}, last active ${when(s.lastSeenAt)}`}
                  onClick={() => revoke.mutate(s.id)}
                >
                  End session
                </Button>
              )}
            </td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}

const RESULT: Record<string, string> = {
  success: "Signed in",
  bad_credentials: "Wrong password",
  locked: "Blocked: account locked",
  mfa_required: "Password accepted, code requested",
  mfa_failed: "Wrong authentication code",
  suspended: "Blocked: account unavailable",
};

function HistorySection() {
  const { data } = useQuery({
    queryKey: ["login-history"],
    queryFn: () => api.get<{ data: LoginRow[] }>("/auth/login-history").then((r) => r.data),
  });
  return (
    <Section title="Recent sign-in activity">
      <Table caption="Sign-in activity" head={["When", "What happened", "Network"]}>
        {data?.map((e, i) => (
          <tr key={i}>
            <td className="px-3 py-2 text-muted">{when(e.createdAt)}</td>
            <td className="px-3 py-2">{RESULT[e.result] ?? e.result}</td>
            <td className="tabular px-3 py-2 text-muted">{e.ipTruncated ?? "–"}</td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}
