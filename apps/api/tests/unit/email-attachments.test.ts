import { afterEach, describe, expect, it, vi } from "vitest";
import { ResendEmailSender } from "../../src/modules/notifications/index.js";

const msg = { template: "breach_notice" as const, to: "a@example.org", data: { name: "A", orgName: "Org", subject: "S", body: "B", attachments: [{ filename: "r.pdf", contentBase64: "JVBERg==" }] } };
afterEach(() => vi.unstubAllGlobals());

describe("email attachments", () => {
  it("sends attachments to Resend", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 })); vi.stubGlobal("fetch", f);
    await new ResendEmailSender("Antimora <a@example.org>", "re_test_value").send(msg);
    const body = JSON.parse(String((f.mock.calls[0] as unknown as [string, { body: string }])[1].body));
    expect(body.attachments).toEqual([{ filename: "r.pdf", content: "JVBERg==" }]);
  });
  it("sends attachments to Brevo", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 })); vi.stubGlobal("fetch", f);
    await new ResendEmailSender("Antimora <a@example.org>", "xkeysib-test-value").send(msg);
    const body = JSON.parse(String((f.mock.calls[0] as unknown as [string, { body: string }])[1].body));
    expect(body.attachment).toEqual([{ name: "r.pdf", content: "JVBERg==" }]);
  });
  it("sends no attachment field when there are none", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 })); vi.stubGlobal("fetch", f);
    await new ResendEmailSender("Antimora <a@example.org>", "re_test_value").send({ ...msg, data: { ...msg.data, attachments: undefined } });
    expect(JSON.parse(String((f.mock.calls[0] as unknown as [string, { body: string }])[1].body))).not.toHaveProperty("attachments");
  });
});
