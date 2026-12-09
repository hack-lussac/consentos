import { isPublicIpAddress } from "./webhook-ip.js";

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpsRequest } from "node:https";
import { createHmac, randomUUID } from "node:crypto";
import type { LookupFunction } from "node:net";

async function resolvePublic(hostname: string) {
  const normalizedHostname =
    hostname.startsWith("[") && hostname.endsWith("]")
      ? hostname.slice(1, -1)
      : hostname;

  const family = isIP(normalizedHostname);

  if (family) {
    if (!isPublicIpAddress(normalizedHostname)) {
      throw new Error("Webhook destination resolves to a non-public IP address.");
    }

    return [{ address: normalizedHostname, family }];
  }

  const addresses = await lookup(normalizedHostname, {
    all: true,
    verbatim: true,
  });

  if (
    !addresses.length ||
    addresses.some(address => !isPublicIpAddress(address.address))
  ) {
    throw new Error("Webhook destination resolves to a non-public IP address.");
  }

  return addresses;
}

/** Sends one signed HTTPS request. Redirects are intentionally not followed. */
export async function sendSignedWebhook(input: { url: string; secret: string; eventId: string; eventType: string; payload: unknown }): Promise<{ status: number; response: string }> {
  const url = new URL(input.url);
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) throw new Error("Webhook URL must use HTTPS on port 443 without embedded credentials.");
  const addresses = await resolvePublic(url.hostname);
  const selected = addresses[0]!;
  // lookupPinned honours options.all: Node 20+ asks for a list (autoSelectFamily); answering with one
  // address left it undefined ("Invalid IP address: undefined"). Always the pre-checked public address.
  const lookupPinned = ((_host: string, options: unknown, cb: (...args: unknown[]) => void) => {
    const callback = typeof options === "function" ? (options as typeof cb) : cb;
    const all = typeof options === "object" && options !== null && (options as { all?: boolean }).all;
    if (all) callback(null, [{ address: selected.address, family: selected.family }]);
    else callback(null, selected.address, selected.family);
  }) as unknown as LookupFunction;
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const body = JSON.stringify({ id: input.eventId, type: input.eventType, created_at: new Date().toISOString(), data: input.payload });
  const signature = createHmac("sha256", input.secret).update(`${timestamp}.${body}`).digest("hex");
  const requestId = randomUUID();
  return new Promise((resolve, reject) => {
    const req = httpsRequest(url, { method: "POST", lookup: lookupPinned, servername: url.hostname, timeout: 8000, headers: {
      "content-type": "application/json", "content-length": Buffer.byteLength(body),
      "user-agent": "ANTIMORA-Webhooks/1.0", "x-consentos-event": input.eventType,
      "x-consentos-delivery": input.eventId, "x-consentos-timestamp": timestamp,
      "x-consentos-signature": `v1=${signature}`, "x-request-id": requestId,
      // Same values under the product name; receivers may check either pair.
      "x-antimora-event": input.eventType, "x-antimora-delivery": input.eventId, "x-antimora-timestamp": timestamp, "x-antimora-signature": `v1=${signature}`,
    } }, res => {
      let response = "";
      let responseBytes = 0;
      let tooLarge = false;

      res.setEncoding("utf8");
      res.on("error", reject);

      res.on("data", (chunk: string) => {
        if (tooLarge) return;

        responseBytes += Buffer.byteLength(chunk, "utf8");

        if (responseBytes > 4096) {
          tooLarge = true;
          req.destroy(new Error("Webhook response exceeded 4KB."));
          return;
        }

        response += chunk;
      });

      res.on("end", () => {
        if (!tooLarge) {
          resolve({ status: res.statusCode ?? 0, response });
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error("Webhook request timed out.")));
    req.on("error", reject); req.end(body);
  });
}
