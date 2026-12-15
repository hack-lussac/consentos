import { createHmac } from "node:crypto";

export const HOOK_FORMATS = ["signed", "slack", "teams", "jira"] as const;
export type HookFormat = (typeof HOOK_FORMATS)[number];

const short = (v: unknown) => (typeof v === "string" ? v.slice(0, 8).toUpperCase() : "");
const word = (v: unknown) => (typeof v === "string" ? v.replace(/_/g, " ").toLowerCase() : "");

/**
 * A readable title and line for an event. Only ids, types, statuses and versions are used: no names, emails or
 * visitor IDs ever leave ANTIMORA through a chat or ticket message.
 */
export function describeEvent(type: string, payload: unknown): { title: string; text: string } {
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  switch (type) {
    case "privacy_request.created":
      return { title: "New privacy request", text: `A ${word(p.type) || "privacy"} request was received (reference ${short(p.requestId)}). Open ANTIMORA > Privacy requests to start it.` };
    case "privacy_request.updated":
      return { title: "Privacy request updated", text: `Request ${short(p.requestId)} is now ${word(p.status) || "updated"}.` };
    case "breach.created":
      return { title: "Data breach logged", text: "A breach was logged. The notification clock may be running: open ANTIMORA > Data breaches." };
    case "breach.updated":
      return { title: "Data breach updated", text: "A breach record changed. Open ANTIMORA > Data breaches." };
    case "breach.notified":
      return { title: "Breach notification sent", text: "A breach notification was recorded as sent." };
    case "banner.published":
      return { title: "Cookie banner published", text: `Version ${typeof p.version === "number" ? p.version : "?"} of the cookie banner is live.` };
    case "consent.withdrawn":
      return { title: "Consent withdrawn", text: "A visitor withdrew consent." };
    case "dpdp.erasure_due":
      return { title: "Erasure due", text: "Data reached the end of its retention period and is due for erasure." };
    case "dpdp.guardian_consent":
      return { title: "Parental consent update", text: "A parent or guardian consent request changed." };
    case "consentos.test":
      return { title: "ANTIMORA test message", text: "This is a test. If you can read it, alerts are connected." };
    default:
      return { title: `ANTIMORA: ${type}`, text: "An event happened in ANTIMORA." };
  }
}

export interface BuildInput {
  format: HookFormat;
  config: Record<string, unknown>;
  /** signed: the signing secret. jira: "email:api-token". Unused for chat. */
  secret: string;
  eventId: string;
  eventType: string;
  payload: unknown;
  timestamp: string;
  requestId: string;
  now?: Date;
}

/** The body and headers of one delivery, by format. */
export function buildRequest(i: BuildInput): { body: string; headers: Record<string, string> } {
  const { title, text } = describeEvent(i.eventType, i.payload);
  const base = { "content-type": "application/json", "user-agent": "ANTIMORA-Webhooks/1.0", "x-request-id": i.requestId };
  if (i.format === "slack") {
    return { body: JSON.stringify({ text: `*${title}*\n${text}` }), headers: base };
  }
  if (i.format === "teams") {
    // Microsoft Teams "Workflows" webhook: a message carrying an Adaptive Card.
    const card = {
      type: "message",
      attachments: [{
        contentType: "application/vnd.microsoft.card.adaptive", contentUrl: null,
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.4",
          body: [{ type: "TextBlock", text: title, weight: "Bolder", size: "Medium", wrap: true }, { type: "TextBlock", text, wrap: true }],
        },
      }],
    };
    return { body: JSON.stringify(card), headers: base };
  }
  if (i.format === "jira") {
    const project = String(i.config.projectKey ?? "");
    const issueType = String(i.config.issueType ?? "Task");
    const body = {
      fields: {
        project: { key: project }, issuetype: { name: issueType }, summary: `${title} (ANTIMORA)`.slice(0, 250),
        description: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] },
        labels: ["antimora"],
      },
    };
    return { body: JSON.stringify(body), headers: { ...base, authorization: `Basic ${Buffer.from(i.secret).toString("base64")}`, accept: "application/json" } };
  }
  const body = JSON.stringify({ id: i.eventId, type: i.eventType, created_at: (i.now ?? new Date()).toISOString(), data: i.payload });
  const signature = createHmac("sha256", i.secret).update(`${i.timestamp}.${body}`).digest("hex");
  return {
    body,
    headers: {
      ...base,
      "x-consentos-event": i.eventType, "x-consentos-delivery": i.eventId, "x-consentos-timestamp": i.timestamp, "x-consentos-signature": `v1=${signature}`,
      // Same values under the product name; receivers may check either pair.
      "x-antimora-event": i.eventType, "x-antimora-delivery": i.eventId, "x-antimora-timestamp": i.timestamp, "x-antimora-signature": `v1=${signature}`,
    },
  };
}

/** Where each format may be sent. Chat links must point at the chat service itself. */
export function checkTarget(format: HookFormat, url: URL, config: Record<string, unknown>): string | null {
  const h = url.hostname.toLowerCase();
  if (format === "slack" && h !== "hooks.slack.com") return "A Slack webhook address starts with https://hooks.slack.com/services/.";
  if (format === "teams" && !/(\.webhook\.office\.com|\.logic\.azure\.com|\.api\.powerplatform\.com|\.environment\.api\.powerplatform\.com|\.powerplatform\.com)$/.test(h)) {
    return "Use the address of a Teams Workflows webhook (it contains logic.azure.com or powerplatform.com).";
  }
  if (format === "jira") {
    if (!/^[a-z0-9-]+\.atlassian\.net$/.test(h) || url.pathname !== "/rest/api/3/issue") return "Use your Jira site, like acme.atlassian.net.";
    if (!/^[A-Z][A-Z0-9_]{1,9}$/.test(String(config.projectKey ?? ""))) return "Enter the Jira project key, like PRIV.";
  }
  return null;
}
