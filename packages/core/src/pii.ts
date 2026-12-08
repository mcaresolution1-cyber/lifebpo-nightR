import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";
import { invalid } from "./errors";

/**
 * Field encryption for lead personal data (phone, date of birth, address): AES-256-GCM with a random IV per value.
 * Stored as "v1.<iv>.<tag>.<ciphertext>" (base64url). The key comes from LEAD_ENCRYPTION_KEY (32 bytes, base64);
 * a second key derived from it makes the phone hash used for duplicate and do-not-call matching.
 */

interface Keys {
  enc: Buffer;
  mac: Buffer;
}

let cached: { raw: string; keys: Keys } | null = null;

function keys(): Keys {
  const raw = process.env.LEAD_ENCRYPTION_KEY ?? "";
  if (cached?.raw === raw) return cached.keys;
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw invalid("Lead data encryption is not set up on this server (LEAD_ENCRYPTION_KEY).");
  const derived = (info: string) => Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), info, 32));
  const k = { enc: derived("teamhub lead fields v1"), mac: derived("teamhub phone hash v1") };
  cached = { raw, keys: k };
  return k;
}

export function piiConfigured(): boolean {
  try {
    keys();
    return true;
  } catch {
    return false;
  }
}

export function encryptField(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keys().enc, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), data].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

export function decryptField(stored: string): string {
  const [version, iv, tag, data] = stored.split(".");
  if (version !== "v1" || !iv || !tag || data === undefined) throw new Error("Unknown encrypted field format.");
  const decipher = createDecipheriv("aes-256-gcm", keys().enc, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}

/**
 * Normalizes a phone number to digits with a leading "+" when one was given ("+1 (555) 010-2030" → "+15550102030").
 * Returns null when it does not look like a phone number.
 */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim();
  if (!/^[+(\d][\d\s().-]*$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return trimmed.startsWith("+") ? `+${digits}` : digits;
}

/** Keyed hash of a normalized phone number; the last 10 digits are hashed so "+1 555…" and "555…" match. */
export function phoneHash(normalized: string): string {
  const digits = normalized.replace(/\D/g, "").slice(-10);
  return createHmac("sha256", keys().mac).update(digits).digest("base64url");
}

export const maskPhone = (last4: string) => `•••• ${last4}`;
export const MASKED = "••••••";
