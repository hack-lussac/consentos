import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Loading } from "../components/Loading";
import { Badge, Button, Empty, Notice, PageHeader, Section, SelectField, Table, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { TextArea } from "./dpdp-readiness";

interface Me { role: string; canSuspend: boolean }
interface Org { id: string; name: string; slug: string; status: string; dataRegion: string; createdAt: string; plan: string | null; planStatus: string | null; members: number; websites: number }
interface Grant { id: string; organizationId: string; organizationName: string; reason: string; level: string; status: string; requestedAt: string; expiresAt: string | null }

const message = (e: unknown) => (e instanceof ApiError ? e.message : "The service could not be reached. Check your connection and try again.");
const when = (s: string | null) => (s ? new Date(s).toLocaleString() : "-");

/** Whether this person is platform staff with two-step sign-in on. Used to show the Platform link. */
export function usePlatformAccess() {
  return useQuery({ queryKey: ["platform", "me"], queryFn: () => api.get<Me>("/platform/me"), retry: false, staleTime: 5 * 60_000 });
}

function Companies({ me }: { me: Me }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState<{ org: Org; kind: "suspend" | "restore" | "access" } | null>(null);
  const [reason, setReason] = useState("");
  const [level, setLevel] = useState("read");
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const list = useQuery({ queryKey: ["platform", "orgs", term], queryFn: () => api.get<{ total: number; items: Org[] }>(`/platform/organizations?limit=50${term ? `&search=${encodeURIComponent(term)}` : ""}`) });
  const act = useMutation({
    mutationFn: () => {
      const o = open!.org;
      if (open!.kind === "access") return api.request("POST", `/platform/organizations/${o.id}/support-access`, { reason, level });
      return api.request("POST", `/platform/organizations/${o.id}/${open!.kind}`, { reason });
    },
    onSuccess: () => {
      setOk(open!.kind === "access" ? `Request sent to ${open!.org.name}. Their administrator must approve it before you can open the workspace.` : `${open!.org.name} is now ${open!.kind === "suspend" ? "suspended" : "active"}.`);
      setErr(null); setOpen(null); setReason("");
      void qc.invalidateQueries({ queryKey: ["platform"] });
    },
    onError: (e) => { setOk(null); setErr(message(e)); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); act.mutate(); };
  const find = (e: FormEvent) => { e.preventDefault(); setTerm(search.trim()); };
  const title = open ? (open.kind === "suspend" ? `Suspend ${open.org.name}` : open.kind === "restore" ? `Restore ${open.org.name}` : `Ask ${open.org.name} for support access`) : "";
  return (
    <Section title="Companies" description="Company-level facts only: plan, status and counts. Consent records and personal data are never shown here.">
      {err && <Notice tone="error">{err}</Notice>}
      {ok && <Notice tone="success">{ok}</Notice>}
      <form onSubmit={find} className="flex items-end gap-2">
        <div className="flex-1"><TextField label="Search by name or address" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Button type="submit" variant="secondary">Search</Button>
      </form>
      {open && (
        <form onSubmit={submit} className="flex flex-col gap-3 rounded-xl border border-rule bg-paper/60 p-4">
          <h3 className="text-sm font-semibold">{title}</h3>
          {open.kind === "access" && (
            <SelectField label="Access level" value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="read">View only</option>
              <option value="manage">View and change settings</option>
            </SelectField>
          )}
          <TextArea label={open.kind === "access" ? "Why do you need access? The company will read this." : "Reason (kept in the company's audit log)"} value={reason} onChange={setReason} rows={3} />
          <p className="text-xs text-muted">At least 10 characters. {open.kind === "access" ? "Access starts only after their administrator approves it, lasts a limited time and can be ended by either side." : "This is written to the company's audit log."}</p>
          <div className="flex gap-2">
            <Button type="submit" disabled={act.isPending || reason.trim().length < 10}>{open.kind === "access" ? "Send request" : open.kind === "suspend" ? "Suspend company" : "Restore company"}</Button>
            <Button type="button" variant="secondary" onClick={() => { setOpen(null); setReason(""); }}>Cancel</Button>
          </div>
        </form>
      )}
      {list.isLoading ? <Loading /> : list.isError ? <Notice tone="error">{message(list.error)}</Notice> : !list.data?.items.length ? <Empty title="No companies found" /> : (
        <>
          <Table caption="Companies" head={["Company", "Plan", "Status", "People", "Websites", "Created", ""]}>
            {list.data.items.map((o) => (
              <tr key={o.id}>
                <td><span className="font-medium">{o.name}</span><br /><span className="text-xs text-muted">{o.slug} · {o.dataRegion}</span></td>
                <td>{o.plan ?? "-"}{o.planStatus ? <span className="text-xs text-muted"> ({o.planStatus})</span> : null}</td>
                <td><Badge tone={o.status === "active" ? "good" : "danger"}>{o.status === "active" ? "Active" : "Suspended"}</Badge></td>
                <td>{o.members}</td>
                <td>{o.websites}</td>
                <td className="whitespace-nowrap">{new Date(o.createdAt).toLocaleDateString()}</td>
                <td>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button variant="secondary" onClick={() => { setOpen({ org: o, kind: "access" }); setReason(""); setErr(null); setOk(null); }}>Ask for access</Button>
                    {me.canSuspend && (o.status === "active"
                      ? <Button variant="secondary" onClick={() => { setOpen({ org: o, kind: "suspend" }); setReason(""); setErr(null); setOk(null); }}>Suspend</Button>
                      : <Button variant="secondary" onClick={() => { setOpen({ org: o, kind: "restore" }); setReason(""); setErr(null); setOk(null); }}>Restore</Button>)}
                  </div>
                </td>
              </tr>
            ))}
          </Table>
          <p className="text-xs text-muted">Showing {list.data.items.length} of {list.data.total}.</p>
        </>
      )}
    </Section>
  );
}

function MyAccess() {
  const qc = useQueryClient();
  const [err, setErr] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["platform", "grants"], queryFn: () => api.get<{ items: Grant[] }>("/platform/support-access"), refetchInterval: 30_000 });
  const end = useMutation({
    mutationFn: (g: Grant) => api.request("DELETE", `/platform/organizations/${g.organizationId}/support-access/${g.id}`),
    onSuccess: () => { setErr(null); void qc.invalidateQueries({ queryKey: ["platform", "grants"] }); },
    onError: (e) => setErr(message(e)),
  });
  const tone = (s: string) => (s === "approved" ? "good" : s === "requested" ? "caution" : "neutral");
  const label: Record<string, string> = { requested: "Waiting for approval", approved: "Approved", denied: "Declined", revoked: "Revoked by the company", ended: "Ended", expired: "Expired" };
  return (
    <Section title="My support access" description="Requests you made and the access you have been given. Approved access ends by itself at the time shown.">
      {err && <Notice tone="error">{err}</Notice>}
      {q.isLoading ? <Loading /> : q.isError ? <Notice tone="error">{message(q.error)}</Notice> : !q.data?.items.length ? <Empty title="No requests yet">Ask a company for access from the list above.</Empty> : (
        <Table caption="My support access" head={["Company", "Level", "Status", "Ends", "Reason", ""]}>
          {q.data.items.map((g) => (
            <tr key={g.id}>
              <td className="font-medium">{g.organizationName}</td>
              <td>{g.level === "manage" ? "View and change" : "View only"}</td>
              <td><Badge tone={tone(g.status)}>{label[g.status] ?? g.status}</Badge></td>
              <td className="whitespace-nowrap">{g.status === "approved" ? when(g.expiresAt) : "-"}</td>
              <td className="max-w-xs text-xs text-muted">{g.reason}</td>
              <td>
                <div className="flex justify-end gap-2">
                  {g.status === "approved" && <Link className="text-sm font-semibold text-brand underline" to={`/o/${g.organizationId}`}>Open workspace</Link>}
                  {(g.status === "approved" || g.status === "requested") && <Button variant="secondary" disabled={end.isPending} onClick={() => end.mutate(g)}>{g.status === "approved" ? "End access" : "Withdraw"}</Button>}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      )}
    </Section>
  );
}

export function PlatformPage() {
  const me = usePlatformAccess();
  if (me.isLoading) return <Loading />;
  if (me.isError || !me.data) {
    return (
      <>
        <PageHeader title="Platform" />
        <Notice tone="warning">This page is for platform staff. You need a platform role and two-step sign-in turned on in Security settings.</Notice>
      </>
    );
  }
  return (
    <>
      <PageHeader title="Platform" />
      <div className="flex flex-col gap-8">
        <Notice tone="info">You are signed in as {me.data.role === "super_admin" ? "a super admin" : "platform support"}. Every action here is written to the audit log of the company it affects.</Notice>
        <Companies me={me.data} />
        <MyAccess />
      </div>
    </>
  );
}
