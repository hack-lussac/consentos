import { describe, expect, it } from "vitest";
import { buildRequest, checkTarget, describeEvent } from "../../src/modules/integrations/chat-format.js";

const base = { config: {}, secret: "s3cret", eventId: "d1", eventType: "privacy_request.created", timestamp: "1700000000", requestId: "r1" };

describe("chat and ticket formats", () => {
  it("slack gets a text message with no personal data", () => {
    const r = buildRequest({ ...base, format: "slack", payload: { requestId: "abcdef12-0000", type: "ERASURE", email: "a@b.com", name: "Asha" } });
    const b = JSON.parse(r.body);
    expect(b.text).toContain("New privacy request");
    expect(b.text).toContain("ABCDEF12");
    expect(r.body).not.toContain("a@b.com");
    expect(r.body).not.toContain("Asha");
  });
  it("teams gets an adaptive card", () => {
    const b = JSON.parse(buildRequest({ ...base, format: "teams", payload: {} }).body);
    expect(b.attachments[0].content.type).toBe("AdaptiveCard");
  });
  it("jira gets an issue and basic auth", () => {
    const r = buildRequest({ ...base, format: "jira", secret: "me@x.com:tok", config: { projectKey: "PRIV", issueType: "Task" }, payload: {} });
    expect(JSON.parse(r.body).fields.project.key).toBe("PRIV");
    expect(r.headers.authorization).toBe(`Basic ${Buffer.from("me@x.com:tok").toString("base64")}`);
  });
  it("signed keeps the old body and signature", () => {
    const r = buildRequest({ ...base, format: "signed", payload: { a: 1 }, now: new Date("2026-01-01T00:00:00Z") });
    expect(JSON.parse(r.body)).toMatchObject({ id: "d1", type: "privacy_request.created", data: { a: 1 } });
    expect(r.headers["x-antimora-signature"]).toMatch(/^v1=[0-9a-f]{64}$/);
  });
  it("only accepts the right hosts", () => {
    expect(checkTarget("slack", new URL("https://hooks.slack.com/services/T/B/x"), {})).toBeNull();
    expect(checkTarget("slack", new URL("https://evil.com/x"), {})).not.toBeNull();
    expect(checkTarget("teams", new URL("https://x.logic.azure.com/workflows/1"), {})).toBeNull();
    expect(checkTarget("teams", new URL("https://logic.azure.com.evil.com/"), {})).not.toBeNull();
    expect(checkTarget("jira", new URL("https://acme.atlassian.net/rest/api/3/issue"), { projectKey: "PRIV" })).toBeNull();
    expect(checkTarget("jira", new URL("https://acme.atlassian.net/rest/api/3/issue"), { projectKey: "" })).not.toBeNull();
    expect(checkTarget("jira", new URL("https://acme.atlassian.net.evil.com/rest/api/3/issue"), { projectKey: "PRIV" })).not.toBeNull();
  });
  it("unknown events still read sensibly", () => {
    expect(describeEvent("x.y", null).title).toContain("x.y");
  });
});
