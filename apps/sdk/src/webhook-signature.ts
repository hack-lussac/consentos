export type WebhookSignatureInput = { timestamp: string; signature: string; secret: string; rawBody: string | Uint8Array; toleranceSeconds?: number; now?: number };
/** Verify X-ConsentOS-Signature against the exact raw request body; reject stale timestamps. */
export async function verifyWebhookSignature(input: WebhookSignatureInput): Promise<boolean> {
  const timestamp = Number(input.timestamp);
  const now = input.now ?? Math.floor(Date.now() / 1000);
  if (!Number.isInteger(timestamp) || Math.abs(now - timestamp) > (input.toleranceSeconds ?? 300)) return false;
  const supplied = input.signature.replace(/^v1=/, "");
  if (!/^[a-f0-9]{64}$/i.test(supplied)) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(input.secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const body = typeof input.rawBody === "string" ? encoder.encode(input.rawBody) : input.rawBody;
  const prefix = encoder.encode(`${input.timestamp}.`);
  const signed = new Uint8Array(prefix.length + body.length); signed.set(prefix); signed.set(body, prefix.length);
  const actual = Uint8Array.from(supplied.match(/.{2}/g) ?? [], part => Number.parseInt(part, 16));
  return crypto.subtle.verify("HMAC", key, actual, signed);
}

