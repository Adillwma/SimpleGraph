import { fmt } from './numbers';

export interface Ticks { major: { v: number; label: string }[]; minor: number[]; multiplier: string }

const clean = (v: number) => Number(v.toPrecision(12));

export function niceStep(range: number, target: number): number {
  const raw = range / Math.max(1, target);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const r = raw / mag;
  return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 2.5 ? 2.5 : r <= 5 ? 5 : 10) * mag;
}

export function linearTicks(lo: number, hi: number, target: number): Ticks {
  const step = niceStep(hi - lo, target);
  const values: number[] = [];
  for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + step * 1e-9; i++) values.push(clean(i * step));
  const mag = Math.floor(Math.log10(Math.max(Math.abs(lo), Math.abs(hi))) + 1e-9);
  const exp = mag >= 5 || mag <= -4 ? mag : 0;
  const k = 10 ** exp;
  const decimals = Math.min(12, Math.max(0, -Math.floor(Math.log10(step / k) + 1e-9)));
  const d = Math.abs((step / k) * 10 ** decimals - Math.round((step / k) * 10 ** decimals)) > 1e-6 ? decimals + 1 : decimals;
  const lead = Math.round(step / 10 ** Math.floor(Math.log10(step) + 1e-9) * 10) / 10;
  const parts = lead === 2 ? 4 : 5;
  const minor: number[] = [];
  const m = step / parts;
  for (let i = Math.ceil(lo / m - 1e-9); i * m <= hi + m * 1e-9; i++) if (i % parts !== 0) minor.push(clean(i * m));
  return {
    major: values.map((v) => ({ v, label: ((v === 0 ? 0 : v) / k).toFixed(d).replace('-', '−') })),
    minor, multiplier: exp ? `×10^{${String(exp).replace('-', '−')}}` : '',
  };
}

export function logTicks(lo: number, hi: number, target: number): Ticks {
  const a = Math.log10(lo), b = Math.log10(hi);
  const first = Math.ceil(a - 1e-9), last = Math.floor(b + 1e-9);
  const minor: number[] = [];
  const every = Math.max(1, Math.ceil((last - first + 1) / Math.max(2, target)));
  if (every === 1) for (let e = first - 1; e <= last; e++) for (let m = 2; m < 10; m++) {
    const v = m * 10 ** e;
    if (v >= lo * (1 - 1e-9) && v <= hi * (1 + 1e-9)) minor.push(v);
  }
  if (last - first < 1) { // under a decade or so: label ordinary round values as well
    const nice = b - a < 0.5 ? linearTicks(lo, hi, target).major.map((t) => t.v).filter((v) => v > 0)
      : [1, 2, 5].flatMap((m) => [first - 1, first, last].map((e) => m * 10 ** e)).filter((v) => v >= lo && v <= hi);
    const values = [...new Set(nice.map(clean))].sort((p, q) => p - q);
    return { major: values.map((v) => ({ v, label: fmt(v) })), minor: minor.filter((v) => !values.includes(clean(v))), multiplier: '' };
  }
  const plain = first >= -2 && last <= 3;
  const major = [];
  for (let e = Math.ceil(first / every) * every; e <= last; e += every)
    major.push({ v: 10 ** e, label: plain ? String(clean(10 ** e)) : `10^{${String(e).replace('-', '−')}}` });
  return { major, minor, multiplier: '' };
}

const S = 1000, M = 60 * S, H = 60 * M, D = 24 * H;
const pad = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function dateTicks(lo: number, hi: number, target: number): Ticks {
  const range = hi - lo;
  const step = [S, 2 * S, 5 * S, 10 * S, 30 * S, M, 2 * M, 5 * M, 10 * M, 30 * M, H, 2 * H, 3 * H, 6 * H, 12 * H, D, 2 * D, 7 * D, 14 * D]
    .find((s) => range / s <= target);
  const values: number[] = [];
  if (range < S * 2) return { major: linearTicks(0, range / S, target).major.map((t) => ({ v: lo + t.v * S, label: `${t.label} s` })), minor: [], multiplier: '' };
  if (step) for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) values.push(v);
  else {
    const months = [1, 2, 3, 6, 12, 24, 60, 120, 240, 600, 1200].find((m) => range / (m * 30.4 * D) <= target) ?? 2400;
    const start = new Date(lo);
    let m = Math.ceil((start.getUTCFullYear() * 12 + start.getUTCMonth()) / months) * months;
    for (; ; m += months) {
      const v = Date.UTC(Math.floor(m / 12), m % 12, 1);
      if (v > hi) break;
      if (v >= lo) values.push(v);
    }
    return { major: values.map((v) => { const d = new Date(v); return { v, label: months >= 12 ? String(d.getUTCFullYear()) : `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` }; }), minor: [], multiplier: '' };
  }
  return {
    major: values.map((v) => {
      const d = new Date(v);
      const day = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
      const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
      return { v, label: step >= D || (step >= H && v % D === 0 && range > D) ? day : step < M ? `${time}:${pad(d.getUTCSeconds())}` : time };
    }),
    minor: [], multiplier: '',
  };
}
