import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SubjectPortalPage } from "../../pages/portal";
import { label, remaining, slaTone } from "./api";
import { RequestWorkspace } from "./RequestWorkspace";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const ORG = "0190f0a0-0000-7000-8000-000000000001";
const REQ = "0190f0a0-0000-7000-8000-000000000002";
const INVITE = `${ORG}.${"a".repeat(43)}`;

afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

describe("DSR display helpers", () => {
  it("formats SLA remaining time and tones", () => {
    expect(remaining(3 * 86_400_000)).toBe("3 days left");
    expect(remaining(-86_400_000)).toBe("1 day overdue");
    expect(remaining(2 * 3_600_000)).toBe("2 hours left");
    expect(slaTone("BREACHED")).toBe("danger");
    expect(slaTone("AT_RISK")).toBe("caution");
    expect(label("PENDING_APPROVAL")).toBe("Pending approval");
  });
});

describe("subject portal", () => {
  beforeEach(() => window.history.replaceState(null, "", `/portal#token=${INVITE}`));

  it("removes the invite from the address bar, signs in with a code, never uses web storage or cookies", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/start")) return json(201, { challenge: `${ORG}.${"b".repeat(43)}`, expiresAt: new Date().toISOString() });
      if (url.endsWith("/verify")) {
        const body = JSON.parse(String(init?.body)) as { code: string };
        return body.code === "123456" ? json(200, { session: `${ORG}.${"c".repeat(43)}` })
          : json(401, { error: { code: "INVALID_CODE", message: "That code is not correct.", details: { attemptsRemaining: 4 } } });
      }
      if (url.endsWith("/me")) return json(200, {
        organizationName: "Acme", request: { type: "ACCESS", receivedAt: new Date().toISOString(), status: "IN_PROGRESS" },
        workflow: { stage: "FULFILLMENT", dueAt: new Date().toISOString(), completed: false }, identityVerification: "VERIFIED",
        messages: [{ id: "m1", from: "ORGANIZATION", kind: "STATUS_UPDATE", body: "We are working on it.", sentAt: new Date().toISOString() }],
        downloads: [], canReply: true,
      });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<SubjectPortalPage />);
    expect(window.location.hash).toBe("");
    await user.click(screen.getByRole("button", { name: "Email me a code" }));
    await user.type(await screen.findByLabelText("6-digit code"), "000000");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText(/4 attempt\(s\) left/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText("6-digit code"));
    await user.type(screen.getByLabelText("6-digit code"), "123456");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("We are working on it.")).toBeInTheDocument();
    expect(screen.getByText("Preparing the response")).toBeInTheDocument();
    const meCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/me"))!;
    expect((meCall[1]!.headers as Record<string, string>).Authorization).toMatch(/^Bearer /);
    for (const [, init] of fetchMock.mock.calls) expect(init!.credentials).toBe("omit");
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it("explains how to get access when opened without a link", () => {
    window.history.replaceState(null, "", "/portal");
    render(<SubjectPortalPage />);
    expect(screen.getByText(/Open this page from the link/)).toBeInTheDocument();
  });
});

const workspace = {
  workflow: { id: "w1", requestId: REQ, stage: "PENDING_APPROVAL", version: 3, dueAt: "2026-12-01T00:00:00Z", originalDueAt: "2026-12-01T00:00:00Z", slaStartedAt: "2026-11-01T00:00:00Z", pausedAt: null, completedAt: null, slaStatus: "ON_TRACK", escalationLevel: 0, separationOfDutiesRequired: true, closedReason: null },
  sla: { status: "ON_TRACK", remainingMs: 5 * 86_400_000, elapsedPct: 40, overdueMs: 0, policy: { id: "p", name: "Access 30", responseDays: 30, dayType: "CALENDAR", allowClockPause: true, maxExtensions: 1, maxExtensionDays: 30 } },
  allowedNextStages: [],
  readiness: { openDiscoveryTasks: 0, openFulfillmentTasks: 0, discoveryRecordCount: 1, fulfillmentStatus: "VERIFIED", approvedFinalResponse: false, subjectNotifiedOfOutcome: false },
  tasks: [], discoveries: [], extensions: [], escalations: [], fulfillment: null, evidenceCount: 0,
  approvals: [{ id: "a1", requestId: REQ, stage: "FINAL_RESPONSE", status: "PENDING", requestedById: "me", assignedApproverId: null, decidedById: null, decisionNote: null, rejectionReason: null, requestedAt: "2026-11-05T00:00:00Z", decidedAt: null, subjectEntityId: null }],
};

describe("request workspace", () => {
  it("renders live SLA and readiness, and offers no decision buttons without approval permission", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith(`/dsrs/${REQ}/workflow`)) return json(200, workspace);
      if (url.endsWith("/dsr-workflow/members")) return json(200, { data: [] });
      return json(200, []);
    }));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const row = { id: REQ, type: "ACCESS", status: "IN_PROGRESS", subjectName: "Sam Subject", subjectEmail: "sam@example.invalid", jurisdiction: null, dueAt: null, assignedTo: null, createdAt: "2026-11-01T00:00:00Z", identityVerificationRequired: true, workflowStage: "PENDING_APPROVAL", slaStatus: "ON_TRACK", workflowDueAt: null, escalationLevel: 0, identityDecision: "VERIFIED" };
    const can = (p: string) => p !== "dsr:approve";
    const user = userEvent.setup();
    render(<QueryClientProvider client={qc}><RequestWorkspace orgId={ORG} request={row} can={can} onClose={() => undefined} /></QueryClientProvider>);
    expect(await screen.findByText("5 days left")).toBeInTheDocument();
    expect(screen.getByText("Fulfillment reviewer-verified")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Approvals" }));
    await waitFor(() => expect(screen.getByText("Pending")).toBeInTheDocument());
    expect(screen.getAllByText("Final response").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });
});
