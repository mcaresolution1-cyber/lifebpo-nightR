import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { DomainError } from "../errors";

/**
 * Field-level encryption for the CRM. The key comes from the environment (CRM_ENCRYPTION_KEY: 32 bytes as base64 or
 * hex), never from the database. CRM_ENCRYPTION_KEY_PREVIOUS lets old values be read after the key is rotated.
 * Ciphertext: "v1.<key id>.<iv>.<tag>.<data>" (base64url), AES-256-GCM.
 */
interface Key {
  id: string;
  key: Buffer;
}

function parseKey(raw: string | undefined): Key | null {
  const v = raw?.trim();
  if (!v) return null;
  const key = /^[0-9a-f]{64}$/i.test(v) ? Buffer.from(v, "hex") : Buffer.from(v, "base64");
  if (key.length !== 32) throw new Error("CRM_ENCRYPTION_KEY must be 32 bytes (base64 or 64 hex characters).");
  return { id: createHash("sha256").update(key).digest("hex").slice(0, 8), key };
}

export class CrmKeyMissingError extends DomainError {
  constructor() {
    super("The CRM is not configured: the server has no encryption key (CRM_ENCRYPTION_KEY).", "INVALID");
  }
}

function keys(): { current: Key; all: Key[] } {
  const current = parseKey(process.env.CRM_ENCRYPTION_KEY);
  if (!current) throw new CrmKeyMissingError();
  const previous = parseKey(process.env.CRM_ENCRYPTION_KEY_PREVIOUS);
  return { current, all: previous ? [current, previous] : [current] };
}

export function crmConfigured(): boolean {
  try {
    keys();
    return true;
  } catch {
    return false;
  }
}

export function encryptBytes(plain: Buffer): Buffer {
  const { current } = keys();
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", current.key, iv);
  const data = Buffer.concat([c.update(plain), c.final()]);
  // [1 byte version][4 bytes key id][12 iv][16 tag][data]
  return Buffer.concat([Buffer.from([1]), Buffer.from(current.id, "hex"), iv, c.getAuthTag(), data]);
}

export function decryptBytes(blob: Buffer): Buffer {
  if (blob[0] !== 1) throw new Error("Unknown ciphertext version.");
  const id = blob.subarray(1, 5).toString("hex");
  const key = keys().all.find((k) => k.id === id);
  if (!key) throw new Error("The key that encrypted this value is not configured.");
  const d = createDecipheriv("aes-256-gcm", key.key, blob.subarray(5, 17));
  d.setAuthTag(blob.subarray(17, 33));
  return Buffer.concat([d.update(blob.subarray(33)), d.final()]);
}

export function encryptJson(value: unknown): string {
  return encryptBytes(Buffer.from(JSON.stringify(value), "utf8")).toString("base64url");
}

export function decryptJson<T>(text: string): T {
  return JSON.parse(decryptBytes(Buffer.from(text, "base64url")).toString("utf8")) as T;
}

/** Keyed hash for finding duplicates (same phone or SSN) without storing the value. */
export function blindIndex(kind: string, value: string): string | null {
  const v = value.replace(/\D/g, "");
  if (v.length < 7) return null;
  const k = createHmac("sha256", keys().current.key).update("crm-blind-index").digest();
  return createHmac("sha256", k).update(`${kind}:${v}`).digest("base64url");
}

/** HMAC for short-lived file links. */
export function signValue(value: string): string {
  const k = createHmac("sha256", keys().current.key).update("crm-file-link").digest();
  return createHmac("sha256", k).update(value).digest("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// ── secrets people type: access codes and PINs (scrypt; the lockout limits guessing) ──

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export async function hashSecret(secret: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(secret, salt, 32);
  return `s1.${salt.toString("base64url")}.${hash.toString("base64url")}`;
}

export async function verifySecret(secret: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [v, salt, hash] = stored.split(".");
  if (v !== "s1" || !salt || !hash) return false;
  const got = await scryptAsync(secret, Buffer.from(salt, "base64url"), 32);
  return timingSafeEqual(got, Buffer.from(hash, "base64url"));
}

// No 0/O/1/I/L so codes read clearly over the phone.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** A 12-character access code, shown as XXXX-XXXX-XXXX. */
export function generateAccessCode(): string {
  let s = "";
  for (let i = 0; i < 12; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

export function normalizeAccessCode(code: string): string {
  const s = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return s.length === 12 ? `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}` : s;
}

/** 12 random hex characters for lead IDs. */
export function randomHex12(): string {
  return randomBytes(6).toString("hex");
}
