import type { Logger } from "pino";

/** Transactional email templates used by Phase 1. Bodies are rendered by the sender. */
export type EmailMessage =
  | {
      template: "organization_invitation";
      to: string;
      data: { orgName: string; inviterName: string; roleName: string; link: string };
    }
  | { template: "mfa_enabled"; to: string; data: { name: string } }
  | { template: "mfa_disabled"; to: string; data: { name: string } }
  | { template: "recovery_codes_regenerated"; to: string; data: { name: string } }
  | { template: "verify_email"; to: string; data: { name: string; link: string } }
  | { template: "account_exists"; to: string; data: { name: string; resetLink: string } }
  | { template: "password_reset"; to: string; data: { name: string; link: string } }
  | { template: "password_changed"; to: string; data: { name: string } }
  | {
      template: "security_alert";
      to: string;
      data: { name: string; reason: "refresh_token_reuse" | "account_locked" };
    }
  | { template: "privacy_deadline_reminder"; to: string; data: { name: string; requestId: string; requestType: string; subjectName: string; dueAt: string } };

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

/**
 * Development transport: logs that an email was sent. Links contain single-use tokens, so they are
 * printed only to stderr in development and never through the structured (shipped) logger.
 * Rejected in production by config validation.
 */
export class ConsoleEmailSender implements EmailSender {
  constructor(private readonly logger: Logger) {}
  async send(m: EmailMessage): Promise<void> {
    this.logger.info({ template: m.template }, "email sent (console transport)");
    const link = "link" in m.data ? m.data.link : "resetLink" in m.data ? m.data.resetLink : undefined;
    if (link) process.stderr.write(`[dev email] ${m.template} -> ${m.to}: ${link}\n`);
  }
}

/** Test transport: keeps messages in memory for assertions. */
export class CapturingEmailSender implements EmailSender {
  readonly sent: EmailMessage[] = [];
  async send(m: EmailMessage): Promise<void> {
    this.sent.push(m);
  }
  lastTo(to: string, template?: EmailMessage["template"]): EmailMessage | undefined {
    return [...this.sent].reverse().find((m) => m.to === to && (!template || m.template === template));
  }
}


function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

function renderEmail(message: EmailMessage): { subject: string; html: string; text: string } {
  const name = "name" in message.data ? message.data.name : "there";
  let subject = "ConsentOS notification";
  let content = "You have a new notification from ConsentOS.";
  if (message.template === "privacy_deadline_reminder") {
    subject = `Privacy request deadline reminder – ${message.data.requestType}`;
    content = `Hello ${name}, privacy request ${message.data.requestId} for ${message.data.subjectName} is due at ${message.data.dueAt}. Please review it in ConsentOS.`;
  } else if (message.template === "organization_invitation") {
    subject = `Invitation to ${message.data.orgName}`;
    content = `Hello ${name}, ${message.data.inviterName} invited you to ${message.data.orgName} as ${message.data.roleName}. Open: ${message.data.link}`;
  } else if (message.template === "verify_email") {
    subject = "Verify your ConsentOS email"; content = `Hello ${name}, verify your email: ${message.data.link}`;
  } else if (message.template === "password_reset") {
    subject = "Reset your ConsentOS password"; content = `Hello ${name}, reset your password: ${message.data.link}`;
  } else if (message.template === "account_exists") {
    subject = "ConsentOS account information"; content = `Hello ${name}, an account already exists. Reset your password: ${message.data.resetLink}`;
  } else if (message.template === "password_changed") {
    subject = "Your ConsentOS password was changed"; content = `Hello ${name}, your password was changed. Contact your administrator if this was not you.`;
  } else if (message.template === "mfa_enabled") {
    subject = "Multi-factor authentication enabled"; content = `Hello ${name}, multi-factor authentication was enabled for your account.`;
  } else if (message.template === "mfa_disabled") {
    subject = "Multi-factor authentication disabled"; content = `Hello ${name}, multi-factor authentication was disabled for your account.`;
  } else if (message.template === "recovery_codes_regenerated") {
    subject = "Recovery codes regenerated"; content = `Hello ${name}, your recovery codes were regenerated.`;
  } else if (message.template === "security_alert") {
    subject = "ConsentOS security alert"; content = `Hello ${name}, a security event occurred: ${message.data.reason}. If this was not you, secure your account immediately.`;
  }
  const safe = escapeHtml(content);
  return { subject, text: content, html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#172033"><h2>ConsentOS</h2><p>${safe}</p><p style="color:#64748b;font-size:12px">This is an automated message from ConsentOS.</p></div>` };
}

/** Resend HTTP email transport; no SMTP library is required. API key is server-side only. */
export class ResendEmailSender implements EmailSender {
  constructor(private readonly from: string, private readonly apiKey: string) {
    if (!apiKey) throw new Error("RESEND_API_KEY is required for the Resend email transport.");
  }
  async send(message: EmailMessage): Promise<void> {
    const rendered = renderEmail(message);
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST", signal: AbortSignal.timeout(10000),
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: this.from, to: [message.to], subject: rendered.subject, html: rendered.html, text: rendered.text }),
    });
    if (!response.ok) throw new Error(`Email provider rejected delivery (HTTP ${response.status}).`);
  }
}
