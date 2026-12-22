import dns from "node:dns/promises";
import net from "node:net";

const blockedV4 = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
].map(([network, prefix]) => [ipv4ToNumber(network), prefix]);

export class UnsafeTargetError extends Error {}

function ipv4ToNumber(address) {
  return address.split(".").reduce((value, part) => (value * 256) + Number(part), 0) >>> 0;
}

function inIpv4Range(address, network, prefix) {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipv4ToNumber(address) & mask) === (network & mask);
}

function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) {
    return !blockedV4.some(([network, prefix]) => inIpv4Range(address, network, prefix));
  }
  if (family === 6) {
    const normalized = address.toLowerCase();
    if (normalized.startsWith("::ffff:")) {
      const mapped = normalized.slice(7);
      return net.isIP(mapped) === 4 && isPublicAddress(mapped);
    }
    const [first, second = "0"] = normalized.split(":");
    const firstHextet = Number.parseInt(first || "0", 16);
    const secondHextet = Number.parseInt(second || "0", 16);
    const globalUnicast = firstHextet >= 0x2000 && firstHextet <= 0x3fff;
    const special2001 = firstHextet === 0x2001 && secondHextet <= 0x01ff;
    const documentation = firstHextet === 0x2001 && secondHextet === 0x0db8
      || firstHextet === 0x3fff && secondHextet <= 0x0fff;
    return globalUnicast && !special2001 && !documentation && firstHextet !== 0x2002;
  }
  return false;
}

export function validateHttpUrl(input) {
  if (typeof input !== "string" || input.length > 2048) {
    throw new Error("Enter a valid HTTP(S) URL.");
  }
  let url;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error("Enter a valid HTTP(S) URL.");
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Only HTTP and HTTPS pages can be monitored.");
  }
  if (url.username || url.password) {
    throw new Error("URLs with a username or password are not allowed.");
  }
  if (!url.hostname) {
    throw new Error("Enter a valid public hostname.");
  }
  if (url.hostname.toLowerCase() === "localhost" || url.hostname.toLowerCase().endsWith(".localhost")) {
    throw new UnsafeTargetError("Local and private network addresses cannot be monitored.");
  }
  url.hash = "";
  return url;
}

export async function resolvePublicAddress(url) {
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const family = net.isIP(hostname);
  const addresses = family
    ? [{ address: hostname, family }]
    : await dns.lookup(hostname, { all: true, verbatim: true });

  if (addresses.length === 0 || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new UnsafeTargetError("This address resolves to a local, private, or non-public network.");
  }
  return addresses[0];
}
