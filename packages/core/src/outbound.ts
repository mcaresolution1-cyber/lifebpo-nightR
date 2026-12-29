import { createHmac } from "node:crypto";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";

/**
 * Requests to integration URLs (outgoing webhooks, slash commands). Admins type these URLs, so a request
 * must not reach the server's own network: private, loopback and link-local addresses are refused when
 * the connection is made (not just when the URL is saved), which also covers DNS that changes later.
 * INTEGRATIONS_ALLOW_PRIVATE_URLS=true lifts this for development and tests.
 */
export function privateUrlsAllowed(): boolean {
  return process.env.INTEGRATIONS_ALLOW_PRIVATE_URLS === "true";
}

/** True for addresses a public integration must never reach. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a = 0, b = 0] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivateAddress(v6.slice(7));
  return (
    v6 === "::" ||
    v6 === "::1" ||
    v6.startsWith("fc") ||
    v6.startsWith("fd") ||
    v6.startsWith("fe8") ||
    v6.startsWith("fe9") ||
    v6.startsWith("fea") ||
    v6.startsWith("feb") ||
    v6.startsWith("ff")
  );
}

/** Checks the shape of an integration URL; returns an error message or null. */
export function checkIntegrationUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "Enter a full URL, starting with https://.";
  }
  if (url.username || url.password) return "Put credentials in the request handler, not in the URL.";
  if (url.protocol === "https:") return null;
  if (url.protocol === "http:" && privateUrlsAllowed()) return null;
  return "Use an https:// URL.";
}

function safeLookup(
  hostname: string,
  options: { all?: boolean; family?: number },
  callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
) {
  dnsLookup(hostname, { all: true, family: options.family ?? 0 }, (err, addresses) => {
    if (err) return callback(err, []);
    const allowed = privateUrlsAllowed() ? addresses : addresses.filter((a) => !isPrivateAddress(a.address));
    if (!allowed.length) {
      const e: NodeJS.ErrnoException = new Error("That address is on a private network.");
      e.code = "EPRIVATE";
      return callback(e, []);
    }
    if (options.all) return callback(null, allowed);
    callback(null, allowed[0]!.address, allowed[0]!.family);
  });
}

export interface SignedResponse {
  status: number;
  body: string;
}

/** Headers that let the receiver check a request came from this server and is recent. */
export function signatureHeaders(secret: string, body: string, now = Date.now()): Record<string, string> {
  const ts = Math.floor(now / 1000).toString();
  const sig = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
  // X-TeamHub-* are kept for integrations set up before the rename to Nightrr.
  return {
    "X-Nightrr-Timestamp": ts,
    "X-Nightrr-Signature": `v1=${sig}`,
    "X-TeamHub-Timestamp": ts,
    "X-TeamHub-Signature": `v1=${sig}`,
  };
}

/** POSTs JSON with a signature. No redirects are followed; the answer is capped at 64 KB. */
export function postSigned(url: string, secret: string, payload: unknown, timeoutMs: number): Promise<SignedResponse> {
  const problem = checkIntegrationUrl(url);
  if (problem) return Promise.reject(new Error(problem));
  const body = JSON.stringify(payload);
  const u = new URL(url);
  const lib = u.protocol === "https:" ? https : http;
  // A literal IP skips DNS, so check it here.
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && isPrivateAddress(host) && !privateUrlsAllowed())
    return Promise.reject(new Error("That address is on a private network."));
  return new Promise((resolve, reject) => {
    const req = lib.request(
      u,
      {
        method: "POST",
        lookup: safeLookup as never,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body).toString(),
          "User-Agent": "Nightrr-Integrations/1",
          ...signatureHeaders(secret, body),
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size <= 65_536) chunks.push(c);
          else res.destroy();
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error(`No answer within ${Math.round(timeoutMs / 1000)} seconds.`)));
    req.on("error", reject);
    req.end(body);
  });
}
