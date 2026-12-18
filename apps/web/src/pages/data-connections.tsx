import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { Badge, Button, Notice, PageHeader, Section, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { Loading } from "../components/Loading";

export type Provider = "shopify" | "hubspot" | "salesforce" | "mailchimp";
export interface Connection {
  id: string; provider: Provider; providerName: string; name: string; address: string;
  status: "untested" | "ok" | "error"; lastCheckedAt: string | null; lastError: string | null; createdAt: string;
}
const msg = (e: unknown) => (e instanceof ApiError ? e.message : "The service could not be reached. Try again.");

const SETUP: Record<Provider, { title: string; steps: string[] }> = {
  shopify: {
    title: "Shopify",
    steps: [
      "In the Shopify Dev Dashboard, create an app in the same organization as the store and install it on the store.",
      "Give it the scopes read_customers and write_customer_data_erasure.",
      "Copy its Client ID and Client secret. A store with an older custom app can paste that app's Admin API access token instead.",
    ],
  },
  hubspot: {
    title: "HubSpot",
    steps: [
      "In HubSpot, create a private app with the scopes crm.objects.contacts.read and crm.objects.contacts.write.",
      "Copy its access token (it starts with pat-).",
    ],
  },
  mailchimp: {
    title: "Mailchimp",
    steps: [
      "In Mailchimp, open Profile > Extras > API keys and choose Create A Key.",
      "Copy the key. It ends with a dash and a code, like -us21.",
    ],
  },
  salesforce: {
    title: "Salesforce",
    steps: [
      "In Setup, create a connected app (or external client app) with OAuth on and the scope “Manage user data via APIs (api)”.",
      "Tick “Enable Client Credentials Flow”, then under Manage › Edit Policies pick a Run As user who can read and delete Contacts and Leads.",
      "Copy the Consumer Key and Consumer Secret. The address is your My Domain, like https://acme.my.salesforce.com.",
    ],
  },
};

export function useConnections(orgId: string, enabled = true) {
  return useQuery({
    queryKey: ["data-connections", orgId],
    queryFn: () => api.get<{ data: Connection[] }>(`/organizations/${orgId}/data-connections`).then((r) => r.data),
    enabled: Boolean(orgId) && enabled,
  });
}

export function DataConnectionsPage() {
  const { orgId = "" } = useParams();
  const can = useCan(orgId);
  const manage = can("webhook:manage");
  const list = useConnections(orgId);
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["data-connections", orgId] });
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const test = useMutation({
    mutationFn: (id: string) => api.post<{ ok: boolean; message: string }>(`/organizations/${orgId}/data-connections/${id}/test`),
    onSuccess: (r) => { setFlash({ tone: r.ok ? "success" : "error", text: r.message }); void refresh(); },
    onError: (e) => setFlash({ tone: "error", text: msg(e) }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/organizations/${orgId}/data-connections/${id}`),
    onSuccess: () => { setFlash({ tone: "success", text: "Disconnected. ANTIMORA no longer holds its credentials." }); void refresh(); },
    onError: (e) => setFlash({ tone: "error", text: msg(e) }),
  });

  return (
    <>
      <PageHeader title="Customer systems">
        Connect the systems where your organization keeps people's data. When someone asks to see or delete their data,
        ANTIMORA looks them up by email address in each system, and for an approved deletion request removes them there too.
      </PageHeader>
      <div className="flex flex-col gap-8">
        {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
        <Section title="Connected systems" description="Credentials are encrypted and never shown again after you save them.">
          {list.isLoading && <Loading />}
          {list.isError && <Notice tone="error">{msg(list.error)}</Notice>}
          {list.data && !list.data.length && <p className="text-sm text-muted">Nothing connected yet.</p>}
          {list.data && list.data.length > 0 && (
            <ul className="divide-y divide-rule rounded-lg border border-rule">
              {list.data.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <p className="font-semibold">{c.providerName}: {c.name}</p>
                    <p className="truncate text-sm text-muted">{c.address}</p>
                    {c.status === "error" && c.lastError && <p className="mt-1 text-sm text-danger">{c.lastError}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={c.status === "ok" ? "notary" : c.status === "error" ? "danger" : "neutral"}>
                      {c.status === "ok" ? "Working" : c.status === "error" ? "Not working" : "Not tested"}
                    </Badge>
                    {manage && <>
                      <Button variant="secondary" disabled={test.isPending} onClick={() => test.mutate(c.id)}>Test</Button>
                      <Button variant="danger" disabled={remove.isPending}
                        onClick={() => { if (window.confirm(`Disconnect ${c.providerName}: ${c.name}?`)) remove.mutate(c.id); }}>Disconnect</Button>
                    </>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>
        {manage && <AddConnection orgId={orgId} onDone={(text, ok) => { setFlash({ tone: ok ? "success" : "error", text }); void refresh(); }} />}
        {!manage && <Notice tone="info">An administrator or developer connects systems here.</Notice>}
      </div>
    </>
  );
}

function AddConnection({ orgId, onDone }: { orgId: string; onDone: (text: string, ok: boolean) => void }) {
  const [provider, setProvider] = useState<Provider>("shopify");
  const [f, setF] = useState({ name: "", shop: "", instanceUrl: "", accessToken: "", clientId: "", clientSecret: "", apiKey: "" });
  const [shopifyMode, setShopifyMode] = useState<"app" | "token">("app");
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, string> = { provider, name: f.name };
      if (provider === "shopify") { body.shop = f.shop; if (shopifyMode === "token") body.accessToken = f.accessToken; else { body.clientId = f.clientId; body.clientSecret = f.clientSecret; } }
      if (provider === "hubspot") body.accessToken = f.accessToken;
      if (provider === "mailchimp") body.apiKey = f.apiKey;
      if (provider === "salesforce") { body.instanceUrl = f.instanceUrl; body.clientId = f.clientId; body.clientSecret = f.clientSecret; }
      return api.post<{ ok: boolean; message: string }>(`/organizations/${orgId}/data-connections`, body);
    },
    onSuccess: (r) => {
      setErr(null);
      setF({ name: "", shop: "", instanceUrl: "", accessToken: "", clientId: "", clientSecret: "", apiKey: "" });
      onDone(r.ok ? `${r.message} It is saved.` : `Saved, but the test failed: ${r.message}`, r.ok);
    },
    onError: (e) => setErr(msg(e)),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate(); };
  const s = SETUP[provider];

  return (
    <Section title="Connect a system" description="Pick the system, follow the three steps there, then paste what it gives you.">
      <div role="group" aria-label="System" className="inline-flex w-fit rounded-lg border border-rule bg-paper p-0.5">
        {(["shopify", "hubspot", "salesforce", "mailchimp"] as const).map((p) => (
          <button key={p} type="button" aria-pressed={provider === p} onClick={() => { setProvider(p); setErr(null); }}
            className={`rounded-md px-3 py-1.5 text-sm font-semibold ${provider === p ? "bg-notary text-white" : "text-muted hover:text-ink"}`}>
            {SETUP[p].title}
          </button>
        ))}
      </div>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">{s.steps.map((t) => <li key={t}>{t}</li>)}</ol>
      {err && <Notice tone="error">{err}</Notice>}
      <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
        <TextField label="Name" placeholder={`${s.title} (main)`} value={f.name} onChange={set("name")} hint="So your team can tell connections apart." />
        {provider === "shopify" && <TextField label="Store address" placeholder="acme.myshopify.com" value={f.shop} onChange={set("shop")} required />}
        {provider === "salesforce" && <TextField label="Salesforce address" placeholder="https://acme.my.salesforce.com" value={f.instanceUrl} onChange={set("instanceUrl")} required />}
        {provider === "shopify" && (
          <div className="md:col-span-2 flex flex-wrap gap-4 text-sm">
            <label className="inline-flex items-center gap-2"><input type="radio" checked={shopifyMode === "app"} onChange={() => setShopifyMode("app")} /> Dev Dashboard app (client ID and secret)</label>
            <label className="inline-flex items-center gap-2"><input type="radio" checked={shopifyMode === "token"} onChange={() => setShopifyMode("token")} /> Older custom app (access token)</label>
          </div>
        )}
        {provider === "mailchimp" && <TextField label="API key" type="password" autoComplete="off" value={f.apiKey} onChange={set("apiKey")} required />}
        {(provider === "hubspot" || (provider === "shopify" && shopifyMode === "token")) && (
          <TextField label="Access token" type="password" autoComplete="off" value={f.accessToken} onChange={set("accessToken")} required />
        )}
        {(provider === "salesforce" || (provider === "shopify" && shopifyMode === "app")) && <>
          <TextField label={provider === "salesforce" ? "Consumer key" : "Client ID"} autoComplete="off" value={f.clientId} onChange={set("clientId")} required />
          <TextField label={provider === "salesforce" ? "Consumer secret" : "Client secret"} type="password" autoComplete="off" value={f.clientSecret} onChange={set("clientSecret")} required />
        </>}
        <div className="md:col-span-2">
          <Button type="submit" disabled={save.isPending}>{save.isPending ? "Connecting…" : `Connect ${s.title}`}</Button>
        </div>
      </form>
    </Section>
  );
}
