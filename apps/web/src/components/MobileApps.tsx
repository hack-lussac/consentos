import { useState } from "react";

type Install = { loaderUrl: string };

/** Registers Android and iOS apps for a website and shows how to add the SDK. Apps are stored as app://<id> addresses. */
export function MobileApps({ install, origins, adding, onAddOrigin }: { install: Install; origins: string[]; adding: boolean; onAddOrigin: (origin: string) => void }) {
  const [id, setId] = useState("");
  const [tab, setTab] = useState<"android" | "ios">("android");
  const valid = /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+){1,8}$/.test(id.trim());
  const apps = origins.filter((o) => o.startsWith("app://"));
  const key = /\/c\/([^/.]+)\.js/.exec(install.loaderUrl)?.[1] ?? "<website key>";
  let apiBase = "https://your-api-address";
  try { apiBase = new URL(install.loaderUrl).origin; } catch { /* keep placeholder */ }

  const android = `// build.gradle: copy Antimora.kt from the SDK zip into your app, then in your Application or first Activity:
Antimora.init(applicationContext, "${apiBase}", "${key}")
Antimora.load { result ->
    result.onSuccess { purposes ->
        if (!Antimora.hasChoice()) { /* show your consent screen, then: */ Antimora.acceptAll { } }
    }
}
if (Antimora.isGranted("analytics")) startAnalytics()`;
  const ios = `// Xcode: File > Add Package Dependencies > Add Local... > choose the "ios" folder from the SDK zip. Then:
import AntimoraConsent

Antimora.configure(apiBase: "${apiBase}", websiteKey: "${key}")
Antimora.load { result in
    if case .success = result, !Antimora.hasChoice { /* show your consent screen, then: */ Antimora.acceptAll { _ in } }
}
if Antimora.isGranted("analytics") { startAnalytics() }`;

  return (
    <div className="mt-4 rounded-lg border border-rule p-4">
      <h3 className="font-semibold">Mobile apps</h3>
      <p className="mt-1 text-sm text-muted">
        Ask for consent inside your Android or iOS app. Choices are saved with the same proof as on the website.{" "}
        <a className="underline" href="/downloads/antimora-mobile-sdk.zip" download>Download the SDK</a>.
      </p>
      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(e) => { e.preventDefault(); if (valid) { onAddOrigin(`app://${id.trim()}`); setId(""); } }}
      >
        <label className="text-sm">
          Package name or bundle id
          <input className="mt-1 block w-64 rounded-md border border-rule bg-surface px-3 py-2" placeholder="com.acme.shop" value={id} onChange={(e) => setId(e.target.value)} />
        </label>
        <button disabled={!valid || adding} className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Register app</button>
      </form>
      {apps.length > 0 && <p className="mt-2 break-all text-xs text-muted">Registered: {apps.map((a) => a.slice(6)).join(", ")}</p>}
      <div className="mt-3 flex gap-2">
        {(["android", "ios"] as const).map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)} className={`rounded-md border px-3 py-1 text-sm ${tab === t ? "border-notary font-semibold" : "border-rule"}`}>
            {t === "android" ? "Android (Kotlin)" : "iOS (Swift)"}
          </button>
        ))}
      </div>
      <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs text-slate-100"><code>{tab === "android" ? android : ios}</code></pre>
    </div>
  );
}
