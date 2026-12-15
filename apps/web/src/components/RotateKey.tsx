import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../lib/api";
import { Button, Notice } from "./ui";

/**
 * Replaces a website's public key. Use it when the key has leaked or was pasted somewhere it should not be.
 * The old snippet stops working straight away, so the new snippet has to go on the site.
 */
export function RotateKey({ orgId, websiteId, name }: { orgId: string; websiteId: string; name: string }) {
  const qc = useQueryClient();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const rotate = async () => {
    setBusy(true); setErr(null);
    try {
      await api.post(`/organizations/${orgId}/websites/${websiteId}/rotate-key`, {});
      await qc.invalidateQueries({ queryKey: ["install-status", orgId] });
      await qc.invalidateQueries({ queryKey: ["websites", orgId] });
      setAsk(false); setDone(true);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not replace the key. Try again.");
    } finally { setBusy(false); }
  };

  return (
    <div className="mt-4 rounded-lg border border-rule p-4 text-sm">
      <h3 className="font-semibold">Replace the website key</h3>
      <p className="mt-1 text-muted">Do this if the key in the snippet was shared by mistake. The old snippet on {name} stops saving choices at once, so paste the new snippet shown above straight after.</p>
      {done && <div className="mt-3"><Notice tone="success">The key was replaced. Copy the new snippet above into the site.</Notice></div>}
      {err && <div className="mt-3"><Notice tone="error">{err}</Notice></div>}
      {!ask ? (
        <div className="mt-3"><Button variant="secondary" onClick={() => { setAsk(true); setDone(false); }}>Replace key</Button></div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="danger" disabled={busy} onClick={() => void rotate()}>{busy ? "Replacing…" : "Yes, replace the key"}</Button>
          <Button variant="secondary" disabled={busy} onClick={() => setAsk(false)}>Cancel</Button>
        </div>
      )}
    </div>
  );
}
