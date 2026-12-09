import { BlockList, isIP } from "node:net";

// ───────────────────────── IP allowlist ─────────────────────────

export function parseEntry(entry: string): { address: string; prefix: number; family: "ipv4" | "ipv6" } | null {
  const [address = "", prefixRaw] = entry.trim().split("/");
  const v = isIP(address);
  if (!v) return null;
  const family = v === 4 ? "ipv4" : "ipv6";
  const max = v === 4 ? 32 : 128;
  const prefix = prefixRaw === undefined ? max : Number(prefixRaw);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > max) return null;
  return { address, prefix, family };
}

/** Strips the IPv4-mapped IPv6 prefix ("::ffff:10.0.0.1") so IPv4 rules apply. */
function normalizeIp(ip: string): string {
  return ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
}

/** True when the allowlist is empty or the address matches one of its entries. */
export function ipAllowed(ip: string | null | undefined, allowlist: readonly string[]): boolean {
  if (allowlist.length === 0) return true;
  if (!ip) return false;
  const addr = normalizeIp(ip.trim());
  const v = isIP(addr);
  if (!v) return false;
  const list = new BlockList();
  for (const e of allowlist) {
    const p = parseEntry(e);
    if (p) list.addSubnet(p.address, p.prefix, p.family);
  }
  return list.check(addr, v === 4 ? "ipv4" : "ipv6");
}

export const NETWORK_BLOCKED =
  "Your network is not allowed to use this workspace. Connect from an approved office network or VPN.";
