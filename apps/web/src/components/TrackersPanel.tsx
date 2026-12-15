import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { Notice } from "./ui";
import { api } from "../lib/api";
import { fmtDateTime } from "../lib/format";

type Tracker = { id: string; kind: "STORAGE" | "PIXEL" | "REQUEST"; name: string; host: string; vendor: string | null; category: string; setBeforeConsent: boolean };
type Scan = { id: string; status: string; mode?: string; startedAt: string; pagesScanned?: number; withdrawalResult?: "WITHDRAWN_OK" | "FAILED" | "NO_CONTROL" | null; withdrawalDetail?: { method?: string | null; cookies?: { name: string; domain: string }[]; trackers?: { name: string; vendor: string }[] } };
const KIND = { STORAGE: "Browser storage", PIXEL: "Tracking pixel", REQUEST: "Script or request" } as const;
const needsConsent = (c: string) => c === "ANALYTICS" || c === "ADVERTISING";

/** Trackers that set no cookie (pixels, scripts, storage), and the result of the last consent-withdrawal test. */
export function TrackersPanel({ orgId, websiteId }: { orgId: string; websiteId: string }) {
  const trackers = useQuery({ queryKey: ["trackers", orgId, websiteId], enabled: !!websiteId, queryFn: () => api.get<{ data: Tracker[] }>(`/organizations/${orgId}/websites/${websiteId}/trackers`) });
  const scans = useQuery({ queryKey: ["tracker-scans", orgId, websiteId], enabled: !!websiteId, queryFn: () => api.get<{ data: Scan[] }>(`/organizations/${orgId}/websites/${websiteId}/cookie-scans`) });
  const rows = trackers.data?.data ?? [];
  const tested = (scans.data?.data ?? []).find((s) => s.status === "COMPLETED" && s.withdrawalResult);
  const d = tested?.withdrawalDetail;
  const left = [...(d?.cookies ?? []).map((c) => c.name), ...(d?.trackers ?? []).map((t) => t.vendor || t.name)];
  if (!rows.length && !tested) return null;
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-rule bg-surface p-5" aria-labelledby="tp-title">
      <div>
        <h2 id="tp-title" className="font-semibold">Consent withdrawal and trackers without cookies</h2>
        <p className="text-sm text-muted">A browser scan accepts your banner, takes consent back, then checks that tracking really stopped. It also lists pixels, scripts and browser storage, which set no cookie.</p>
      </div>
      {tested && (
        tested.withdrawalResult === "WITHDRAWN_OK" ? <Notice tone="success">Withdrawing consent stopped tracking. Tested {fmtDateTime(tested.startedAt)}{d?.method ? ` using ${d.method}` : ""}.</Notice>
        : tested.withdrawalResult === "FAILED" ? <Notice tone="error">Tracking continued after consent was withdrawn: {left.slice(0, 8).join(", ")}{left.length > 8 ? ` and ${left.length - 8} more` : ""}. Tested {fmtDateTime(tested.startedAt)}. Tags that track must stop and clear when consent is withdrawn.</Notice>
        : <Notice tone="warning">Withdrawal couldn’t be tested ({fmtDateTime(tested.startedAt)}): no way to reopen your cookie settings was found. Add a visible “Cookie settings” link so visitors can withdraw as easily as they agreed.</Notice>
      )}
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-rule text-xs text-muted"><th className="py-2 pr-3">Technology</th><th className="py-2 pr-3">Service</th><th className="py-2 pr-3">Group</th><th className="py-2">When it loads</th></tr></thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id} className="border-b border-rule/60">
                  <td className="py-2 pr-3">{KIND[t.kind]}<span className="block text-xs text-muted">{t.kind === "STORAGE" ? t.name : t.host}</span></td>
                  <td className="py-2 pr-3">{t.vendor ?? "-"}</td>
                  <td className="py-2 pr-3">{t.category.charAt(0) + t.category.slice(1).toLowerCase()}</td>
                  <td className="py-2"><span className={clsx("whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold", t.setBeforeConsent && needsConsent(t.category) ? "bg-red-100 text-red-800" : "bg-slate-100 text-slate-700")}>{t.setBeforeConsent ? (needsConsent(t.category) ? "Before consent" : "Before consent (allowed)") : "After consent"}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
