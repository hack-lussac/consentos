import { isIP } from "node:net";

/**
 * Data minimisation: login/session records keep a truncated IP (IPv4 /24, IPv6 /48) and a short,
 * sanitised user-agent summary - enough to recognise "a new device in a new place", not to track people.
 */
export function truncateIp(ip: string | undefined): string | null {
  if (!ip) return null;
  const v = ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
  if (isIP(v) === 4) {
    const p = v.split(".");
    return `${p[0]}.${p[1]}.${p[2]}.0`;
  }
  if (isIP(v) === 6) {
    const full = expandIpv6(v);
    return `${full.slice(0, 3).join(":")}::`;
  }
  return null;
}

function expandIpv6(ip: string): string[] {
  const [head, tail] = ip.split("::") as [string, string | undefined];
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const fill = Array(8 - h.length - t.length).fill("0");
  return (tail === undefined ? h : [...h, ...fill, ...t]).map((x) => x || "0");
}

// eslint-disable-next-line no-control-regex -- intentional: strip control characters from untrusted header
const CONTROL = /[\u0000-\u001F\u007F]/g;

export function summariseUserAgent(ua: string | undefined): string | null {
  if (!ua) return null;
  const clean = ua.replace(CONTROL, "").trim();
  return clean ? clean.slice(0, 200) : null;
}
