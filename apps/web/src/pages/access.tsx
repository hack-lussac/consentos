import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { Badge, Button, Notice, PageHeader, Section, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { Loading } from "../components/Loading";
import { IdentityPanels } from "./identity-panels";
import { SupportAccessPanel } from "./support-access-panel";

interface CustomDomain {
  id: string;
  hostname: string;
  verified: boolean;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  dns: { txt: { name: string; value: string }; cname: { name: string; value: string } };
}
interface AccessSettings {
  requireMfa: boolean;
  members: { email: string; mfaOn: boolean }[];
  emailDomains: string[];
  yourEmailDomain: string;
  /** Your own address is at a free provider (gmail.com…), which can't be locked to. */
  yourEmailDomainIsFree?: boolean;
  membersOutsideDomains: string[];
  customDomains: CustomDomain[];
  automaticHosting: boolean;
}
interface VerifyResult {
  verified: boolean;
  error: string | null;
  hosting: { attached: boolean; message: string | null } | null;
  access: AccessSettings;
}

const message = (e: unknown) =>
  e instanceof ApiError ? e.message : "The service could not be reached. Check your connection and try again.";

export function AccessPage() {
  const { orgId = "" } = useParams();
  const can = useCan(orgId);
  const editable = can("organization:update");
  const key = ["org-access", orgId];
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: key,
    queryFn: () => api.get<AccessSettings>(`/organizations/${orgId}/access`),
  });
  const store = (a: AccessSettings) => qc.setQueryData(key, a);

  return (
    <>
      <PageHeader title="Access and domains">
        Decide who can get into this organization, and give your team its own sign-in address.
      </PageHeader>
      {error && <Notice tone="error">{message(error)}</Notice>}
      {error ? null : isLoading || !data ? (
        <Loading />
      ) : (
        <div className="flex flex-col gap-8">
          <RequireMfa orgId={orgId} data={data} editable={editable} onSaved={store} />
          <EmailDomains orgId={orgId} data={data} editable={editable} onSaved={store} />
          <CustomDomains orgId={orgId} data={data} editable={editable} onSaved={store} />
          <IdentityPanels orgId={orgId} editable={editable} />
          {editable && <SupportAccessPanel orgId={orgId} />}
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------- require two-step sign-in

function RequireMfa({ orgId, data, editable, onSaved }: { orgId: string; data: AccessSettings; editable: boolean; onSaved: (a: AccessSettings) => void }) {
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (required: boolean) => api.request<AccessSettings>("PUT", `/organizations/${orgId}/access/require-mfa`, { required }),
    onSuccess: (a) => { onSaved(a); setErr(null); },
    onError: (e) => setErr(message(e)),
  });
  const members = data.members ?? [];
  const without = members.filter((m) => !m.mfaOn);
  return (
    <Section
      title="Require two-step sign-in"
      description="Everyone in this organization must use an authenticator app. Members who have not set it up are blocked until they do."
      actions={<Badge tone={data.requireMfa ? "notary" : "neutral"}>{data.requireMfa ? "On" : "Off"}</Badge>}
    >
      {err && <Notice tone="error">{err}</Notice>}
      {!data.requireMfa && without.length > 0 && (
        <Notice tone="warning">{without.length} of {members.length} members have not set up two-step sign-in. They will be blocked as soon as you turn this on.</Notice>
      )}
      {editable && (
        <div>
          <Button type="button" variant={data.requireMfa ? "secondary" : "primary"} disabled={save.isPending} onClick={() => save.mutate(!data.requireMfa)}>
            {save.isPending ? "Saving…" : data.requireMfa ? "Turn off" : "Require for everyone"}
          </Button>
        </div>
      )}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[20rem] text-left text-sm">
          <thead><tr className="text-muted"><th className="py-1 pr-3">Member</th><th className="py-1">Two-step sign-in</th></tr></thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.email} className="border-t border-rule">
                <td className="break-all py-2 pr-3">{m.email}</td>
                <td className="py-2"><Badge tone={m.mfaOn ? "notary" : "caution"}>{m.mfaOn ? "On" : "Not set up"}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

// ------------------------------------------------------------------------------------- email domain lock

function EmailDomains({ orgId, data, editable, onSaved }: { orgId: string; data: AccessSettings; editable: boolean; onSaved: (a: AccessSettings) => void }) {
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const locked = data.emailDomains.length > 0;
  const save = useMutation({
    mutationFn: (domains: string[]) =>
      api.request<AccessSettings>("PUT", `/organizations/${orgId}/access/email-domains`, { domains }),
    onSuccess: (a, domains) => {
      onSaved(a);
      setErr(null);
      setDraft("");
      setSaved(domains.length ? `Only ${domains.join(", ")} addresses can use this organization now.` : "The email domain lock is off.");
    },
    onError: (e) => { setSaved(null); setErr(message(e)); },
  });
  const add = (e: FormEvent) => {
    e.preventDefault();
    const d = draft.trim().toLowerCase().replace(/^@/, "");
    if (!d) return;
    save.mutate([...new Set([...data.emailDomains, d])]);
  };

  return (
    <Section
      title="Company email domain lock"
      description="Only people whose email address ends with your company domain can be invited, join or open this organization. Members with any other address lose access straight away."
      actions={<Badge tone={locked ? "notary" : "neutral"}>{locked ? "On" : "Off"}</Badge>}
    >
      {err && <Notice tone="error">{err}</Notice>}
      {saved && <Notice tone="success">{saved}</Notice>}

      {locked ? (
        <ul className="flex flex-wrap gap-2">
          {data.emailDomains.map((d) => (
            <li key={d} className="flex items-center gap-1 rounded-full border border-rule bg-paper py-1 pl-3 pr-1 text-sm">
              <span className="font-semibold">@{d}</span>
              {editable && (
                <button
                  type="button"
                  className="rounded-full px-2 text-muted hover:bg-danger/10 hover:text-danger"
                  aria-label={`Remove ${d}`}
                  disabled={save.isPending}
                  onClick={() => save.mutate(data.emailDomains.filter((x) => x !== d))}
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Anyone you invite can join, whatever their email address.</p>
      )}

      {data.membersOutsideDomains.length > 0 && (
        <Notice tone="warning">
          {data.membersOutsideDomains.length === 1 ? "1 member has" : `${data.membersOutsideDomains.length} members have`} an
          address outside these domains and can no longer open this organization: {data.membersOutsideDomains.join(", ")}.
          Invite them again with their work address, or remove them from Members.
        </Notice>
      )}

      {editable && (
        <form onSubmit={add} className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <TextField
              label={locked ? "Add another domain" : "Company domain"}
              placeholder={data.yourEmailDomainIsFree ? "yourcompany.in" : data.yourEmailDomain}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              hint={data.yourEmailDomainIsFree
                ? `The part after @ in your company's email addresses. You sign in with a ${data.yourEmailDomain} address, a free provider anyone can use, so first change your own sign-in to a work address (below), then lock.`
                : `The part after @. Your address is at ${data.yourEmailDomain}, so that domain must be on the list. Free providers like gmail.com are not allowed.`}
            />
          </div>
          <Button type="submit" disabled={save.isPending || !draft.trim()}>
            {locked ? "Add domain" : "Turn on the lock"}
          </Button>
          {locked && (
            <Button type="button" variant="secondary" disabled={save.isPending} onClick={() => save.mutate([])}>
              Turn off
            </Button>
          )}
        </form>
      )}
    </Section>
  );
}

// ------------------------------------------------------------------------------------- customer's own domain

function CustomDomains({ orgId, data, editable, onSaved }: { orgId: string; data: AccessSettings; editable: boolean; onSaved: (a: AccessSettings) => void }) {
  const [host, setHost] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: (hostname: string) => api.post<AccessSettings>(`/organizations/${orgId}/access/custom-domains`, { hostname }),
    onSuccess: (a) => { onSaved(a); setHost(""); setErr(null); },
    onError: (e) => setErr(message(e)),
  });

  return (
    <Section
      title="Your own sign-in address"
      description="Give your team an address like privacy.yourcompany.com. On that address only this organization exists: people from other organizations cannot sign in there, and no other organization is shown."
    >
      {err && <Notice tone="error">{err}</Notice>}
      {data.customDomains.length === 0 && <p className="text-sm text-muted">No domain added yet.</p>}
      <ul className="flex flex-col gap-4">
        {data.customDomains.map((d) => (
          <DomainCard key={d.id} orgId={orgId} d={d} editable={editable} automatic={data.automaticHosting} onSaved={onSaved} />
        ))}
      </ul>
      {editable && data.customDomains.length < 3 && (
        <form
          onSubmit={(e) => { e.preventDefault(); if (host.trim()) add.mutate(host.trim()); }}
          className="flex flex-wrap items-end gap-3"
        >
          <div className="min-w-0 flex-1 basis-60">
            <TextField
              label="Domain"
              placeholder="privacy.yourcompany.com"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              hint="Use a subdomain of a domain your company owns. You will add two DNS records next."
            />
          </div>
          <Button type="submit" disabled={add.isPending || !host.trim()}>
            Add domain
          </Button>
        </form>
      )}
    </Section>
  );
}

function DnsRow({ type, name, value }: { type: string; name: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <tr className="border-t border-rule align-top">
      <td className="py-2 pr-3 font-semibold">{type}</td>
      <td className="break-all py-2 pr-3">{name}</td>
      <td className="break-all py-2 pr-3">{value}</td>
      <td className="py-2 text-right">
        <Button
          type="button"
          variant="quiet"
          onClick={() => {
            void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
          }}
        >
          {copied ? "Copied" : "Copy value"}
        </Button>
      </td>
    </tr>
  );
}

function DomainCard({ orgId, d, editable, automatic, onSaved }: { orgId: string; d: CustomDomain; editable: boolean; automatic: boolean; onSaved: (a: AccessSettings) => void }) {
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const verify = useMutation({
    mutationFn: () => api.post<VerifyResult>(`/organizations/${orgId}/access/custom-domains/${d.id}/verify`),
    onSuccess: (r) => { setResult(r); onSaved(r.access); setErr(null); },
    onError: (e) => setErr(message(e)),
  });
  const remove = useMutation({
    mutationFn: () => api.del<AccessSettings>(`/organizations/${orgId}/access/custom-domains/${d.id}`),
    onSuccess: onSaved,
    onError: (e) => setErr(message(e)),
  });
  const problem = result?.error ?? (d.verified ? null : d.lastError);

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-rule p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-semibold">{d.hostname}</span>
          <Badge tone={d.verified ? "notary" : "caution"}>{d.verified ? "Verified" : "Waiting for DNS"}</Badge>
        </div>
        {editable && (
          <div className="flex gap-2">
            <Button type="button" variant="secondary" disabled={verify.isPending} onClick={() => verify.mutate()}>
              {verify.isPending ? "Checking…" : d.verified ? "Check again" : "Check DNS"}
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={remove.isPending}
              onClick={() => { if (window.confirm(`Remove ${d.hostname}? People will no longer be able to sign in there.`)) remove.mutate(); }}
            >
              Remove
            </Button>
          </div>
        )}
      </div>

      {err && <Notice tone="error">{err}</Notice>}
      {problem && <Notice tone="warning">{problem}</Notice>}
      {result?.verified && (
        <Notice tone="success">
          {d.hostname} is verified.{" "}
          {result.hosting?.attached
            ? "It is connected to the app; it can take a few minutes for the secure certificate to be issued."
            : result.hosting
              ? `Connecting it to the app failed: ${result.hosting.message ?? "unknown error"}. Your ANTIMORA administrator can add it by hand.`
              : "Ask your ANTIMORA administrator to add this domain to the web app so it opens."}
        </Notice>
      )}

      {d.verified ? (
        <p className="text-sm text-muted">
          Your team signs in at{" "}
          <a className="font-semibold text-notary underline" href={`https://${d.hostname}/login`} target="_blank" rel="noreferrer">
            https://{d.hostname}
          </a>
          . Only members of this organization can sign in there.
        </p>
      ) : (
        <div className="flex flex-col gap-2 text-sm">
          <p>Add these two records at the company that manages your domain's DNS, then choose Check DNS.</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-sm">
              <thead className="text-muted">
                <tr>
                  <th className="py-1 pr-3 font-medium">Type</th>
                  <th className="py-1 pr-3 font-medium">Name</th>
                  <th className="py-1 pr-3 font-medium">Value</th>
                  <th className="py-1" />
                </tr>
              </thead>
              <tbody>
                <DnsRow type="TXT" name={d.dns.txt.name} value={d.dns.txt.value} />
                <DnsRow type="CNAME" name={d.dns.cname.name} value={d.dns.cname.value} />
              </tbody>
            </table>
          </div>
          <p className="text-muted">
            The TXT record proves the domain is yours. The CNAME record points it at the app
            {automatic ? ", which is connected automatically once DNS checks out." : "."}
          </p>
        </div>
      )}
    </li>
  );
}
