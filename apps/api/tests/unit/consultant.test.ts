import { describe, expect, it } from "vitest";
import { attention, parseLogo } from "../../src/modules/organizations/consultant.service.js";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const url = (type: string, b: Buffer) => `data:${type};base64,${b.toString("base64")}`;

describe("consultant logo", () => {
  it("accepts a real PNG", () => expect(parseLogo(url("image/png", PNG)).type).toBe("image/png"));
  it("refuses SVG", () => expect(() => parseLogo(url("image/svg+xml", Buffer.from("<svg onload=x/>")))).toThrow());
  it("refuses a PNG label on other bytes", () => expect(() => parseLogo(url("image/png", Buffer.from("hello world")))).toThrow());
  it("refuses a JPEG label on PNG bytes", () => expect(() => parseLogo(url("image/jpeg", PNG))).toThrow());
  it("refuses a logo over 60 KB", () => expect(() => parseLogo(url("image/png", Buffer.concat([PNG, Buffer.alloc(61 * 1024)])))).toThrow());
});

describe("client attention", () => {
  it("is quiet for a healthy client", () => expect(attention({ score: 80, overdueRequests: 0, openBreaches: 0, expiredDocuments: 0 })).toEqual([]));
  it("lists every reason in plain words", () => expect(attention({ score: 40, overdueRequests: 1, openBreaches: 2, expiredDocuments: 1 })).toEqual(["1 overdue privacy request", "2 open breaches", "1 expired document", "readiness score 40"]));
  it("ignores figures the role cannot see", () => expect(attention({ score: null, overdueRequests: null, openBreaches: null, expiredDocuments: null })).toEqual([]));
});
