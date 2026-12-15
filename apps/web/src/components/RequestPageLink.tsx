import { useState } from "react";

/** The public "Make a privacy request" page of a website, to link from the privacy policy and the footer. */
export function RequestPageLink({ install }: { install: { loaderUrl: string } }) {
  const [copied, setCopied] = useState(false);
  const key = /\/c\/([^/.]+)\.js/.exec(install.loaderUrl)?.[1];
  if (!key) return null;
  const url = `${window.location.origin}/privacy-request/${key}`;
  return (
    <div className="mt-4 rounded-lg border border-rule p-4">
      <h3 className="font-semibold">Privacy request page</h3>
      <p className="mt-1 text-sm text-muted">
        Visitors can ask to see, correct or delete their data, or make a complaint, in 10 languages. They confirm by email first, then the request appears under Privacy requests.
        Link to it from your privacy policy and footer.
      </p>
      <p className="mt-2 break-all text-sm"><a className="underline" href={url} target="_blank" rel="noreferrer">{url}</a></p>
      <button
        type="button"
        className="mt-2 rounded-md border border-rule px-3 py-1 text-sm hover:bg-rule/40"
        onClick={() => { void navigator.clipboard?.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}
      >
        {copied ? "Copied" : "Copy link"}
      </button>
    </div>
  );
}
