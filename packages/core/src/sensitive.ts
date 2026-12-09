/**
 * Spots sensitive numbers in text before it is posted: payment card numbers (checked with the Luhn digit),
 * Pakistani CNIC numbers and US Social Security numbers. Used by the composer to warn, and by the server to log.
 */
export type SensitiveKind = "card" | "cnic" | "ssn";

/** English text, also the translation key (the web app translates it). */
export const SENSITIVE_LABEL: Record<SensitiveKind, string> = {
  card: msg("a payment card number"),
  cnic: msg("a CNIC (national ID) number"),
  ssn: msg("a Social Security number"),
};

/** Marks a string for translation extraction; returns it unchanged. */
function msg(s: string): string {
  return s;
}

function luhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

// 13–19 digits, optionally grouped with single spaces or dashes.
const CARD = /(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])/g;
const CNIC = /(?<!\d)\d{5}-\d{7}-\d(?!\d)/g;
const SSN = /(?<![\d-])(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\d-])/g;

/** The kinds of sensitive numbers found in the text (each at most once). */
export function findSensitive(text: string): SensitiveKind[] {
  const found = new Set<SensitiveKind>();
  for (const m of text.matchAll(CNIC)) if (m) found.add("cnic");
  // 13 plain digits is also how a CNIC is often typed.
  for (const m of text.matchAll(CARD)) {
    const digits = m[0].replace(/[ -]/g, "");
    if (/^(\d)\1+$/.test(digits)) continue;
    if (luhn(digits) && /^[2-6]/.test(digits)) found.add("card");
    else if (digits.length === 13 && /^\d{5}[ -]?\d{7}[ -]?\d$/.test(m[0])) found.add("cnic");
  }
  for (const m of text.matchAll(SSN)) if (m) found.add("ssn");
  return [...found];
}

/** Replaces card-like digit runs, CNIC and SSN numbers with a placeholder (for text sent outside, e.g. the assistant). */
export function maskSensitive(text: string): string {
  return text.replace(CNIC, "[number removed]").replace(SSN, "[number removed]").replace(CARD, "[number removed]");
}
