import { describe, expect, it } from "vitest";
import { isPublicIpAddress } from "../../src/modules/integrations/webhook-ip.js";

describe("Webhook IP address security", () => {
  describe("IPv4", () => {
    it.each([
      "8.8.8.8",
      "1.1.1.1",
      "9.9.9.9",
    ])("allows public IPv4 address %s", (ip) => {
      expect(isPublicIpAddress(ip)).toBe(true);
    });

    it.each([
      "0.0.0.0",
      "10.0.0.1",
      "100.64.0.1",
      "127.0.0.1",
      "169.254.1.1",
      "172.16.0.1",
      "172.31.255.254",
      "192.0.2.1",
      "192.168.1.1",
      "198.18.0.1",
      "198.51.100.1",
      "203.0.113.1",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
    ])("blocks non-public IPv4 address %s", (ip) => {
      expect(isPublicIpAddress(ip)).toBe(false);
    });
  });

  describe("IPv6", () => {
    it.each([
      "2001:4860:4860::8888",
      "2606:4700:4700::1111",
    ])("allows public IPv6 address %s", (ip) => {
      expect(isPublicIpAddress(ip)).toBe(true);
    });

    it.each([
      "::",
      "::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "fc00::1",
      "fd12:3456:789a::1",
      "fe80::1",
      "ff02::1",
      "2001:db8::1",
      "2001:10::1",
      "2002::1",
      "2001::1",
    ])("blocks non-public IPv6 address %s", (ip) => {
      expect(isPublicIpAddress(ip)).toBe(false);
    });
  });

  describe("Invalid input", () => {
    it.each([
      "",
      "localhost",
      "example.com",
      "not-an-ip",
      "999.999.999.999",
      "192.168.1",
    ])("rejects invalid IP input %s", (ip) => {
      expect(isPublicIpAddress(ip)).toBe(false);
    });
  });
});
