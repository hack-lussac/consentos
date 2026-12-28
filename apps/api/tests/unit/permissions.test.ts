import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../../src/database/index.js";

const { withTenantMock } = vi.hoisted(() => ({
  withTenantMock: vi.fn(),
}));

vi.mock("../../src/database/index.js", () => ({
  withTenant: withTenantMock,
}));

import { ForbiddenError, NotFoundError } from "../../src/common/errors.js";
import {
  EmailDomainNotAllowedError,
  OrganizationSuspendedError,
  PermissionResolver,
  orgContext,
  requirePermission,
} from "../../src/modules/permissions/index.js";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";


function membership(status = "active") {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    organization: { status },
    role: {
      key: "org_admin",
      permissions: [
        { permissionKey: "website:read" },
        { permissionKey: "website:manage" },
      ],
    },
  };
}

describe("PermissionResolver security", () => {
  let resolver: PermissionResolver;
  let findFirst: ReturnType<typeof vi.fn>;
  let queryRaw: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    findFirst = vi.fn().mockResolvedValue(membership());
    queryRaw = vi.fn().mockResolvedValue([{ domains: [], email: "someone@example.com" }]);

    withTenantMock.mockImplementation(
      async (_db: Db, _ctx: unknown, callback: (tx: unknown) => Promise<unknown>) =>
        callback({
          membership: { findFirst },
          $queryRaw: queryRaw,
          $executeRaw: vi.fn().mockResolvedValue(1),
        }),
    );

    resolver = new PermissionResolver({} as Db);
  });

  it("loads active membership and returns only known permissions", async () => {
    const result = await resolver.resolve(ORG_ID, USER_ID);

    expect(result?.orgId).toBe(ORG_ID);
    expect(result?.permissions.has("website:read")).toBe(true);
    expect(result?.permissions.has("website:manage")).toBe(true);
    expect(findFirst).toHaveBeenCalledOnce();
  });

  it("queries PostgreSQL again on each request so permission changes are immediate", async () => {
    await resolver.resolve(ORG_ID, USER_ID);
    await resolver.resolve(ORG_ID, USER_ID);

    expect(findFirst).toHaveBeenCalledTimes(2);
  });

  it("returns null for a user who is not an active member and has no support grant", async () => {
    findFirst.mockResolvedValue(null);
    queryRaw.mockResolvedValue([]);

    expect(await resolver.resolve(ORG_ID, USER_ID)).toBeNull();
    expect(await resolver.resolve(ORG_ID, USER_ID)).toBeNull();

    expect(findFirst).toHaveBeenCalledTimes(2);
  });

  it("gives a platform user with an approved grant read-only permissions, and never write ones", async () => {
    findFirst.mockResolvedValue(null);
    queryRaw.mockResolvedValue([{ id: "g1", level: "read", orgStatus: "active" }]);
    const ctx = await resolver.resolve(ORG_ID, USER_ID);
    expect(ctx?.roleKey).toBe("support_read");
    expect([...ctx!.permissions].length).toBeGreaterThan(0);
    expect([...ctx!.permissions].every((p) => p.endsWith(":read"))).toBe(true);
  });

  it("does not let a support grant open a suspended organization", async () => {
    findFirst.mockResolvedValue(null);
    queryRaw.mockResolvedValue([{ id: "g1", level: "read", orgStatus: "suspended" }]);
    await expect(resolver.resolve(ORG_ID, USER_ID)).rejects.toBeInstanceOf(OrganizationSuspendedError);
  });

  it("refuses a member whose email domain is outside the organization's domain lock", async () => {
    queryRaw.mockResolvedValue([{ domains: ["acme.com"], email: "someone@gmail.com" }]);
    await expect(resolver.resolve(ORG_ID, USER_ID)).rejects.toBeInstanceOf(EmailDomainNotAllowedError);
    queryRaw.mockResolvedValue([{ domains: ["acme.com"], email: "someone@ACME.com" }]);
    await expect(resolver.resolve(ORG_ID, USER_ID)).resolves.not.toBeNull();
  });

  it("rejects a suspended organization", async () => {
    findFirst.mockResolvedValue(membership("suspended"));

    await expect(resolver.resolve(ORG_ID, USER_ID)).rejects.toBeInstanceOf(
      OrganizationSuspendedError,
    );
  });

});

describe("Organization authorization middleware", () => {
  it("returns 401 when authentication is missing", async () => {
    const next = vi.fn();
    const middleware = orgContext({ resolve: vi.fn() } as never);

    await middleware(
      { auth: undefined, params: { orgId: ORG_ID } } as never,
      {} as never,
      next,
    );

    expect(next.mock.calls[0]?.[0]).toMatchObject({ status: 401 });
  });

  it("returns 404 for an invalid organization identifier", async () => {
    const next = vi.fn();
    const middleware = orgContext({ resolve: vi.fn() } as never);

    await middleware(
      { auth: { userId: USER_ID }, params: { orgId: "invalid" } } as never,
      {} as never,
      next,
    );

    expect(next.mock.calls[0]?.[0]).toBeInstanceOf(NotFoundError);
  });

  it("returns 403 when a member lacks the required permission", () => {
    const next = vi.fn();
    const middleware = requirePermission("website:manage");

    middleware(
      {
        org: {
          orgId: ORG_ID,
          membershipId: USER_ID,
          roleKey: "viewer",
          permissions: new Set(["website:read"]),
        },
      } as never,
      {} as never,
      next,
    );

    expect(next.mock.calls[0]?.[0]).toBeInstanceOf(ForbiddenError);
  });

  it("returns 404 when permission middleware runs without organization context", () => {
    const next = vi.fn();

    requirePermission("website:read")(
      { org: undefined } as never,
      {} as never,
      next,
    );

    expect(next.mock.calls[0]?.[0]).toBeInstanceOf(NotFoundError);
  });
});
