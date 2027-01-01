import { describe, expect, it } from 'vitest';
import { buildFigure, histogram } from '../src/core/plot';
import { newColumn, newProject } from '../src/core/project';
import { encodeTIFF, toPDF, toSVG } from '../src/core/render';
import { layoutText } from '../src/core/scene';
import { dateTicks, linearTicks, logTicks } from '../src/core/ticks';
import type { Project } from '../src/core/types';
import { readFile } from 'node:fs/promises';

const make = (x: (string | number)[], y: (string | number)[], ey?: number[]): Project => {
  const p = newProject();
  p.columns = [newColumn('x', 'Time', x.map(String)), newColumn('y', 'Mass', y.map(String)), ...(ey ? [newColumn('yerr', 'sd', ey.map(String))] : [])];
  return p;
};
const finite = (p: Project) => { for (const n of buildFigure(p).scene.nodes) if (n.t === 'path') expect(n.d.every(Number.isFinite), n.tag).toBe(true); else expect([n.x, n.y, n.w].every(Number.isFinite)).toBe(true); };

describe('figure', () => {
  it('labels axes from the column names', () => expect(buildFigure(make([1, 2], [3, 4])).labels).toMatchObject({ x: 'Time', y: 'Mass' }));
  it('leaves room for error bars', () => {
    const b = buildFigure(make([1, 2, 3, 4], [2, 4, 6, 8], [5, 5, 5, 5]));
    expect(b.limits.y[0]).toBeLessThan(-3); expect(b.limits.y[1]).toBeGreaterThan(13);
  });
  it('survives awkward input', () => {
    for (const [x, y] of [[[], []], [[1], [1]], [[1, 1], [2, 2]], [[0, 0], [0, 0]], [[1e300, 2e300], [1e-300, 2e-300]], [['a', 'b'], [1, 2]], [['2024-01-01', '2024-06-01'], [1, 2]], [[-5, 0, 5], [-1, 0, 1]]] as [string[], number[]][])
      for (const kind of ['xy', 'histogram', 'box'] as const) for (const scale of ['linear', 'log'] as const) for (const draw of ['both', 'bar', 'area', 'step'] as const) {
        const p = make(x, y);
        p.figure.kind = kind; p.figure.x.scale = p.figure.y.scale = scale; p.columns[1]!.style.draw = draw;
        p.columns[1]!.style.fit.model = 'linear'; p.columns[1]!.style.fit.band = true; p.figure.residuals = true;
        finite(p);
      }
  });
  it('ignores impossible limits and says so', () => {
    const p = make([1, 2, 3], [1, 2, 3]);
    p.figure.x.min = 5; p.figure.x.max = 1;
    expect(buildFigure(p).issues[0]!.text).toContain('minimum must be below');
    p.figure.x = { ...p.figure.x, min: -1, max: 9, scale: 'log' };
    expect(buildFigure(p).issues[0]!.text).toContain('log scale');
  });
  it('leaves excluded points out of the fit but keeps them on the plot', () => {
    const p = make([1, 2, 3, 4], [1, 2, 3, 99]);
    p.columns[1]!.style.fit.model = 'linear';
    p.columns[1]!.excluded = [3];
    const b = buildFigure(p);
    const f = [...b.fits.values()][0]!;
    expect(f.ok && f.params[0]!.value).toBeCloseTo(1);
    expect(b.hits.filter((h) => h.excluded)).toHaveLength(1);
  });
  it('builds 100,000 points quickly', () => {
    const x = Array.from({ length: 1e5 }, (_, i) => i);
    const p = make(x, x.map((v) => Math.sin(v / 5000)));
    p.columns[1]!.style.draw = 'line';
    buildFigure(p);
    const t = performance.now();
    buildFigure(p);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe('ticks', () => {
  const L = (t: { major: { label: string }[] }) => t.major.map((m) => m.label);
  it('are round numbers', () => {
    expect(L(linearTicks(0, 1, 5))).toEqual(['0.0', '0.2', '0.4', '0.6', '0.8', '1.0']);
    expect(L(linearTicks(-1, 1, 4))).toEqual(['−1.0', '−0.5', '0.0', '0.5', '1.0']);
    expect(L(linearTicks(0, 10, 4))).toEqual(['0.0', '2.5', '5.0', '7.5', '10.0']);
    expect(linearTicks(0, 3e6, 4)).toMatchObject({ multiplier: '×10^{6}' });
  });
  it('cover log and date axes', () => {
    expect(L(logTicks(1, 1000, 6))).toEqual(['1', '10', '100', '1000']);
    expect(L(logTicks(1e-6, 1e2, 10))[0]).toBe('10^{−6}');
    expect(L(logTicks(2, 30, 6)).length).toBeGreaterThan(1);
    expect(L(dateTicks(Date.UTC(2024, 0, 1), Date.UTC(2024, 0, 5), 5))).toEqual(['1 Jan', '2 Jan', '3 Jan', '4 Jan', '5 Jan']);
  });
});

it('rich text handles scripts but leaves ordinary names alone', () => {
  const s = (t: string) => layoutText(t, 10, 'sans').runs.map((r) => (r.dy < 0 ? '^' : r.dy > 0 ? '_' : '') + r.s);
  expect(s('H_2O')).toEqual(['H', '_2', 'O']);
  expect(s('m s^-1')).toEqual(['m s', '^−1']);
  expect(s('V_{max} (\\mu M)')).toEqual(['V', '_max', ' (μM)']);
  expect(s('sample_1 mass_kg')).toEqual(['sample_1 mass_kg']);
  expect(s('e^{2.5×10^{−3} x}')).toEqual(['e', '^2.5×10', '^−3', '^ x']);
});

it('histogram counts every value once', () => {
  const s = buildFigure(make([1, 2, 3, 4, 5], [1, 1, 2, 3, 10])).data.series;
  const h = histogram(s, 3);
  expect(h.counts[0]).toEqual([4, 0, 1]);
});

it('escapes text in SVG', () => {
  const p = make([1, 2], [1, 2]);
  p.figure.title = '<img src=x onerror=alert(1)>';
  const svg = toSVG(buildFigure(p).scene);
  expect(svg).not.toContain('<img'); expect(svg).not.toContain('data-tag');
});
it('writes valid TIFF and PDF headers', async () => {
  expect([...encodeTIFF(new Uint8Array([1, 2, 3, 255]), 1, 1, 300).slice(-3)]).toEqual([1, 2, 3]);
  const pdf = await toPDF(buildFigure(make([1, 2], [1, 2])).scene, async (f, b) => readFile(`public/fonts/Liberation${f === 'sans' ? 'Sans' : 'Serif'}-${b ? 'Bold' : 'Regular'}.ttf`));
  expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-');
  // Journals reject files that mention fonts they don't contain.
  expect(new TextDecoder('latin1').decode(pdf)).not.toMatch(/\/BaseFont \/(Helvetica|Times|Courier|Symbol|Zapf)/);
});
