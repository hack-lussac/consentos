import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, Section, SelectField, Table, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { fmtDate, fmtDateTime } from "../lib/format";
import { readUpload } from "../lib/read-upload";
import { Loading } from "../components/Loading";

type Sensitivity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
type SourceType = "POSTGRES" | "MYSQL" | "STORAGE" | "FILE" | "SCHEMA" | "WEBSITE" | "CONNECTION";
type Schedule = "MANUAL" | "DAILY" | "WEEKLY" | "MONTHLY";
type Source = {
  id: string; type: SourceType; name: string; where: string; schedule: Schedule; nextScanAt: string | null; status: "NEW" | "SCANNING" | "OK" | "ERROR";
  lastScanAt: string | null; lastError: string | null; stats: { tables?: number; columns?: number; rows?: number; found?: number; new?: number; resolved?: number; problems?: string[] };
  openFindings: number; seriousFindings: number; newFindings: number; ownerName: string | null; config: Record<string, unknown>;
};
type Finding = {
  id: string; sourceId: string; sourceName: string; location: string; column: string; dataType: string | null; kind: string; label: string; category: string; categoryLabel: string;
  sensitivity: Sensitivity; confidence: number; basis: "NAME" | "VALUES" | "BOTH" | "KEYWORD"; sampled: number; rowEstimate: number | null; samples: string[]; notes: string[];
  status: "NEW" | "CONFIRMED" | "DISMISSED" | "RESOLVED"; reviewNote: string | null; reviewerName: string | null; reviewedAt: string | null; firstSeenAt: string; lastSeenAt: string;
  fixStatus: "NONE" | "OPEN" | "DONE"; fixOwner: string | null; fixOwnerName: string | null; fixDueAt: string | null; fixAction: string | null; fixDoneAt: string | null;
};
type Overview = {
  staleSources: number;
  tasks: { open: number; overdue: number; done: number };
  sources: { total: number; scanned: number; failing: number }; lastScanAt: string | null;
  findings: { open: number; new: number; bySensitivity: Partial<Record<Sensitivity, number>>; byCategory: { category: string; label: string; n: number }[] };
  risks: { id: string; sourceName: string; location: string; column: string; label: string; sensitivity: Sensitivity; note: string; status: string }[];
  gaps: { kind: string; label: string; sensitivity: Sensitivity; fields: number }[]; childrenData: boolean;
};
type Inventory = {
  data: { kind: string; label: string; category: string; categoryLabel: string; sensitivity: Sensitivity; fields: number; confirmed: number; people: number | null; sources: { id: string; name: string; fields: number }[] }[];
  sources: { id: string; name: string; type: SourceType; openFindings: number; seriousFindings: number; lastScanAt: string | null }[];
};
type Scan = { id: string; sourceId: string; sourceName: string; status: "RUNNING" | "DONE" | "FAILED"; trigger: "USER" | "SCHEDULE"; startedAt: string; finishedAt: string | null; stats: Source["stats"]; error: string | null; actorName: string | null };

const TYPE_LABEL: Record<SourceType, string> = { POSTGRES: "PostgreSQL database", MYSQL: "MySQL or MariaDB database", STORAGE: "Cloud storage bucket (S3)", FILE: "File (CSV, JSON, Excel, Word)", SCHEMA: "Pasted column list", WEBSITE: "Website forms", CONNECTION: "Connected system" };
const TYPE_HELP: Record<SourceType, string> = {
  POSTGRES: "ANTIMORA connects read-only, looks at column names and the first rows, and keeps only counts and masked examples.",
  MYSQL: "Same as PostgreSQL: connects read-only to one database, looks at column names and the first rows, and keeps only counts and masked examples.",
  STORAGE: "Lists the files in a bucket (AWS S3, Cloudflare R2, Backblaze B2, MinIO) and reads the start of CSV and JSON files. PDFs and images are judged by file name only. Nothing is downloaded in full or kept; only counts and masked examples are stored.",
  FILE: "Export a table or a customer list and choose the file. It is read in the browser; the file itself is never stored.",
  SCHEMA: "For SQL Server, Oracle and others: paste the table definitions. Only names are read, no data.",
  WEBSITE: "Finds forms that collect names, phone numbers, ID numbers and more, and whether they ask for consent.",
  CONNECTION: "Lists the standard personal data fields Shopify, HubSpot or Salesforce hold about people.",
};
const SENS_LABEL: Record<Sensitivity, string> = { CRITICAL: "Critical", HIGH: "High", MEDIUM: "Medium", LOW: "Low" };
const sensTone = (s: Sensitivity) => (s === "CRITICAL" || s === "HIGH" ? "danger" : s === "MEDIUM" ? "caution" : "neutral") as "danger" | "caution" | "neutral";
const BASIS_LABEL: Record<Finding["basis"], string> = { BOTH: "name and values", VALUES: "values", NAME: "column name", KEYWORD: "your own word" };
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");
const when = (iso: string | null) => (iso ? fmtDateTime(iso) : "never");
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const num = (n: number) => n.toLocaleString("en-IN");
const MAX_UPLOAD = 60_000;
const BOM = new RegExp(`^${String.fromCharCode(0xfeff)}`);

/** The browser sends only the first rows of a file, so even a large export stays small. */
export function prepareFile(text: string): { content: string; cut: boolean } {
  const t = text.replace(BOM, "");
  if (t.length <= MAX_UPLOAD) return { content: t, cut: false };
  const s = t.trimStart();
  if (s.startsWith("[") || s.startsWith("{")) {
    try {
      const j = JSON.parse(s) as unknown;
      let list: unknown[] | null = Array.isArray(j) ? j : null;
      if (!list && j && typeof j === "object") list = (Object.values(j as Record<string, unknown>).find((v) => Array.isArray(v)) as unknown[] | undefined) ?? null;
      if (list) {
        let n = Math.min(list.length, 400);
        let out = JSON.stringify(list.slice(0, n));
        while (out.length > MAX_UPLOAD && n > 1) { n = Math.floor(n / 2); out = JSON.stringify(list.slice(0, n)); }
        return { content: out, cut: true };
      }
    } catch { /* fall through to line-based cutting (JSON lines) */ }
  }
  const head = t.slice(0, MAX_UPLOAD);
  return { content: head.slice(0, Math.max(head.lastIndexOf("\n"), 1)), cut: true };
}

export function DataDiscoveryPage() {
  const { orgId = "" } = useParams();
  const can = useCan(orgId);
  const manage = can("compliance:manage");
  const TABS = ["overview", "sources", "findings", "tasks", "map", "person", "words"] as const;
  type Tab = (typeof TABS)[number];
  const [tab, setTab] = useState<Tab>(() => (TABS as readonly string[]).includes(window.location.hash.slice(1)) ? (window.location.hash.slice(1) as Tab) : "overview");
  useEffect(() => { window.history.replaceState(null, "", tab === "overview" ? window.location.pathname : `#${tab}`); }, [tab]);
  const TAB_LABEL: Record<Tab, string> = { overview: "Overview", sources: "Sources", findings: "What was found", tasks: "Fix tasks", map: "Data map", person: "Find a person", words: "Settings" };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Data discovery">
        Find where personal data lives before you have to explain it. Connect a database, upload an export, paste a column list or check a website's forms.
        ANTIMORA spots names, phone numbers, Aadhaar, PAN, card numbers, health details and more, and shows what needs attention.
        Only column names, counts and masked examples are kept, never the data.
      </PageHeader>
      <p className="-mt-3 text-sm"><Link to={`/o/${orgId}/data-map-report`} className="underline">Open the printable data map</Link></p>
      <div role="tablist" aria-label="Data discovery" className="flex flex-wrap gap-1 border-b border-rule">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === t ? "border-notary text-ink" : "border-transparent text-muted hover:text-ink"}`}>
            {TAB_LABEL[t]}
          </button>
        ))}
      </div>
      {tab === "overview" && <OverviewTab orgId={orgId} go={setTab} manage={manage} />}
      {tab === "sources" && <SourcesTab orgId={orgId} manage={manage} />}
      {tab === "findings" && <FindingsTab orgId={orgId} manage={manage} />}
      {tab === "tasks" && <TasksTab orgId={orgId} manage={manage} />}
      {tab === "map" && <MapTab orgId={orgId} manage={manage} />}
      {tab === "person" && <PersonTab orgId={orgId} allowed={can("privacy_ops:manage")} />}
      {tab === "words" && <WordsTab orgId={orgId} manage={manage} />}
    </div>
  );
}

const Stat = ({ label, value, tone }: { label: string; value: ReactNode; tone?: "danger" }) => (
  <div className={`rounded-xl border p-4 ${tone === "danger" ? "border-danger/40 bg-danger/[0.05]" : "border-rule bg-surface"}`}>
    <p className="text-sm text-muted">{label}</p>
    <p className={`mt-1 text-3xl font-bold tabular-nums ${tone === "danger" ? "text-danger" : ""}`}>{value}</p>
  </div>
);

// ------------------------------------------------------------------------------------------------ overview
function OverviewTab({ orgId, go, manage }: { orgId: string; go: (t: "sources" | "findings" | "tasks" | "map") => void; manage: boolean }) {
  const o = useQuery({ queryKey: ["discovery-overview", orgId], queryFn: () => api.get<Overview>(`/organizations/${orgId}/discovery/overview`), refetchInterval: 30_000 });
  const d = o.data;
  if (o.isError) return <Notice tone="error">{errorText(o.error)}</Notice>;
  if (!d) return <Loading />;
  if (!d.sources.total) {
    return (
      <Empty title="No sources yet">
        <p>Start with the place you worry about most: your customer database, a customer export, or your website's sign-up form.</p>
        {manage && <div className="mt-4"><Button onClick={() => go("sources")}>Add a source</Button></div>}
      </Empty>
    );
  }
  const serious = (d.findings.bySensitivity.CRITICAL ?? 0) + (d.findings.bySensitivity.HIGH ?? 0);
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Sources scanned" value={`${d.sources.scanned} of ${d.sources.total}`} />
        <Stat label="Personal data fields found" value={num(d.findings.open)} />
        <Stat label="High or critical" value={serious} tone={serious ? "danger" : undefined} />
        <Stat label="Waiting for your review" value={d.findings.new} />
      </div>
      {d.staleSources > 0 && <Notice tone="warning">{plural(d.staleSources, "source")} {d.staleSources === 1 ? "has" : "have"} not been scanned in over 30 days, so what you see may be out of date. <button className="font-semibold underline" onClick={() => go("sources")}>Open the sources</button></Notice>}
      {d.tasks.open > 0 && <Notice tone={d.tasks.overdue ? "warning" : "info"}>{d.tasks.open} fix task{d.tasks.open === 1 ? " is" : "s are"} open{d.tasks.overdue ? `, ${d.tasks.overdue} overdue` : ""}. <button className="font-semibold underline" onClick={() => go("tasks")}>Open the tasks</button></Notice>}
      {d.sources.failing > 0 && <Notice tone="error">{d.sources.failing === 1 ? "1 source" : `${d.sources.failing} sources`} could not be scanned. <button className="font-semibold underline" onClick={() => go("sources")}>See why</button></Notice>}
      {d.childrenData && <Notice tone="warning">Some data looks like it belongs to children under 18. DPDP section 9 needs a parent or guardian's verifiable consent, and bars tracking and targeted ads. <Link className="font-semibold underline" to={`/o/${orgId}/dpdp/guardians`}>Parental consent</Link></Notice>}

      <Section title="Fix first" description="The most serious things found. Each one is a place where a leak would do the most harm."
        actions={<Button variant="secondary" onClick={() => go("findings")}>See everything found</Button>}>
        {d.risks.length === 0 ? <p className="text-sm text-muted">Nothing high or critical was found. Keep scanning on a schedule to catch new fields.</p> : (
          <ul className="flex flex-col divide-y divide-rule">
            {d.risks.map((r) => (
              <li key={r.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-2"><Badge tone={sensTone(r.sensitivity)}>{SENS_LABEL[r.sensitivity]}</Badge><span className="font-semibold">{r.label}</span>
                  <span className="text-sm text-muted">in {r.location} › {r.column} ({r.sourceName})</span></div>
                {r.note && <p className="max-w-prose text-sm">{r.note}</p>}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Section title="Found, but not in your data list" description="Kinds of personal data seen in your systems that your records of processing do not mention.">
          {d.gaps.length === 0 ? <p className="text-sm text-muted">Everything found is covered by your data list.</p> : (
            <>
              <ul className="flex flex-wrap gap-2">{d.gaps.map((g) => <li key={g.kind}><Badge tone={sensTone(g.sensitivity)}>{g.label}</Badge></li>)}</ul>
              <p className="text-sm text-muted">Add them under <button className="font-semibold underline" onClick={() => go("map")}>Data map</button> (one click per source), or edit an entry in <Link className="font-semibold underline" to={`/o/${orgId}/compliance`}>Records and risks</Link>.</p>
            </>
          )}
        </Section>
        <Section title="What kind of data" description="Open findings by group.">
          {d.findings.byCategory.length === 0 ? <p className="text-sm text-muted">No personal data found yet.</p> : (
            <ul className="flex flex-col gap-2">
              {d.findings.byCategory.map((c) => (
                <li key={c.category} className="flex items-center gap-3 text-sm">
                  <span className="w-40 shrink-0">{c.label}</span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-rule/70"><span className="block h-full rounded-full bg-notary" style={{ width: `${Math.max(4, (c.n / d.findings.byCategory[0]!.n) * 100)}%` }} /></span>
                  <span className="w-8 text-right tabular-nums">{c.n}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
      <p className="text-sm text-muted">Last scan: {when(d.lastScanAt)}.</p>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ sources
const STATUS_BADGE: Record<Source["status"], [string, "notary" | "caution" | "danger" | "neutral"]> = { OK: ["Scanned", "notary"], SCANNING: ["Scanning…", "caution"], ERROR: ["Failed", "danger"], NEW: ["Not scanned", "neutral"] };

function SourcesTab({ orgId, manage }: { orgId: string; manage: boolean }) {
  const qc = useQueryClient();
  const [addingChoice, setAdding] = useState<boolean | null>(null);
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const list = useQuery({
    queryKey: ["discovery-sources", orgId],
    queryFn: () => api.get<{ data: Source[] }>(`/organizations/${orgId}/discovery/sources`).then((r) => r.data),
    refetchInterval: (q) => (q.state.data?.some((s) => s.status === "SCANNING") ? 2000 : 30_000),
  });
  const refresh = () => Promise.all(["discovery-sources", "discovery-overview", "discovery-findings", "discovery-inventory", "discovery-scans"].map((k) => qc.invalidateQueries({ queryKey: [k, orgId] })));
  const scans = useQuery({ queryKey: ["discovery-scans", orgId], queryFn: () => api.get<{ data: Scan[] }>(`/organizations/${orgId}/discovery/scans`).then((r) => r.data), refetchInterval: list.data?.some((s) => s.status === "SCANNING") ? 2000 : false });
  const hasData = !!list.data?.length;
  const adding = addingChoice ?? (!!list.data && !list.data.length && manage);

  return (
    <div className="flex flex-col gap-6">
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {manage && !adding && <div><Button onClick={() => setAdding(true)}>Add a source</Button></div>}
      {adding && <AddSource orgId={orgId} onDone={(text) => { setAdding(false); setFlash({ tone: "success", text }); void refresh(); }} onCancel={hasData ? () => setAdding(false) : undefined} />}
      {list.isError && <Notice tone="error">{errorText(list.error)}</Notice>}
      {list.data?.map((s) => <SourceCard key={s.id} orgId={orgId} s={s} manage={manage} refresh={refresh} say={setFlash} />)}
      {!!scans.data?.length && (
        <Section title="Recent scans" description="Scheduled scans run on their own in the background.">
          <Table head={["Source", "Started", "Result", "By"]} caption="Recent scans">
            {scans.data.slice(0, 10).map((x) => (
              <tr key={x.id}>
                <td>{x.sourceName}</td><td>{when(x.startedAt)}</td>
                <td>{x.status === "RUNNING" ? "Running…" : x.status === "FAILED" ? <span className="text-danger">{x.error ?? "Failed"}</span>
                  : `${x.stats.found ?? 0} fields found${x.stats.new ? `, ${x.stats.new} new` : ""}${x.stats.resolved ? `, ${x.stats.resolved} gone` : ""}`}</td>
                <td>{x.trigger === "SCHEDULE" ? "Schedule" : x.actorName ?? "A person"}</td>
              </tr>
            ))}
          </Table>
        </Section>
      )}
    </div>
  );
}

function SourceCard({ orgId, s, manage, refresh, say }: { orgId: string; s: Source; manage: boolean; refresh: () => Promise<unknown>; say: (m: { tone: "success" | "error"; text: string } | null) => void }) {
  const base = `/organizations/${orgId}/discovery/sources/${s.id}`;
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [badge, tone] = STATUS_BADGE[s.status];
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true); say(null);
    try { await fn(); await refresh(); if (ok) say({ tone: "success", text: ok }); } catch (e) { say({ tone: "error", text: errorText(e) }); } finally { setBusy(false); }
  };
  const rescanFile = async (f: File | undefined) => {
    if (!f) return;
    const { content } = prepareFile((await readUpload(f)).text);
    await run(() => api.post(`${base}/scan`, { content, fileName: f.name }), "Scanned again.");
  };
  return (
    <article className="flex flex-col gap-3 rounded-xl border border-rule bg-surface p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold">{s.name}</h3><Badge tone={tone}>{badge}</Badge><span className="text-sm text-muted">{TYPE_LABEL[s.type]}</span>
        {s.seriousFindings > 0 && <Badge tone="danger">{s.seriousFindings} high or critical</Badge>}
      </div>
      <p className="break-all text-sm text-muted">{s.where}</p>
      {s.status === "ERROR" && s.lastError && <Notice tone="error">{s.lastError}</Notice>}
      <p className="text-sm">
        {s.lastScanAt ? <>Last scanned {when(s.lastScanAt)}: {plural(s.stats.tables ?? 0, s.type === "WEBSITE" ? "form" : "table")}, {plural(s.stats.columns ?? 0, s.type === "WEBSITE" ? "field" : "column")}, <strong>{s.openFindings} with personal data</strong>{s.newFindings ? ` (${s.newFindings} to review)` : ""}.</> : "Not scanned yet."}
        {s.nextScanAt && s.schedule !== "MANUAL" && <span className="text-muted"> Next scan {when(s.nextScanAt)}.</span>}
      </p>
      {!!s.stats.problems?.length && <details className="text-sm text-muted"><summary className="cursor-pointer font-semibold">{s.stats.problems.length} note{s.stats.problems.length === 1 ? "" : "s"} from the last scan</summary><ul className="mt-1 list-disc pl-5">{s.stats.problems.map((p) => <li key={p}>{p}</li>)}</ul></details>}
      {manage && (
        <div className="flex flex-wrap items-end gap-3">
          {s.type === "FILE" ? (
            <label className="inline-flex min-h-9 cursor-pointer items-center rounded-lg border border-rule bg-surface px-4 text-sm font-semibold hover:bg-paper">
              Scan a new file<input type="file" accept=".csv,.tsv,.txt,.json,.ndjson,.jsonl,.xlsx,.docx" className="sr-only" disabled={busy} onChange={(e) => void rescanFile(e.target.files?.[0])} />
            </label>
          ) : <Button variant="secondary" disabled={busy || s.status === "SCANNING"} onClick={() => void run(() => api.post(`${base}/scan`, {}), (s.type === "POSTGRES" || s.type === "MYSQL" || s.type === "STORAGE") || s.type === "WEBSITE" ? "Scan started. It can take a minute." : "Scanned again.")}>Scan now</Button>}
          {(s.type === "POSTGRES" || s.type === "MYSQL" || s.type === "STORAGE") && <Button variant="quiet" disabled={busy} onClick={() => void run(async () => { const r = await api.post<{ ok: boolean; message: string }>(`${base}/test`); say({ tone: r.ok ? "success" : "error", text: r.message }); })}>Test connection</Button>}
          {s.type !== "FILE" && (
            <SelectField label="Scan" value={s.schedule} onChange={(e) => void run(() => api.patch(base, { schedule: e.target.value }))}>
              <option value="MANUAL">Only when I press the button</option><option value="DAILY">Every day</option><option value="WEEKLY">Every week</option><option value="MONTHLY">Every month</option>
            </SelectField>
          )}
          <span className="flex-1" />
          {confirm ? (
            <>
              <span className="text-sm">Remove this source and its findings?</span>
              <Button variant="danger" disabled={busy} onClick={() => void run(() => api.del(base), "Source removed.")}>Remove</Button>
              <Button variant="quiet" onClick={() => setConfirm(false)}>Keep</Button>
            </>
          ) : <Button variant="quiet" onClick={() => setConfirm(true)}>Remove</Button>}
        </div>
      )}
    </article>
  );
}

const SQL_HELP = `CREATE USER antimora_reader WITH PASSWORD 'choose-a-long-password';
GRANT CONNECT ON DATABASE your_database TO antimora_reader;
GRANT USAGE ON SCHEMA public TO antimora_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO antimora_reader;`;
const MYSQL_HELP = `CREATE USER 'antimora_reader'@'%' IDENTIFIED BY 'choose-a-long-password';
GRANT SELECT ON your_database.* TO 'antimora_reader'@'%';`;
const STORAGE_HELP = `AWS S3: create an IAM user with this policy, then make an access key for it.
  { "Version": "2012-10-17", "Statement": [{ "Effect": "Allow", "Action": ["s3:ListBucket", "s3:GetObject", "s3:GetBucketPolicyStatus"],
    "Resource": ["arn:aws:s3:::your-bucket", "arn:aws:s3:::your-bucket/*"] }] }
Cloudflare R2 or Backblaze B2: make an API token with read-only access to the one bucket, and paste the endpoint they show.`;
const SCHEMA_HELP = `SQL Server:        SELECT table_name, column_name, data_type FROM information_schema.columns;
Oracle:            SELECT table_name, column_name, data_type FROM user_tab_columns;
Any database:      paste the CREATE TABLE statements from a schema dump (mysqldump --no-data).
MongoDB:           export a few documents (mongoexport --limit 100) and add them as a File.`;

function AddSource({ orgId, onDone, onCancel }: { orgId: string; onDone: (text: string) => void; onCancel: (() => void) | undefined }) {
  const [type, setType] = useState<SourceType>("POSTGRES");
  const [name, setName] = useState("");
  const [cs, setCs] = useState("");
  const [ssl, setSsl] = useState("require");
  const [sample, setSample] = useState("100");
  const [schemas, setSchemas] = useState("");
  const [file, setFile] = useState<{ name: string; content: string; cut: boolean } | null>(null);
  const [text, setText] = useState("");
  const [urlsText, setUrls] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const [conn, setConn] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [region, setRegion] = useState("");
  const [bucket, setBucket] = useState("");
  const [prefix, setPrefix] = useState("");
  const [keyId, setKeyId] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [owner, setOwner] = useState("");
  const [schedule, setSchedule] = useState<Schedule>("WEEKLY");
  const [err, setErr] = useState("");
  const sites = useQuery({ queryKey: ["websites-origins", orgId], queryFn: () => api.get<{ data: { origins: string[] }[] }>(`/organizations/${orgId}/websites`).then((r) => r.data) });
  const conns = useQuery({ queryKey: ["data-connections", orgId], enabled: type === "CONNECTION", queryFn: () => api.get<{ data: { id: string; providerName: string; name: string; provider: string }[] }>(`/organizations/${orgId}/data-connections`).then((r) => r.data) });
  const members = useQuery({ queryKey: ["members-lite", orgId], queryFn: () => api.get<{ data: { userId: string; displayName: string | null; email?: string }[] }>(`/organizations/${orgId}/members`).then((r) => r.data).catch(() => []) });
  const origins = useMemo(() => [...new Set((sites.data ?? []).flatMap((w) => w.origins))], [sites.data]);
  const urls = urlsText ?? origins.slice(0, 3).join("\n");

  const create = useMutation({
    mutationFn: () => {
      const common = { name: name.trim() || undefined, owner: owner || null, schedule };
      if (type === "POSTGRES" || type === "MYSQL") return api.post(`/organizations/${orgId}/discovery/sources`, { ...common, type, connectionString: cs.trim(), ssl, sample: Number(sample), ...(type === "POSTGRES" ? { schemas: schemas.split(/[,\s]+/).filter(Boolean) } : {}) });
      if (type === "STORAGE") return api.post(`/organizations/${orgId}/discovery/sources`, { ...common, type, endpoint: endpoint.trim(), region: region.trim() || undefined, bucket: bucket.trim(), prefix: prefix.trim(), accessKeyId: keyId.trim(), secretKey, sample: Number(sample) });
      if (type === "FILE") return api.post(`/organizations/${orgId}/discovery/sources`, { name: name.trim() || undefined, owner: owner || null, type, fileName: file?.name, content: file?.content });
      if (type === "SCHEMA") return api.post(`/organizations/${orgId}/discovery/sources`, { ...common, type, content: text });
      if (type === "WEBSITE") return api.post(`/organizations/${orgId}/discovery/sources`, { ...common, type, urls: urls.split(/\s+/).filter(Boolean), follow });
      return api.post(`/organizations/${orgId}/discovery/sources`, { ...common, type, connectionId: conn });
    },
    onSuccess: () => onDone(type === "POSTGRES" || type === "MYSQL" || type === "STORAGE" || type === "WEBSITE" ? "Source added. The first scan is running; it can take a minute." : "Source added and scanned."),
    onError: (e) => setErr(errorText(e)),
  });
  const pickFile = async (f: File | undefined, into: "file" | "text") => {
    if (!f) return;
    try {
      const up = await readUpload(f);
      if (into === "text") setText(up.text.slice(0, MAX_UPLOAD)); else setFile({ name: f.name, ...prepareFile(up.text) });
      setErr(up.note ?? "");
    } catch (e) { setErr(errorText(e)); }
  };
  const ready = type === "POSTGRES" || type === "MYSQL" ? cs.trim().length > 10 : type === "STORAGE" ? bucket.trim().length > 2 && keyId.trim().length > 2 && secretKey.length > 5 : type === "FILE" ? !!file : type === "SCHEMA" ? text.trim().length > 3 : type === "WEBSITE" ? urls.trim().length > 3 : !!conn;

  return (
    <Section title="Add a source" description="Choose where personal data might be stored.">
      <div role="radiogroup" aria-label="Kind of source" className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {(Object.keys(TYPE_LABEL) as SourceType[]).map((t) => (
          <button key={t} role="radio" aria-checked={type === t} onClick={() => { setType(t); setErr(""); }}
            className={`rounded-lg border px-3 py-2.5 text-left text-sm ${type === t ? "border-notary bg-notary/[0.06]" : "border-rule hover:border-muted/40"}`}>
            <span className="font-semibold">{TYPE_LABEL[t]}</span>
          </button>
        ))}
      </div>
      <p className="max-w-prose text-sm text-muted">{TYPE_HELP[type]}</p>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); setErr(""); create.mutate(); }}>
        <TextField label="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Customer database" />
        {(type === "POSTGRES" || type === "MYSQL") && (
          <>
            <TextField label="Connection string" type="password" autoComplete="off" value={cs} onChange={(e) => setCs(e.target.value)} placeholder={type === "MYSQL" ? "mysql://user:password@host:3306/database" : "postgres://user:password@host:5432/database"}
              hint="Stored encrypted and never shown again. Use a user that can only read." />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <SelectField label="Encryption" value={ssl} onChange={(e) => setSsl(e.target.value)}>
                <option value="require">Encrypted (most hosted databases)</option><option value="verify">Encrypted, check the certificate</option><option value="off">None (only for a private network)</option>
              </SelectField>
              <SelectField label="Rows to look at" value={sample} onChange={(e) => setSample(e.target.value)}>
                <option value="0">None: column names only</option><option value="50">50 per table</option><option value="100">100 per table</option><option value="300">300 per table</option>
              </SelectField>
              {type === "POSTGRES" && <TextField label="Only these schemas (optional)" value={schemas} onChange={(e) => setSchemas(e.target.value)} placeholder="public" />}
            </div>
            <details className="text-sm"><summary className="cursor-pointer font-semibold">How to make a read-only user</summary>
              <pre className="mt-2 overflow-x-auto rounded-lg bg-paper p-3 text-xs">{type === "MYSQL" ? MYSQL_HELP : SQL_HELP}</pre>
              <p className="mt-1 text-muted">The database must accept connections from the internet. ANTIMORA refuses private and local addresses.</p></details>
          </>
        )}
        {type === "STORAGE" && (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField label="Bucket name" value={bucket} onChange={(e) => setBucket(e.target.value)} placeholder="my-company-exports" maxLength={63} />
              <TextField label="Folder (optional)" value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="exports/2026/" maxLength={300} hint="Leave empty to check the whole bucket." />
              <TextField label="Endpoint (not needed for AWS)" value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="https://<account>.r2.cloudflarestorage.com" maxLength={300} />
              <TextField label="Region" value={region} onChange={(e) => setRegion(e.target.value)} placeholder="ap-south-1 (auto for R2)" maxLength={40} />
              <TextField label="Access key ID" autoComplete="off" value={keyId} onChange={(e) => setKeyId(e.target.value)} maxLength={128} />
              <TextField label="Secret key" type="password" autoComplete="off" value={secretKey} onChange={(e) => setSecretKey(e.target.value)} maxLength={500} hint="Stored encrypted and never shown again. Use a key that can only read." />
            </div>
            <SelectField label="Rows to look at in each file" value={sample} onChange={(e) => setSample(e.target.value)}>
              <option value="0">None: file names only</option><option value="50">50 per file</option><option value="100">100 per file</option><option value="300">300 per file</option>
            </SelectField>
            <details className="text-sm"><summary className="cursor-pointer font-semibold">How to make a read-only key</summary>
              <pre className="mt-2 overflow-x-auto rounded-lg bg-paper p-3 text-xs">{STORAGE_HELP}</pre>
              <p className="mt-1 text-muted">Up to 500 files are listed and 60 CSV or JSON files are opened, the first 256 KB of each. ANTIMORA refuses private and local addresses.</p></details>
          </>
        )}
        {type === "FILE" && (
          <div className="flex flex-col gap-2">
            <label className="text-sm font-semibold" htmlFor="disc-file">File</label>
            <input id="disc-file" type="file" accept=".csv,.tsv,.txt,.json,.ndjson,.jsonl,.xlsx,.docx" onChange={(e) => void pickFile(e.target.files?.[0], "file")} className="text-sm" />
            {file && <p className="text-sm text-muted">{file.name}{file.cut ? ": only the first rows are used, which is enough." : ""}</p>}
          </div>
        )}
        {type === "SCHEMA" && (
          <div className="flex flex-col gap-2">
            <label className="text-sm font-semibold" htmlFor="disc-schema">Tables and columns</label>
            <textarea id="disc-schema" value={text} onChange={(e) => setText(e.target.value.slice(0, MAX_UPLOAD))} rows={8} className="rounded-lg border border-rule bg-surface p-3 font-mono text-xs"
              placeholder={"CREATE TABLE students (id int, student_name varchar(100), guardian_phone varchar(15), dob date);\n\nor lines like:  users.email"} />
            <div className="flex items-center gap-3 text-sm"><label className="cursor-pointer font-semibold underline">Load a .sql file<input type="file" accept=".sql,.txt,.csv" className="sr-only" onChange={(e) => void pickFile(e.target.files?.[0], "text")} /></label></div>
            <details className="text-sm"><summary className="cursor-pointer font-semibold">How to get the list from your database</summary><pre className="mt-2 overflow-x-auto rounded-lg bg-paper p-3 text-xs">{SCHEMA_HELP}</pre></details>
          </div>
        )}
        {type === "WEBSITE" && (
          <>
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-semibold" htmlFor="disc-urls">Page addresses, one per line</label>
              <textarea id="disc-urls" value={urls} onChange={(e) => setUrls(e.target.value)} rows={4} className="rounded-lg border border-rule bg-surface p-3 text-sm" placeholder="https://www.example.com/contact" />
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Also check linked sign-up, contact, login and checkout pages</label>
          </>
        )}
        {type === "CONNECTION" && (
          conns.data && !conns.data.length
            ? <Notice>No connected systems yet. Connect Shopify, HubSpot or Salesforce under <Link className="font-semibold underline" to={`/o/${orgId}/data-connections`}>Customer systems</Link> first.</Notice>
            : <SelectField label="Connected system" value={conn} onChange={(e) => setConn(e.target.value)}><option value="">Choose one</option>{conns.data?.map((c) => <option key={c.id} value={c.id}>{c.providerName}: {c.name}</option>)}</SelectField>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <SelectField label="Who looks after this data (optional)" value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">Nobody yet</option>{members.data?.map((m) => <option key={m.userId} value={m.userId}>{m.displayName ?? m.email ?? m.userId}</option>)}
          </SelectField>
          {type !== "FILE" && (
            <SelectField label="Scan again" value={schedule} onChange={(e) => setSchedule(e.target.value as Schedule)}>
              <option value="WEEKLY">Every week</option><option value="DAILY">Every day</option><option value="MONTHLY">Every month</option><option value="MANUAL">Only when I press the button</option>
            </SelectField>
          )}
        </div>
        {err && <Notice tone="error">{err}</Notice>}
        <div className="flex gap-2">
          <Button type="submit" disabled={!ready || create.isPending}>{create.isPending ? "Scanning…" : "Add and scan"}</Button>
          {onCancel && <Button type="button" variant="quiet" onClick={onCancel}>Cancel</Button>}
        </div>
      </form>
    </Section>
  );
}

// ------------------------------------------------------------------------------------------------ findings
function FindingsTab({ orgId, manage }: { orgId: string; manage: boolean }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ status: "open", sensitivity: "", category: "", sourceId: "", q: "" });
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [dismissing, setDismissing] = useState<string[] | null>(null);
  const [tasking, setTasking] = useState<string[] | null>(null);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const sources = useQuery({ queryKey: ["discovery-sources", orgId], queryFn: () => api.get<{ data: Source[] }>(`/organizations/${orgId}/discovery/sources`).then((r) => r.data) });
  const downloadFindings = async () => {
    try {
      const blob = await api.getBlob(`/organizations/${orgId}/discovery/findings.csv`);
      const url = URL.createObjectURL(blob); const el = document.createElement("a"); el.href = url; el.download = "personal-data-findings.csv"; el.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setErr(errorText(e)); }
  };
  const qs = new URLSearchParams({ status: f.status, page: String(page) });
  for (const k of ["sensitivity", "category", "sourceId", "q"] as const) if (f[k]) qs.set(k, f[k]);
  const list = useQuery({ queryKey: ["discovery-findings", orgId, f, page], queryFn: () => api.get<{ total: number; pageSize: number; data: Finding[] }>(`/organizations/${orgId}/discovery/findings?${qs}`) });
  const review = useMutation({
    mutationFn: (v: { ids: string[]; status: "NEW" | "CONFIRMED" | "DISMISSED"; note?: string }) => api.post(`/organizations/${orgId}/discovery/findings/review`, v),
    onSuccess: async () => { setPicked(new Set()); setDismissing(null); setNote(""); setErr(""); await Promise.all(["discovery-findings", "discovery-overview", "discovery-inventory", "discovery-sources"].map((k) => qc.invalidateQueries({ queryKey: [k, orgId] }))); },
    onError: (e) => setErr(errorText(e)),
  });
  const set = (k: keyof typeof f, v: string) => { setF({ ...f, [k]: v }); setPage(1); setPicked(new Set()); };
  const rows = list.data?.data ?? [];
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / (list.data?.pageSize ?? 50)));
  const cats = ["IDENTITY", "CONTACT", "GOVERNMENT_ID", "FINANCIAL", "HEALTH", "SENSITIVE", "LOCATION", "ONLINE", "CREDENTIAL", "CHILDREN"];
  const CAT_LABEL: Record<string, string> = { IDENTITY: "Identity", CONTACT: "Contact", GOVERNMENT_ID: "Government IDs", FINANCIAL: "Financial", HEALTH: "Health", SENSITIVE: "Sensitive details", LOCATION: "Location", ONLINE: "Online identifiers", CREDENTIAL: "Passwords and codes", CHILDREN: "Children" };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <SelectField label="Show" value={f.status} onChange={(e) => set("status", e.target.value)}>
          <option value="open">To review and confirmed</option><option value="NEW">To review</option><option value="CONFIRMED">Confirmed</option><option value="DISMISSED">Marked as not personal data</option><option value="RESOLVED">No longer found</option><option value="all">Everything</option>
        </SelectField>
        <SelectField label="Sensitivity" value={f.sensitivity} onChange={(e) => set("sensitivity", e.target.value)}>
          <option value="">All</option><option value="CRITICAL">Critical</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option>
        </SelectField>
        <SelectField label="Kind" value={f.category} onChange={(e) => set("category", e.target.value)}><option value="">All</option>{cats.map((c) => <option key={c} value={c}>{CAT_LABEL[c]}</option>)}</SelectField>
        <SelectField label="Source" value={f.sourceId} onChange={(e) => set("sourceId", e.target.value)}><option value="">All</option>{sources.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField>
        <TextField label="Search" value={f.q} onChange={(e) => set("q", e.target.value)} placeholder="table or field name" />
        <Button variant="secondary" onClick={() => void downloadFindings()}>Download all findings (CSV)</Button>
      </div>
      {manage && picked.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-rule bg-paper px-4 py-2.5 text-sm">
          <strong>{picked.size} selected</strong>
          <Button variant="secondary" disabled={review.isPending} onClick={() => review.mutate({ ids: [...picked], status: "CONFIRMED" })}>Confirm</Button>
          <Button variant="secondary" onClick={() => setTasking([...picked])}>Create fix tasks</Button>
          <Button variant="secondary" onClick={() => setDismissing([...picked])}>Not personal data</Button>
          <Button variant="quiet" onClick={() => setPicked(new Set())}>Clear</Button>
        </div>
      )}
      {dismissing && (
        <div className="flex flex-col gap-2 rounded-lg border border-rule bg-surface p-4">
          <TextField label={`Why ${dismissing.length === 1 ? "is this" : "are these"} not personal data?`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Product names, not people" />
          <div className="flex gap-2"><Button disabled={note.trim().length < 3 || review.isPending} onClick={() => review.mutate({ ids: dismissing, status: "DISMISSED", note: note.trim() })}>Save</Button><Button variant="quiet" onClick={() => setDismissing(null)}>Cancel</Button></div>
        </div>
      )}
      {tasking && <TaskForm orgId={orgId} ids={tasking} onClose={() => setTasking(null)} onDone={() => { setTasking(null); setPicked(new Set()); void Promise.all(["discovery-findings", "discovery-overview"].map((k) => qc.invalidateQueries({ queryKey: [k, orgId] }))); }} />}
      {err && <Notice tone="error">{err}</Notice>}
      {list.isError && <Notice tone="error">{errorText(list.error)}</Notice>}
      {list.data && !rows.length && <Empty title="Nothing here">{f.status === "open" ? "Add a source and scan it, and what ANTIMORA finds shows up here." : "Try other filters."}</Empty>}
      {rows.length > 0 && (
        <Table head={["", "Data", "Where", "How sure", "Example", "Status"]} caption="Personal data found">
          {rows.map((r) => (
            <FindingRow key={r.id} r={r} manage={manage} checked={picked.has(r.id)} toggle={() => toggle(r.id)}
              onConfirm={() => review.mutate({ ids: [r.id], status: "CONFIRMED" })} onDismiss={() => setDismissing([r.id])} onTask={() => setTasking([r.id])} onUndo={() => review.mutate({ ids: [r.id], status: "NEW" })} />
          ))}
        </Table>
      )}
      {pages > 1 && (
        <div className="flex items-center gap-3 text-sm">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>Page {page} of {pages} ({num(list.data?.total ?? 0)} fields)</span>
          <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </div>
  );
}

function FindingRow({ r, manage, checked, toggle, onConfirm, onDismiss, onTask, onUndo }: { r: Finding; manage: boolean; checked: boolean; toggle: () => void; onConfirm: () => void; onDismiss: () => void; onTask: () => void; onUndo: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <tr className={r.status === "DISMISSED" || r.status === "RESOLVED" ? "opacity-60" : ""}>
        <td className="w-8">{manage && r.status !== "RESOLVED" && <input type="checkbox" aria-label={`Select ${r.location} ${r.column}`} checked={checked} onChange={toggle} />}</td>
        <td><div className="flex flex-col items-start gap-1"><span className="font-semibold">{r.label}</span><Badge tone={sensTone(r.sensitivity)}>{SENS_LABEL[r.sensitivity]}</Badge></div></td>
        <td><div className="break-words"><span className="font-medium">{r.location}</span> › {r.column}</div><div className="text-xs text-muted">{r.sourceName}{r.rowEstimate ? ` · about ${num(r.rowEstimate)} rows` : ""}</div></td>
        <td className="whitespace-nowrap"><span className="tabular-nums">{r.confidence}%</span><div className="text-xs text-muted">{BASIS_LABEL[r.basis]}</div></td>
        <td className="font-mono text-xs">{r.samples.length ? r.samples.map((s) => <div key={s}>{s}</div>) : <span className="text-muted">not read</span>}</td>
        <td>
          <div className="flex flex-col items-start gap-1">
            <Badge tone={r.status === "CONFIRMED" ? "notary" : r.status === "NEW" ? "caution" : "neutral"}>{r.status === "NEW" ? "To review" : r.status === "CONFIRMED" ? "Confirmed" : r.status === "DISMISSED" ? "Not personal data" : "No longer found"}</Badge>
            <button className="text-xs font-semibold underline" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Hide" : "Why and what to do"}</button>
          </div>
        </td>
      </tr>
      {open && (
        <tr><td /><td colSpan={5} className="!pt-0">
          <ul className="list-disc pl-5 text-sm">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          {r.fixStatus !== "NONE" && <p className="mt-1 text-sm"><strong>Fix task ({r.fixStatus === "DONE" ? "done" : "open"}):</strong> {r.fixAction}{r.fixOwnerName ? `, ${r.fixOwnerName}` : ""}{r.fixDueAt ? `, by ${fmtDate(r.fixDueAt)}` : ""}</p>}
          {r.reviewNote && <p className="mt-1 text-sm text-muted">{r.reviewerName ?? "Someone"}: {r.reviewNote}</p>}
          {manage && r.status !== "RESOLVED" && (
            <div className="mt-2 flex gap-2">
              {r.fixStatus === "NONE" && <Button variant="secondary" onClick={onTask}>Create fix task</Button>}
              {r.status !== "CONFIRMED" && <Button variant="secondary" onClick={onConfirm}>Confirm it is personal data</Button>}
              {r.status !== "DISMISSED" && <Button variant="secondary" onClick={onDismiss}>Not personal data</Button>}
              {r.status !== "NEW" && <Button variant="quiet" onClick={onUndo}>Back to review</Button>}
            </div>
          )}
        </td></tr>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ fix tasks
function TaskForm({ orgId, ids, onDone, onClose }: { orgId: string; ids: string[]; onDone: () => void; onClose: () => void }) {
  const [owner, setOwner] = useState("");
  const [due, setDue] = useState("");
  const [action, setAction] = useState("");
  const [err, setErr] = useState("");
  const members = useQuery({ queryKey: ["members-lite", orgId], queryFn: () => api.get<{ data: { userId: string; displayName: string | null; email?: string }[] }>(`/organizations/${orgId}/members`).then((r) => r.data).catch(() => []) });
  const save = useMutation({
    mutationFn: () => api.post(`/organizations/${orgId}/discovery/findings/tasks`, { ids, status: "OPEN", owner: owner || null, dueAt: due ? new Date(`${due}T23:59:00`).toISOString() : null, action: action.trim() || null }),
    onSuccess: onDone, onError: (e) => setErr(errorText(e)),
  });
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-rule bg-surface p-4">
      <h3 className="font-semibold">Fix task{ids.length === 1 ? "" : `s for ${ids.length} findings`}</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SelectField label="Who fixes it" value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">Anyone who manages compliance</option>{members.data?.map((m) => <option key={m.userId} value={m.userId}>{m.displayName ?? m.email ?? m.userId}</option>)}</SelectField>
        <TextField label="Fix by" type="date" value={due} onChange={(e) => setDue(e.target.value)} hint="You get a reminder two days before." />
        <TextField label="What to do (optional)" value={action} onChange={(e) => setAction(e.target.value)} placeholder="Mask all but the last 4 digits" maxLength={500} />
      </div>
      {err && <Notice tone="error">{err}</Notice>}
      <div className="flex gap-2"><Button disabled={save.isPending} onClick={() => save.mutate()}>Create</Button><Button variant="quiet" onClick={onClose}>Cancel</Button></div>
    </div>
  );
}

function TasksTab({ orgId, manage }: { orgId: string; manage: boolean }) {
  const qc = useQueryClient();
  const [fix, setFix] = useState("open");
  const [err, setErr] = useState("");
  const list = useQuery({ queryKey: ["discovery-findings", orgId, "tasks", fix], queryFn: () => api.get<{ total: number; data: Finding[] }>(`/organizations/${orgId}/discovery/findings?status=all&fix=${fix}`) });
  const set = useMutation({
    mutationFn: (v: { ids: string[]; status: "OPEN" | "DONE" | "NONE" }) => api.post(`/organizations/${orgId}/discovery/findings/tasks`, v),
    onSuccess: async () => { setErr(""); await Promise.all(["discovery-findings", "discovery-overview"].map((k) => qc.invalidateQueries({ queryKey: [k, orgId] }))); },
    onError: (e) => setErr(errorText(e)),
  });
  const rows = list.data?.data ?? [];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <SelectField label="Show" value={fix} onChange={(e) => setFix(e.target.value)}><option value="open">Open</option><option value="overdue">Overdue</option><option value="DONE">Done</option></SelectField>
        <p className="max-w-prose pb-2 text-sm text-muted">Create a task from a finding on the "What was found" tab. Owners get an email two days before the date and when it is late.</p>
      </div>
      {err && <Notice tone="error">{err}</Notice>}
      {list.isError && <Notice tone="error">{errorText(list.error)}</Notice>}
      {list.data && !rows.length && <Empty title={fix === "DONE" ? "No finished tasks yet" : "No tasks here"}>Give serious findings an owner and a date so they get fixed, not just found.</Empty>}
      {rows.length > 0 && (
        <Table head={["What to fix", "What to do", "Who", "By", ""]} caption="Fix tasks">
          {rows.map((r) => {
            const late = r.fixStatus === "OPEN" && r.fixDueAt && new Date(r.fixDueAt) < new Date();
            return (
              <tr key={r.id}>
                <td><div className="font-semibold">{r.label} <Badge tone={sensTone(r.sensitivity)}>{SENS_LABEL[r.sensitivity]}</Badge></div><div className="text-xs text-muted">{r.location} › {r.column} ({r.sourceName})</div></td>
                <td className="max-w-xs text-sm">{r.fixAction}</td>
                <td>{r.fixOwnerName ?? <span className="text-muted">Compliance managers</span>}</td>
                <td className={late ? "font-semibold text-danger" : ""}>{r.fixDueAt ? fmtDate(r.fixDueAt) : "No date"}{late ? " (overdue)" : ""}{r.fixDoneAt ? ` (done ${fmtDate(r.fixDoneAt)})` : ""}</td>
                <td className="text-right">{manage && (r.fixStatus === "OPEN"
                  ? <Button variant="secondary" disabled={set.isPending} onClick={() => set.mutate({ ids: [r.id], status: "DONE" })}>Mark done</Button>
                  : <Button variant="quiet" disabled={set.isPending} onClick={() => set.mutate({ ids: [r.id], status: "OPEN" })}>Reopen</Button>)}</td>
              </tr>
            );
          })}
        </Table>
      )}
    </div>
  );
}

function AlertSettings({ orgId, manage }: { orgId: string; manage: boolean }) {
  const qc = useQueryClient();
  const [err, setErr] = useState("");
  const q = useQuery({ queryKey: ["discovery-settings", orgId], queryFn: () => api.get<{ emailAlerts: "ALL" | "HIGH" | "NONE" }>(`/organizations/${orgId}/discovery/settings`) });
  const save = useMutation({ mutationFn: (v: string) => api.request("PUT", `/organizations/${orgId}/discovery/settings`, { emailAlerts: v }), onSuccess: () => qc.invalidateQueries({ queryKey: ["discovery-settings", orgId] }), onError: (e) => setErr(errorText(e)) });
  return (
    <Section title="Email alerts" description="After a scan, people who manage compliance get one email listing new findings they have not been told about.">
      <SelectField label="Email me about" value={q.data?.emailAlerts ?? "HIGH"} disabled={!manage || save.isPending} onChange={(e) => save.mutate(e.target.value)} className="max-w-sm">
        <option value="HIGH">New high and critical findings</option><option value="ALL">Every new finding</option><option value="NONE">Nothing (I will check the page)</option>
      </SelectField>
      {err && <Notice tone="error">{err}</Notice>}
    </Section>
  );
}

// ------------------------------------------------------------------------------------------------ data map
function MapTab({ orgId, manage }: { orgId: string; manage: boolean }) {
  const qc = useQueryClient();
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const inv = useQuery({ queryKey: ["discovery-inventory", orgId], queryFn: () => api.get<Inventory>(`/organizations/${orgId}/discovery/inventory`) });
  const draft = useMutation({
    mutationFn: (id: string) => api.post<{ types: string[] }>(`/organizations/${orgId}/discovery/sources/${id}/draft-entry`),
    onSuccess: async (r) => { setFlash({ tone: "success", text: `Added to your data list as a draft with ${r.types.length} kinds of data. Open Records and risks to complete the purpose and who it is shared with.` }); await qc.invalidateQueries({ queryKey: ["records-activities", orgId] }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const csv = async () => {
    try {
      const blob = await api.getBlob(`/organizations/${orgId}/discovery/inventory.csv`);
      const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = "personal-data-inventory.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setFlash({ tone: "error", text: errorText(e) }); }
  };
  if (inv.isError) return <Notice tone="error">{errorText(inv.error)}</Notice>;
  if (!inv.data) return <Loading />;
  if (!inv.data.data.length) return <Empty title="No personal data mapped yet">Add a source on the Sources tab. The map shows each kind of data and every place it lives.</Empty>;
  return (
    <div className="flex flex-col gap-6">
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      <Section title="Where each kind of data lives" description="Built from open findings. Confirm findings to firm it up." actions={<Button variant="secondary" onClick={csv}>Download CSV</Button>}>
        <Table head={["Kind of data", "Group", "Sensitivity", "Fields", "Where", "Rows (about)"]} caption="Data map">
          {inv.data.data.map((k) => (
            <tr key={k.kind}>
              <td className="font-semibold">{k.label}</td><td>{k.categoryLabel}</td><td><Badge tone={sensTone(k.sensitivity)}>{SENS_LABEL[k.sensitivity]}</Badge></td>
              <td className="tabular-nums">{k.fields}{k.confirmed ? ` (${k.confirmed} confirmed)` : ""}</td>
              <td>{k.sources.map((s) => `${s.name} (${s.fields})`).join(", ")}</td><td className="tabular-nums">{k.people ? num(k.people) : "–"}</td>
            </tr>
          ))}
        </Table>
      </Section>
      <Section title="Add to your data list" description="Records of processing are a DPDP duty. One click turns what was found in a source into a draft entry: the kinds of data and the system are filled in. You add the purpose and who it is shared with.">
        <ul className="flex flex-col divide-y divide-rule">
          {inv.data.sources.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0">
              <span className="font-semibold">{s.name}</span><span className="text-sm text-muted">{TYPE_LABEL[s.type]} · {s.openFindings} fields</span><span className="flex-1" />
              {manage && <Button variant="secondary" disabled={!s.openFindings || draft.isPending} onClick={() => draft.mutate(s.id)}>Add to data list</Button>}
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted">Already added? It stays in <Link className="font-semibold underline" to={`/o/${orgId}/compliance`}>Records and risks</Link>.</p>
      </Section>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ find a person
type PersonResult = { sourcesSearched: number; note: string | null; results: { sourceId: string; sourceName: string; error: string | null; places: { location: string; column: string; count: number | null; error?: string }[] }[] };

function PersonTab({ orgId, allowed }: { orgId: string; allowed: boolean }) {
  const [email, setEmail] = useState("");
  const [err, setErr] = useState("");
  const find = useMutation({ mutationFn: () => api.post<PersonResult>(`/organizations/${orgId}/discovery/find-person`, { email: email.trim() }), onError: (e) => setErr(errorText(e)), onSuccess: () => setErr("") });
  if (!allowed) return <Notice>Searching for one person needs the permission to manage privacy requests.</Notice>;
  const total = find.data?.results.reduce((n, s) => n + s.places.reduce((m, p) => m + (p.count ?? 0), 0), 0) ?? 0;
  return (
    <Section title="Find a person's data" description="When someone asks to see or delete their data, check which tables in your database sources hold rows with their email address. Only counts are shown, never the data.">
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); find.mutate(); }}>
        <TextField label="Email address" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="person@example.com" className="w-80" />
        <Button type="submit" disabled={email.trim().length < 5 || find.isPending}>{find.isPending ? "Searching…" : "Search"}</Button>
      </form>
      {err && <Notice tone="error">{err}</Notice>}
      {find.data?.note && <Notice>{find.data.note}</Notice>}
      {find.data && !find.data.note && <p className="text-sm font-semibold">{total === 0 ? "No rows with this email address were found." : `${total} row${total === 1 ? "" : "s"} found in ${find.data.results.filter((s) => s.places.some((p) => p.count)).length} source${find.data.results.length === 1 ? "" : "s"}.`}</p>}
      {find.data?.results.map((s) => (
        <div key={s.sourceId} className="flex flex-col gap-2">
          <h3 className="font-semibold">{s.sourceName}</h3>
          {s.error ? <Notice tone="error">{s.error}</Notice> : (
            <Table head={["Table", "Column", "Rows"]} caption={`Rows in ${s.sourceName}`}>
              {s.places.map((p) => <tr key={`${p.location}.${p.column}`}><td>{p.location}</td><td>{p.column}</td><td className="tabular-nums">{p.count === null ? <span className="text-danger">{p.error ?? "could not be read"}</span> : p.count}</td></tr>)}
            </Table>
          )}
        </div>
      ))}
      <p className="text-sm text-muted">Then handle the request under <Link className="font-semibold underline" to={`/o/${orgId}/privacy`}>Privacy requests</Link>. Shopify, HubSpot and Salesforce are searched and cleared from there.</p>
    </Section>
  );
}

// ------------------------------------------------------------------------------------------------ your own words
function WordsTab({ orgId, manage }: { orgId: string; manage: boolean }) {
  const qc = useQueryClient();
  const [word, setWord] = useState("");
  const [kind, setKind] = useState("PHONE");
  const [err, setErr] = useState("");
  const list = useQuery({ queryKey: ["discovery-keywords", orgId], queryFn: () => api.get<{ data: { id: string; word: string; label: string }[]; kinds: { code: string; label: string }[] }>(`/organizations/${orgId}/discovery/keywords`) });
  const done = () => qc.invalidateQueries({ queryKey: ["discovery-keywords", orgId] });
  const add = useMutation({ mutationFn: () => api.post(`/organizations/${orgId}/discovery/keywords`, { word, kind }), onSuccess: async () => { setWord(""); setErr(""); await done(); }, onError: (e) => setErr(errorText(e)) });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`/organizations/${orgId}/discovery/keywords/${id}`), onSuccess: done, onError: (e) => setErr(errorText(e)) });
  return (
    <div className="flex flex-col gap-6">
    <AlertSettings orgId={orgId} manage={manage} />
    <Section title="Your own words" description="Teach ANTIMORA the names your team uses for columns. A column whose name contains one of these words is treated as that kind of data from the next scan on.">
      {manage && (
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <TextField label="Word in the column name" value={word} onChange={(e) => setWord(e.target.value)} placeholder="guardian phone" maxLength={40} />
          <SelectField label="Means" value={kind} onChange={(e) => setKind(e.target.value)}>{list.data?.kinds.map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}</SelectField>
          <Button type="submit" disabled={word.trim().length < 2 || add.isPending}>Add</Button>
        </form>
      )}
      {err && <Notice tone="error">{err}</Notice>}
      {list.data && !list.data.data.length && <p className="text-sm text-muted">No words added. ANTIMORA already knows common names like email, mobile, aadhaar, dob and diagnosis.</p>}
      {!!list.data?.data.length && (
        <Table head={["Word", "Means", ""]} caption="Your words">
          {list.data.data.map((w) => <tr key={w.id}><td>{w.word}</td><td>{w.label}</td><td className="text-right">{manage && <Button variant="quiet" onClick={() => remove.mutate(w.id)}>Remove</Button>}</td></tr>)}
        </Table>
      )}
    </Section>
    </div>
  );
}
