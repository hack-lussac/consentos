import { useQuery } from "@tanstack/react-query";
import { Badge, Notice } from "./ui";
import { api } from "../lib/api";

type S = { configured: boolean; connected: boolean; required: boolean; version: string; error: string };

/** Shows whether uploaded files are checked by a real antivirus, so nobody assumes they are. */
export function ScannerStatus({ orgId }: { orgId: string }) {
  const q = useQuery({ queryKey: ["upload-scanner", orgId], queryFn: () => api.get<S>(`/organizations/${orgId}/vendor-risk/scanner`), refetchInterval: 60_000 });
  const s = q.data;
  if (!s) return null;
  const tone = s.connected ? "good" : s.configured ? "danger" : "caution";
  const word = s.connected ? "Antivirus on" : s.configured ? "Antivirus not reachable" : "Antivirus not connected";
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-rule p-4">
      <div className="flex flex-wrap items-center gap-2"><b>Scanning uploaded files</b><Badge tone={tone}>{word}</Badge></div>
      {s.connected && <p className="text-sm text-muted">Files uploaded as vendor evidence, breach evidence, request evidence and records are scanned with {s.version || "ClamAV"} and by built-in checks. {s.required ? "A file is refused if the scanner is down." : "If the scanner goes down, files are accepted after the built-in checks only."}</p>}
      {!s.connected && s.configured && <Notice tone="error">{s.error || "The scanner could not be reached."} {s.required ? "Uploads are being refused until it is back." : "Files are being accepted after the built-in checks only."}</Notice>}
      {!s.configured && <p className="text-sm text-muted">Files get built-in checks for macros, scripts and hidden programs, but no virus scan. To turn on a real antivirus, run ClamAV and set <code>CLAMAV_HOST</code> on the API server. Steps are in <code>deploy/ANTIVIRUS.md</code>.</p>}
    </div>
  );
}
