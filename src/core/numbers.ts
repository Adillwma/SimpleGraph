export type Parsed = number | 'blank' | 'bad';

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/** Strict: anything that is not plainly a number is 'bad' so it can be shown to the user. */
export function parseCell(raw: string | undefined): Parsed {
  const s = (raw ?? '').trim().replace(/[\u2212\u2013]/g, '-');
  if (s === '') return 'blank';
  if (!NUMBER.test(s)) return 'bad';
  const v = Number(s);
  return Number.isFinite(v) ? v : 'bad';
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?)?Z?$/;

/** ISO dates, treated as wall-clock time so that plots never shift with the time zone. */
export function parseDate(raw: string | undefined): number | null {
  const m = DATE.exec((raw ?? '').trim());
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0', s = '0', f = '0'] = m;
  const t = Date.UTC(+y!, +mo! - 1, +d!, +h, +mi, +s) + Math.round(Number(f) * 1000);
  const back = new Date(t);
  return back.getUTCMonth() === +mo! - 1 && back.getUTCDate() === +d! ? t : null;
}

/** Plain text for a number, without float noise such as 0.30000000000000004. */
export function fmt(v: number, digits = 6): string {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return '0';
  const a = Math.abs(v);
  const s = Number(v.toPrecision(digits));
  if (a >= 1e6 || a < 1e-4) {
    const [m, e] = s.toExponential().split('e');
    return `${m}e${Number(e)}`;
  }
  return String(s);
}

/** Value and uncertainty rounded together, e.g. 2.013 ± 0.024. */
export function fmtWithError(v: number, se: number): { value: string; error: string } {
  if (!Number.isFinite(se) || se <= 0) return { value: fmt(v, 5), error: '' };
  const mag = Math.floor(Math.log10(Math.max(Math.abs(v), se)));
  const decimals = 1 - Math.floor(Math.log10(se));
  if (mag >= 6 || mag < -4) {
    const k = 10 ** mag;
    const d = Math.min(12, Math.max(0, decimals + mag));
    return { value: `${(v / k).toFixed(d)}e${mag}`, error: `${(se / k).toFixed(d)}e${mag}` };
  }
  const d = Math.min(15, Math.max(0, decimals));
  return { value: v.toFixed(d), error: se.toFixed(d) };
}

export function colLetter(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
