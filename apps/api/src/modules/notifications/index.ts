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
  | { template: "account_exists"; to: string; data: { name: string; loginLink?: string; resetLink: string } }
  | { template: "password_reset"; to: string; data: { name: string; link: string } }
  | { template: "password_changed"; to: string; data: { name: string } }
  | {
      template: "security_alert";
      to: string;
      data: { name: string; reason: "refresh_token_reuse" | "account_locked" };
    }
  | { template: "privacy_deadline_reminder"; to: string; data: { name: string; requestId: string; requestType: string; subjectName: string; dueAt: string } }
  | { template: "dsr_subject_notice"; to: string; data: { name: string; orgName: string; kind: string; body: string } }
  | { template: "dsr_portal_invite"; to: string; data: { name: string; orgName: string; link: string; expiresAt: string } }
  | { template: "dsr_portal_code"; to: string; data: { name: string; orgName: string; code: string; expiresAt: string } }
  | { template: "dsr_staff_alert"; to: string; data: { name: string; orgName: string; event: string; requestId: string; link: string } }
  | { template: "cookie_scan_alert"; to: string; data: { name: string; orgName: string; websiteName: string; severity: string; summary: string; newViolations: string; added: string; link: string } }
  | { template: "privacy_request_attention"; to: string; data: { name: string; orgName: string; requestId: string; requestType: string; reason: "overdue" | "unassigned" | "stalled"; dueAt: string | null; waitingSince: string; link: string } }
  | { template: "breach_deadline"; to: string; data: { name: string; orgName: string; reference: string; title: string; deadline: string; dueAt: string; overdue: boolean; link: string } }
  | { template: "breach_notice"; to: string; data: { name: string; orgName: string; subject: string; body: string; attachments?: EmailAttachment[] } }
  | { template: "dpdp_notice"; to: string; data: { name: string; orgName: string; subject: string; body: string } };

/** A file sent with an email. `contentBase64` is the file itself, base64 encoded. */
export interface EmailAttachment { filename: string; contentBase64: string }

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
    if (m.template === "dpdp_notice") process.stderr.write(`[dev email] dpdp_notice -> ${m.to}: ${m.data.subject}\n`);
    if (m.template === "breach_notice") process.stderr.write(`[dev email] breach_notice -> ${m.to}: ${m.data.subject}\n`);
    if (m.template === "dsr_portal_code") process.stderr.write(`[dev email] ${m.template} -> ${m.to}: ${m.data.code}\n`);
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
  let subject = "ANTIMORA notification";
  let content = "You have a new notification from ANTIMORA.";
  let heading = "ANTIMORA";
  let footer = "This is an automated message from ANTIMORA.";
  if (message.template === "dsr_subject_notice") {
    const KIND: Record<string, string> = { STATUS_UPDATE: "Update on your request", SUBJECT_MESSAGE: "Message about your request", INFO_REQUEST: "More information needed for your request", COMPLETION_NOTICE: "Your request has been completed", REJECTION_NOTICE: "Decision on your request", EXTENSION_NOTICE: "Your request deadline has been extended" };
    subject = `${message.data.orgName}: ${KIND[message.data.kind] ?? "Update on your privacy request"}`;
    content = `Hello ${name},\n\n${message.data.body}\n\n${message.data.orgName}`;
  } else if (message.template === "dsr_portal_invite") {
    subject = `${message.data.orgName}: access your privacy request`;
    content = `Hello ${name}, use this link to view and respond to your privacy request with ${message.data.orgName}: ${message.data.link} . The link expires on ${message.data.expiresAt.slice(0, 10)}. You will be asked for a one-time code sent to this address. If you did not make a request, ignore this email.`;
  } else if (message.template === "dsr_portal_code") {
    subject = `${message.data.code} is your ${message.data.orgName} request portal code`;
    content = `Hello ${name}, your one-time code is ${message.data.code}. It expires in 10 minutes. Never share this code. If you did not try to sign in, ignore this email.`;
  } else if (message.template === "dsr_staff_alert") {
    subject = `ANTIMORA DSR: ${message.data.event}`;
    content = `Hello ${name}, ${message.data.event} (${message.data.orgName}, request ${message.data.requestId}).${message.data.link ? ` Open: ${message.data.link}` : ""}`;
  } else if (message.template === "cookie_scan_alert") {
    const d = message.data;
    subject = `${d.severity === "HIGH" ? "Action needed" : "Cookie changes"}: ${d.websiteName} (${d.orgName})`;
    content = `Hello ${name},\n\nThe scheduled cookie scan of ${d.websiteName} found: ${d.summary}.` +
      (d.newViolations ? `\n\nSet before the visitor gave consent: ${d.newViolations}. These must only be set after consent.` : "") +
      (d.added ? `\n\nNew cookies: ${d.added}.` : "") +
      `\n\nReview them in ANTIMORA Cookie Management: ${d.link}`;
  } else if (message.template === "privacy_request_attention") {
    const d = message.data;
    const type = d.requestType.toLowerCase().replace(/_/g, " ");
    if (d.reason === "overdue") {
      subject = `Overdue privacy request (${type}) – ${d.orgName}`;
      content = `Hello ${name},\n\nPrivacy request ${d.requestId} (${type}) was due on ${d.dueAt?.slice(0, 10)} and is still open. Please complete it or record an approved extension.`;
    } else if (d.reason === "unassigned") {
      subject = `Unassigned privacy request due soon (${type}) – ${d.orgName}`;
      content = `Hello ${name},\n\nPrivacy request ${d.requestId} (${type}) is due on ${d.dueAt?.slice(0, 10)} and nobody is assigned to it. Please assign an owner.`;
    } else {
      subject = `Privacy request waiting for action (${type}) – ${d.orgName}`;
      content = `Hello ${name},\n\nPrivacy request ${d.requestId} (${type}) has been waiting since ${d.waitingSince.slice(0, 10)} without identity verification or a workflow. Response deadlines usually run from receipt, so please verify the requester and start the workflow.`;
    }
    if (d.link) content += `\n\nOpen: ${d.link}`;
  } else if (message.template === "breach_deadline") {
    const d = message.data;
    subject = `${d.overdue ? "Overdue" : "Due soon"}: ${d.deadline} for breach ${d.reference} – ${d.orgName}`;
    content = `Hello ${name},\n\n${d.deadline} for breach ${d.reference} (${d.title}) ${d.overdue ? "was due" : "is due"} on ${d.dueAt.slice(0, 16).replace("T", " ")} UTC. Send it, or record an approved extension, in ANTIMORA.${d.link ? `\n\nOpen: ${d.link}` : ""}`;
  } else if (message.template === "dpdp_notice") {
    const d = message.data;
    subject = d.subject;
    heading = d.orgName;
    footer = `Sent by ${d.orgName}.`;
    content = `${d.name ? `Dear ${d.name},\n\n` : ""}${d.body}`;
  } else if (message.template === "breach_notice") {
    const d = message.data;
    subject = d.subject;
    heading = d.orgName;
    footer = `Sent by ${d.orgName}.`;
    content = `${d.name ? `Dear ${d.name},\n\n` : ""}${d.body}`;
  } else if (message.template === "privacy_deadline_reminder") {
    subject = `Privacy request deadline reminder – ${message.data.requestType}`;
    content = `Hello ${name}, privacy request ${message.data.requestId} for ${message.data.subjectName} is due at ${message.data.dueAt}. Please review it in ANTIMORA.`;
  } else if (message.template === "organization_invitation") {
    subject = `Invitation to ${message.data.orgName}`;
    content = `Hello ${name}, ${message.data.inviterName} invited you to ${message.data.orgName} as ${message.data.roleName}. Open: ${message.data.link}`;
  } else if (message.template === "verify_email") {
    subject = "Verify your ANTIMORA email"; content = `Hello ${name}, verify your email: ${message.data.link}`;
  } else if (message.template === "password_reset") {
    subject = "Reset your ANTIMORA password"; content = `Hello ${name}, reset your password: ${message.data.link}`;
  } else if (message.template === "account_exists") {
    subject = "You already have an ANTIMORA account";
    content = `Hello ${name}, someone (probably you) tried to create a new ANTIMORA account with this email address, but you already have one, so nothing was changed.\n\n${message.data.loginLink ? `Sign in with your existing password: ${message.data.loginLink}\n\n` : ""}Forgot your password? Choose a new one here: ${message.data.resetLink}\n\nIf this wasn't you, you can ignore this email.`;
  } else if (message.template === "password_changed") {
    subject = "Your ANTIMORA password was changed"; content = `Hello ${name}, your password was changed. Contact your administrator if this was not you.`;
  } else if (message.template === "mfa_enabled") {
    subject = "Multi-factor authentication enabled"; content = `Hello ${name}, multi-factor authentication was enabled for your account.`;
  } else if (message.template === "mfa_disabled") {
    subject = "Multi-factor authentication disabled"; content = `Hello ${name}, multi-factor authentication was disabled for your account.`;
  } else if (message.template === "recovery_codes_regenerated") {
    subject = "Recovery codes regenerated"; content = `Hello ${name}, your recovery codes were regenerated.`;
  } else if (message.template === "security_alert") {
    subject = "ANTIMORA security alert"; content = `Hello ${name}, a security event occurred: ${message.data.reason}. If this was not you, secure your account immediately.`;
  }
  const safe = escapeHtml(content);
  return { subject, text: content, html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#172033"><h2>${escapeHtml(heading)}</h2><p style="white-space:pre-wrap">${safe}</p><p style="color:#64748b;font-size:12px">${escapeHtml(footer)}</p></div>` };
}

/** Resend HTTP email transport; no SMTP library is required. API key is server-side only. */
export class ResendEmailSender implements EmailSender {
  constructor(private readonly from: string, private readonly apiKey: string) {
    if (!apiKey) throw new Error("RESEND_API_KEY is required for the Resend email transport.");
  }
  async send(message: EmailMessage): Promise<void> {
    const rendered = renderEmail(message);
    const files = message.template === "breach_notice" ? message.data.attachments ?? [] : [];
    // A Brevo API key (xkeysib-...) sends through Brevo's HTTPS API instead: free plan, any recipient, from a single
    // verified sender address (no own domain needed). Same settings: RESEND_API_KEY holds the key, EMAIL_FROM the sender.
    if (this.apiKey.startsWith("xkeysib-")) {
      const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(this.from);
      const sender = m ? { name: m[1] || "ANTIMORA", email: m[2] } : { name: "ANTIMORA", email: this.from.trim() };
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST", signal: AbortSignal.timeout(files.length ? 30000 : 10000),
        headers: { "api-key": this.apiKey, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ sender, to: [{ email: message.to }], subject: rendered.subject, htmlContent: rendered.html, textContent: rendered.text,
          ...(files.length ? { attachment: files.map((f) => ({ name: f.filename, content: f.contentBase64 })) } : {}) }),
      });
      if (!res.ok) throw new Error(`Email provider rejected delivery (HTTP ${res.status}).`);
      return;
    }
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST", signal: AbortSignal.timeout(files.length ? 30000 : 10000),
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: this.from, to: [message.to], subject: rendered.subject, html: rendered.html, text: rendered.text,
        ...(files.length ? { attachments: files.map((f) => ({ filename: f.filename, content: f.contentBase64 })) } : {}) }),
    });
    if (!response.ok) throw new Error(`Email provider rejected delivery (HTTP ${response.status}).`);
  }
}
