import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Loading } from "../components/Loading";
import { Badge, Button, Notice, Section, SelectField, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { TextArea } from "./dpdp-readiness";

interface Identity {
  saml: { configured: boolean; enabled: boolean; idpEntityId: string | null; ssoUrl: string | null; certExpires: string | null; signInUrl: string; entityId: string; acsUrl: string; metadataUrl: string };
  scim: {
    baseUrl: string; managedPeople: number; roles: { key: string; name: string }[];
    tokens: { id: string; name: string; roleKey: string; lastUsedAt: string | null; revokedAt: string | null; createdAt: string }[];
  };
}
const message = (e: unknown) => (e instanceof ApiError ? e.message : "The service could not be reached. Check your connection and try again.");
const when = (s: string | null) => (s ? new Date(s).toLocaleString() : "never");

function Copy({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex flex-col gap-1 text-sm">
      <span className="font-semibold">{label}</span>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-md border border-rule bg-paper px-2 py-1.5 text-xs">{value}</code>
        <Button variant="secondary" onClick={() => { void navigator.clipboard?.writeText(value).then(() => setDone(true)).catch(() => undefined); }}>{done ? "Copied" : "Copy"}</Button>
      </div>
    </div>
  );
}

/** Company sign-in (SAML) and user sync (SCIM): both are off until an administrator fills these in. */
export function IdentityPanels({ orgId, editable }: { orgId: string; editable: boolean }) {
  const key = ["org-identity", orgId];
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: key, queryFn: () => api.get<Identity>(`/organizations/${orgId}/identity`), enabled: editable });
  if (!editable) return null;
  if (error) return <Notice tone="error">{message(error)}</Notice>;
  if (isLoading || !data) return <Loading />;
  const store = (v: Identity) => qc.setQueryData(key, v);
  return (
    <>
      <CompanySignIn orgId={orgId} data={data} onSaved={store} />
      <UserSync orgId={orgId} data={data} onSaved={store} />
    </>
  );
}

function CompanySignIn({ orgId, data, onSaved }: { orgId: string; data: Identity; onSaved: (v: Identity) => void }) {
  const s = data.saml;
  const [entity, setEntity] = useState(s.idpEntityId ?? "");
  const [url, setUrl] = useState(s.ssoUrl ?? "");
  const [cert, setCert] = useState("");
  const [on, setOn] = useState(s.enabled);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.request<Identity>("PUT", `/organizations/${orgId}/identity/saml`, { idpEntityId: entity.trim(), ssoUrl: url.trim(), ...(cert.trim() ? { idpCert: cert } : {}), enabled: on }),
    onSuccess: (v) => { onSaved(v); setCert(""); setErr(null); setOk(v.saml.enabled ? "Company sign-in is on." : "Saved. Company sign-in is off."); },
    onError: (e) => { setOk(null); setErr(message(e)); },
  });
  const remove = useMutation({
    mutationFn: () => api.request<Identity>("DELETE", `/organizations/${orgId}/identity/saml`),
    onSuccess: (v) => { onSaved(v); setEntity(""); setUrl(""); setCert(""); setOn(false); setErr(null); setOk("Company sign-in was removed."); },
    onError: (e) => { setOk(null); setErr(message(e)); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate(); };
  return (
    <Section
      title="Company sign-in (SAML)"
      description="Let your team sign in with your own identity provider (Okta, Microsoft Entra ID, Google Workspace and others). It works for people who belong only to this organization. Everyone else keeps using their password."
      actions={<Badge tone={s.enabled ? "notary" : "neutral"}>{s.enabled ? "On" : "Off"}</Badge>}
    >
      {err && <Notice tone="error">{err}</Notice>}
      {ok && <Notice tone="success">{ok}</Notice>}
      <div className="grid gap-3 md:grid-cols-2">
        <Copy label="Entity ID (audience)" value={s.entityId} />
        <Copy label="Reply URL (ACS)" value={s.acsUrl} />
        <Copy label="Sign-in link for your team" value={s.signInUrl} />
        <Copy label="Metadata file address" value={s.metadataUrl} />
      </div>
      <p className="text-sm text-muted">Give the first two to your identity provider. Send the sign-in link to your team. Set the name ID to the person&apos;s email address.</p>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <TextField label="Identity provider entity ID (issuer)" value={entity} onChange={(e) => setEntity(e.target.value)} required />
        <TextField label="Identity provider sign-in URL" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" required />
        <TextArea label="Signing certificate" rows={5} value={cert} onChange={setCert}
          hint={s.configured ? `A certificate is saved${s.certExpires ? ` (expires ${new Date(s.certExpires).toLocaleDateString()})` : ""}. Paste a new one only to replace it.` : "Paste the X.509 certificate from your identity provider."} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> Turn company sign-in on</label>
        <div className="flex gap-2">
          <Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</Button>
          {s.configured && <Button type="button" variant="secondary" disabled={remove.isPending} onClick={() => { if (window.confirm("Remove company sign-in? People will use their passwords again.")) remove.mutate(); }}>Remove</Button>}
        </div>
      </form>
    </Section>
  );
}

function UserSync({ orgId, data, onSaved }: { orgId: string; data: Identity; onSaved: (v: Identity) => void }) {
  const [name, setName] = useState("");
  const [role, setRole] = useState(data.scim.roles.find((r) => r.key === "viewer")?.key ?? data.scim.roles[0]?.key ?? "");
  const [shown, setShown] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: () => api.request<{ id: string; token: string }>("POST", `/organizations/${orgId}/identity/scim-tokens`, { name: name.trim(), roleKey: role }),
    onSuccess: async (r) => { setShown(r.token); setName(""); setErr(null); onSaved(await api.get<Identity>(`/organizations/${orgId}/identity`)); },
    onError: (e) => setErr(message(e)),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.request<Identity>("DELETE", `/organizations/${orgId}/identity/scim-tokens/${id}`),
    onSuccess: (v) => { onSaved(v); void qc.invalidateQueries({ queryKey: ["org-identity", orgId] }); setErr(null); },
    onError: (e) => setErr(message(e)),
  });
  const active = data.scim.tokens.filter((t) => !t.revokedAt);
  return (
    <Section
      title="User sync (SCIM)"
      description="Let your identity provider add people to this organization and switch them off when they leave. It manages only the people it created. Existing members, and administrators, are never changed."
      actions={<Badge tone={active.length ? "notary" : "neutral"}>{active.length ? `${data.scim.managedPeople} synced` : "Off"}</Badge>}
    >
      {err && <Notice tone="error">{err}</Notice>}
      {shown && (
        <Notice tone="warning">
          <div className="flex flex-col gap-2">
            <span>Copy this token now. It is shown only once.</span>
            <code className="break-all rounded-md border border-rule bg-paper px-2 py-1.5 text-xs">{shown}</code>
            <div><Button variant="secondary" onClick={() => setShown(null)}>I have copied it</Button></div>
          </div>
        </Notice>
      )}
      <Copy label="SCIM base URL" value={data.scim.baseUrl} />
      <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="grid items-end gap-3 md:grid-cols-[1fr_1fr_auto]">
        <TextField label="Token name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Okta" required minLength={2} />
        <SelectField label="Role for new people" value={role} onChange={(e) => setRole(e.target.value)}>
          {data.scim.roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
        </SelectField>
        <Button type="submit" disabled={create.isPending || !role}>{create.isPending ? "Creating…" : "Create token"}</Button>
      </form>
      {data.scim.tokens.length > 0 && (
        <ul className="flex flex-col divide-y divide-rule text-sm">
          {data.scim.tokens.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-2">
              <div>
                <div className="font-semibold">{t.name} <span className="font-normal text-muted">(new people become {data.scim.roles.find((r) => r.key === t.roleKey)?.name ?? t.roleKey})</span></div>
                <div className="text-muted">{t.revokedAt ? `Revoked ${when(t.revokedAt)}` : `Last used ${when(t.lastUsedAt)}`}</div>
              </div>
              {!t.revokedAt && <Button variant="secondary" disabled={revoke.isPending} onClick={() => { if (window.confirm(`Revoke ${t.name}? Your identity provider will stop syncing.`)) revoke.mutate(t.id); }}>Revoke</Button>}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
