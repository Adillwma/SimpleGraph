import { describe, expect, it } from 'vitest';
import { runFit, type FitResult } from '../src/core/fit';
import { defaultFit } from '../src/core/project';
import { t95 } from '../src/core/stats';
import type { FitModel, FitSpec } from '../src/core/types';
import ref from './fixtures/scipy.json';

const fit = (model: FitModel, x: number[], y: number[], sigma: number[] | null = null, more: Partial<FitSpec> = {}) =>
  runFit({ ...defaultFit(), model, ...more }, x, y, sigma);
const ok = (r: ReturnType<typeof runFit>) => { if (!r.ok) throw new Error(r.error); return r as FitResult; };
const close = (a: number, b: number, rel: number) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThanOrEqual(rel * Math.max(Math.abs(b), 1e-8));

describe('matches scipy, starting from nothing but the data', () => {
  for (const c of ref.fits) it(`${c.model} ${c.sigma ? 'weighted' : 'unweighted'}`, () => {
    const r = ok(fit(c.model as FitModel, c.x, c.y, c.sigma));
    const sse = c.x.reduce((s, x, i) => s + ((c.y[i]! - r.f(x)) / (c.sigma?.[i] ?? 1)) ** 2, 0);
    expect(sse).toBeLessThanOrEqual(c.sse * (1 + 1e-6));
    r.params.forEach((p, i) => { close(p.value, c.p[i]!, 2e-4); close(p.se, c.se[i]!, 2e-3); });
  });
});

it('t critical values', () => { for (const [d, t] of Object.entries(ref.t95)) close(t95(+d), t, 1e-8); });

describe('the failures of version 1', () => {
  const x = Array.from({ length: 11 }, (_, i) => i * 50);
  it('fits exact exponential decay instead of drawing a flat line', () => {
    const r = ok(fit('exp', x, x.map((v) => 100 * Math.exp(-v / 100))));
    close(r.params[0]!.value, 100, 1e-6); close(r.params[1]!.value, -0.01, 1e-6);
  });
  it('fits steep growth without overflowing', () => {
    const r = ok(fit('exp', x, x.map((v) => 5 * Math.exp(0.02 * v))));
    close(r.params[1]!.value, 0.02, 1e-6);
  });
  it('explains itself when there are too few points', () => {
    expect(fit('exp', [1], [5])).toMatchObject({ ok: false, error: expect.stringContaining('at least 2 points') });
    expect(fit('poly6', [1, 2], [5, 6])).toMatchObject({ ok: false, error: expect.stringContaining('at least 7 points') });
    expect(fit('linear', [], [])).toMatchObject({ ok: false });
  });
  it('refuses identical x values', () => expect(fit('linear', [2, 2, 2], [1, 2, 3]).ok).toBe(false));
});

it('warns about an exact pass-through and a poor model', () => {
  expect(ok(fit('linear', [1, 2], [3, 5])).warnings.join()).toContain('passes through every point');
  expect(ok(fit('linear', [1, 2, 3, 4, 5, 6], [1, -1, 1, -1, 1, -1])).warnings.join()).toContain('poorly');
});
it('does not weight by zero errors, and says so', () => {
  const r = ok(fit('linear', [1, 2, 3], [1, 2, 3.5], [0.1, 0, 0.1]));
  expect(r.weighted).toBe(false); expect(r.warnings.join()).toContain('zero or missing');
});
it('fits a custom formula and honours the x range', () => {
  const x = Array.from({ length: 30 }, (_, i) => i / 3);
  const r = ok(fit('custom', x, x.map((v) => 4 * Math.exp(-v / 2.5) + 1), null, { formula: 'y = A*exp(-x/tau) + c' }));
  close(r.params.find((p) => p.name === 'tau')!.value, 2.5, 1e-5);
  const l = ok(fit('linear', [0, 1, 2, 3, 100], [0, 1, 2, 3, -50], null, { to: 10 }));
  expect(l.n).toBe(4); close(l.params[0]!.value, 1, 1e-9);
  expect(fit('custom', x, x, null, { formula: 'x + 1' }).ok).toBe(false);
  expect(fit('custom', x, x, null, { formula: 'a*(x' }).ok).toBe(false);
});
it('writes a readable equation', () => {
  expect(ok(fit('linear', [0, 1, 2], [-3, -1, 1])).equation).toBe('y = 2 x − 3');
});
it('handles a large non-linear fit quickly', () => {
  const x = Array.from({ length: 50000 }, (_, i) => i / 5000);
  const t = performance.now();
  const r = ok(fit('gaussian', x, x.map((v, i) => 5 * Math.exp(-((v - 4) ** 2) / 0.5) + 1 + 0.1 * Math.sin(i * 7.3))));
  close(r.params[1]!.value, 4, 1e-3);
  expect(performance.now() - t).toBeLessThan(3000);
});
