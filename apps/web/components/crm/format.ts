/** Input masks for live calls: they format as you type and accept pasted values in any common shape. */

const digits = (v: string) => v.replace(/\D/g, "");

export function maskPhone(v: string): string {
  const d = digits(v)
    .replace(/^1(?=\d{10})/, "")
    .slice(0, 10);
  if (d.length <= 3) return d.length ? `(${d}` : "";
  if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

export function maskSsn(v: string): string {
  const d = digits(v).slice(0, 9);
  if (d.length <= 3) return d;
  if (d.length <= 5) return `${d.slice(0, 3)}-${d.slice(3)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`;
}

/** MM/DD/YYYY; an ISO date (YYYY-MM-DD) is converted. */
export function maskDate(v: string): string {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (iso) return `${iso[2]}/${iso[3]}/${iso[1]}`;
  const d = digits(v).slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

export function maskMoney(v: string): string {
  const clean = v.replace(/[^\d.]/g, "");
  const [whole = "", ...rest] = clean.split(".");
  const cents = rest.join("").slice(0, 2);
  const w = whole.replace(/^0+(?=\d)/, "").slice(0, 9);
  const grouped = w.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return clean.includes(".") ? `${grouped}.${cents}` : grouped;
}

export const maskDigits = (max: number) => (v: string) => digits(v).slice(0, max);

export const maskZip = (v: string) => {
  const d = digits(v).slice(0, 9);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
};
