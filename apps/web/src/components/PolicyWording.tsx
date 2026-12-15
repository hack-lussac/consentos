import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Notice, Section } from "./ui";
import { api } from "../lib/api";

type Text = { markdown: string; html: string; version: number | null; draft: boolean; cookieCount: number };

function download(name: string, mime: string, body: string) {
  const url = URL.createObjectURL(new Blob([body], { type: mime }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
}

/** The readable cookie policy, written from the cookie list: copy it or download it and put it on your website. */
export function PolicyWording({ orgId, websiteId }: { orgId: string; websiteId: string }) {
  const q = useQuery({ queryKey: ["cookie-policy-text", orgId, websiteId], enabled: !!websiteId, queryFn: () => api.get<Text>(`/organizations/${orgId}/websites/${websiteId}/cookie-policy/text`) });
  const [copied, setCopied] = useState("");
  const t = q.data;
  const copy = async (what: "markdown" | "html") => { if (!t) return; try { await navigator.clipboard.writeText(t[what]); setCopied(what === "html" ? "HTML copied." : "Text copied."); } catch { setCopied("Copy isn’t allowed here. Download the file instead."); } };
  return (
    <Section title="Policy wording" description="The cookie policy written out in plain words from your cookie list, ready to put on your website.">
      {q.isLoading && <p className="text-sm text-muted">Writing it…</p>}
      {t && (
        <div className="flex flex-col gap-3 pt-2">
          {t.draft && <Notice tone="warning">This is a draft from your current cookies. Publish a version above first, so the policy visitors read matches what you published.</Notice>}
          {t.cookieCount === 0 && <Notice tone="info">No cookies yet, so the wording says none are used. Scan your website first.</Notice>}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => void copy("markdown")}>Copy text</Button>
            <Button variant="secondary" onClick={() => void copy("html")}>Copy HTML</Button>
            <Button variant="secondary" onClick={() => download(`cookie-policy${t.version ? `-v${t.version}` : "-draft"}.html`, "text/html", `<!doctype html><meta charset="utf-8"><title>Cookie policy</title>\n${t.html}`)}>Download .html</Button>
            <Button variant="secondary" onClick={() => download(`cookie-policy${t.version ? `-v${t.version}` : "-draft"}.md`, "text/markdown", t.markdown)}>Download .md</Button>
          </div>
          {copied && <p role="status" className="text-sm text-muted">{copied}</p>}
          <textarea readOnly aria-label="Cookie policy text" className="h-72 w-full rounded-lg border border-rule bg-paper p-3 font-mono text-xs" value={t.markdown} />
          <p className="text-xs text-muted">This is a starting point. Have a lawyer review it before you rely on it, and add anything specific to your business.</p>
        </div>
      )}
    </Section>
  );
}
