import ipaddr from "ipaddr.js";

const IPV4_BENCHMARK = ipaddr.parseCIDR("198.18.0.0/15");
const IPV6_ORCHID = ipaddr.parseCIDR("2001:10::/28");

export function isPublicIpAddress(value: string): boolean {
  try {
    const address = ipaddr.process(value);

    if (address.range() !== "unicast") {
      return false;
    }

    if (address.kind() === "ipv4") {
      const ipv4 = address as ipaddr.IPv4;
      const network = IPV4_BENCHMARK[0] as ipaddr.IPv4;

      if (ipv4.match(network, IPV4_BENCHMARK[1])) {
        return false;
      }
    }

    if (address.kind() === "ipv6") {
      const ipv6 = address as ipaddr.IPv6;
      const network = IPV6_ORCHID[0] as ipaddr.IPv6;

      if (ipv6.match(network, IPV6_ORCHID[1])) {
        return false;
      }
    }

    return true;
  } catch {
    return false;
  }
}
