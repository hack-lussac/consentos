import { describe, expect, it, vi } from "vitest";
import { PersonReportService } from "../../src/modules/discovery/person-report.js";
import { ForbiddenError } from "../../src/common/errors.js";

const ctx = { orgId: "o" } as never;
const actor = { userId: "u", requestId: "r", ip: null };
const found = { connectionId: "c", provider: "shopify", providerName: "Shopify", name: "Shop", status: "found", error: null, records: [{ kind: "Customer", id: "1", label: "A B", fields: { email: "a@b.co" } }] };

function make(over: Record<string, unknown> = {}) {
  const connections = {
    accessSubject: vi.fn().mockResolvedValue({ type: "ACCESS", email: "a@b.co" }),
    hasConnections: vi.fn().mockResolvedValue(true),
    find: vi.fn().mockResolvedValue({ results: [found] }),
    ...over,
  };
  const discovery = { findPerson: vi.fn().mockResolvedValue({ sourcesSearched: 1, note: null, results: [{ sourceId: "s", sourceName: "Orders DB", error: null, places: [{ location: "public.orders", column: "email", count: 3 }] }] }) };
  return { svc: new PersonReportService(discovery as never, connections as never), connections, discovery };
}

describe("access package", () => {
  it("combines connected-system records and database places", async () => {
    const { svc } = make();
    const p = await svc.accessPackage(ctx, actor, "req");
    expect(p.subject.email).toBe("a@b.co");
    expect(p.connectedSystems[0]).toMatchObject({ system: "Shopify: Shop", status: "found" });
    expect(p.connectedSystems[0]!.records[0]).toMatchObject({ type: "Customer", id: "1" });
    expect(p.databases[0]!.places[0]).toEqual({ table: "public.orders", column: "email", rows: 3 });
    expect(p.incomplete).toEqual([]);
  });
  it("lists systems that could not be searched so the package is never presented as complete", async () => {
    const { svc } = make({ find: vi.fn().mockResolvedValue({ results: [{ ...found, status: "error", records: [], error: "down" }] }) });
    const p = await svc.accessPackage(ctx, actor, "req");
    expect(p.incomplete).toEqual(["Shopify: Shop"]);
    expect(p.reviewBeforeSending.join(" ")).toContain("could not be searched");
  });
  it("works with no connected systems", async () => {
    const { svc, connections } = make({ hasConnections: vi.fn().mockResolvedValue(false) });
    const p = await svc.accessPackage(ctx, actor, "req");
    expect(p.connectedSystems).toEqual([]);
    expect(connections.find).not.toHaveBeenCalled();
  });
  it("stops before searching anything when the requester is not verified", async () => {
    const { svc, discovery, connections } = make({ accessSubject: vi.fn().mockRejectedValue(new ForbiddenError("Verify the person's identity before compiling their data.")) });
    await expect(svc.accessPackage(ctx, actor, "req")).rejects.toBeInstanceOf(ForbiddenError);
    expect(discovery.findPerson).not.toHaveBeenCalled();
    expect(connections.find).not.toHaveBeenCalled();
  });
  it("needs a signed-in staff member", async () => {
    const { svc } = make();
    await expect(svc.accessPackage(ctx, { userId: null }, "req")).rejects.toThrow(/Sign in/);
  });
});
