import { describe, expect, it } from 'vitest';
import { compile } from '../src/core/expr';
import { columnsFromRows, guessRoles, parseLegacy, parseTable, toDelimited } from '../src/core/importer';
import { fmtWithError, parseCell, parseDate } from '../src/core/numbers';
import { deserialize, newColumn, newProject, serialize } from '../src/core/project';
import { extract } from '../src/core/table';
import type { Project } from '../src/core/types';

const proj = (...columns: Project['columns']): Project => ({ ...newProject(), columns });

describe('cells', () => {
  it('accepts only real numbers', () => {
    expect(['1', ' -2.5 ', '1e-3', '.5', '−4', '+3'].map(parseCell)).toEqual([1, -2.5, 0.001, 0.5, -4, 3]);
    expect(['8O', '1,5', '0x10', 'Infinity', 'NaN', '1e999', '1 2', '-'].map(parseCell)).toEqual(Array(8).fill('bad'));
    expect(parseCell('  ')).toBe('blank');
  });
  it('accepts only real dates', () => {
    expect(parseDate('2024-02-29')).toBe(Date.UTC(2024, 1, 29));
    expect(parseDate('2024-01-05 10:30:15')).toBe(Date.UTC(2024, 0, 5, 10, 30, 15));
    expect(parseDate('2023-02-30')).toBeNull();
  });
  it('rounds to the uncertainty', () => {
    expect(fmtWithError(2.01349, 0.0237)).toEqual({ value: '2.013', error: '0.024' });
    expect(fmtWithError(1.2351e8, 2.3e6)).toEqual({ value: '1.235e8', error: '0.023e8' });
  });
});

describe('pasting and importing', () => {
  it('reads spreadsheets, CSV, quotes and comments', () => {
    expect(parseTable('t\ty\r\n1\t2\r\n3\t4\r\n')).toEqual([['t', 'y'], ['1', '2'], ['3', '4']]);
    expect(parseTable('"Time, s",y\n1,"2"\n')).toEqual([['Time, s', 'y'], ['1', '2']]);
    expect(parseTable('# made by instrument\n# t, y\n1,2\n3,4')).toEqual([['t', 'y'], ['1', '2'], ['3', '4']]);
    expect(parseTable('1 2\n3 4')).toEqual([['1', '2'], ['3', '4']]);
  });
  it('turns a one-line list into a column, as in version 1', () => {
    expect(parseTable('1, 2, 3')).toEqual([['1'], ['2'], ['3']]);
    expect(parseTable('1 2 3')).toEqual([['1'], ['2'], ['3']]);
    expect(parseTable('1\t2\t3')).toEqual([['1', '2', '3']]);
  });
  it('converts decimal commas only when they are unambiguous', () => {
    expect(parseTable('a;b\n1,5;2,25\n2,5;3')).toEqual([['a', 'b'], ['1.5', '2.25'], ['2.5', '3']]);
    expect(parseTable('1\t1,234,567\n2\t2,000')).toEqual([['1', '1234567'], ['2', '2000']]);
    expect(parseTable('1\t1,234\n2\t2,000')).toEqual([['1', '1,234'], ['2', '2,000']]); // left to be flagged
  });
  it('keeps blank cells in place', () => expect(parseTable('1\t\t3\n\t5\t')).toEqual([['1', '', '3'], ['', '5', '']]));
  it('works out which column is which', () => {
    expect(guessRoles(['Time', 'Mass', 'Mass error', 'Temp', '±', 'Std'])).toEqual(['x', 'y', 'yerr', 'y', 'yerr', 'yerr']);
    expect(guessRoles(['Time', 'x err', 'Mass', 'SD'])).toEqual(['x', 'xerr', 'y', 'yerr']);
    expect(guessRoles(['t', 'Serum', 'Stderr ratio', 'Used'])).toEqual(['x', 'y', 'y', 'y']);
    const c = columnsFromRows(parseTable('Time,Mass\n1,2'));
    expect(c.map((k) => [k.name, k.role, k.cells])).toEqual([['Time', 'x', ['1']], ['Mass', 'y', ['2']]]);
  });
  it('opens raw data saved by version 1, in both of its formats', () => {
    const p = parseLegacy('Plot Title: T\nX Label: Time\nY Label: Mass\n\nData: Run 1\nX Data:[1.0, 2.0]\nY Data:[3.0, 4.0]\nX Errors:[]\nY Errors:[0.1, 0.2]\n\nData: Data 2\nX Data:[]\nY Data:[]\nX Errors:[]\nY Errors:[]\n')!;
    expect(p.figure.title).toBe('T');
    expect(p.columns.map((c) => c.role)).toEqual(['x', 'y', 'yerr']);
    const q = parseLegacy('Data: Run 1\n[1.0, 2.0]\n[3.0, 4.0]\n\nData: Run 2\n[1.0, 2.0]\n[5.0, 6.0]\n')!;
    expect(q.columns.map((c) => c.role)).toEqual(['x', 'y', 'y']);
    expect(parseLegacy('a,b\n1,2')).toBeNull();
  });
  it('round-trips CSV', () => {
    const rows = [['a,b', 'c"d'], ['1', '2']];
    expect(parseTable(toDelimited(rows, ','))).toEqual(rows);
  });
});

describe('nothing is dropped in silence', () => {
  const text = (p: Project) => extract(p).issues.map((i) => i.text).join('\n');
  it('flags typos and points at the cell', () => {
    const e = extract(proj(newColumn('x', '', ['1', '2', '3']), newColumn('y', '', ['2', '4', '8O'])));
    expect(e.series[0]!.y).toEqual([2, 4]);
    expect(e.issues[0]).toMatchObject({ level: 'error', cell: { row: 2, col: 1 } });
  });
  it('flags unequal lengths but still plots the pairs', () => {
    const p = proj(newColumn('x', '', ['1', '2', '3', '4']), newColumn('y', 'm', ['2', '4', '6']));
    expect(extract(p).series[0]!.x).toEqual([1, 2, 3]);
    expect(text(p)).toContain('1 X value has no Y (B4)');
  });
  it('plots error bars given for only one axis', () => {
    const s = extract(proj(newColumn('x', '', ['1', '2']), newColumn('y', '', ['2', '4']), newColumn('yerr', '', ['1', '1']))).series[0]!;
    expect(s.ey).toEqual([1, 1]); expect(s.ex).toBeNull();
  });
  it('reports missing and negative errors', () => {
    const t = text(proj(newColumn('x', '', ['1', '2']), newColumn('y', '', ['2', '4']), newColumn('yerr', '', ['-1'])));
    expect(t).toContain('can’t be negative'); expect(t).toContain('no error value (C2)');
  });
  it('treats text and dates as their own kinds of axis', () => {
    expect(extract(proj(newColumn('x', '', ['ctl', 'drug']), newColumn('y', '', ['2', '4'])))).toMatchObject({ xKind: 'category', categories: ['ctl', 'drug'], issues: [] });
    expect(extract(proj(newColumn('x', '', ['2024-01-01', '2024-01-02']), newColumn('y', '', ['2', '4']))).xKind).toBe('date');
  });
});

describe('formulas', () => {
  const run = (s: string, env = {}) => compile(s).eval(env);
  it('follows the usual rules', () => {
    expect(run('2+3*4^2')).toBe(50); expect(run('-2^2')).toBe(-4); expect(run('2^3^2')).toBe(512);
    expect(run('2x(x+1)', { x: 3 })).toBe(24); expect(run('1/2x', { x: 4 })).toBe(2); expect(run('2^-1')).toBe(0.5);
    expect(run('sd(1,2,3)')).toBe(1); expect(run('log(100)+ln(e)')).toBe(3);
  });
  it('rejects nonsense and never reaches JavaScript', () => {
    for (const s of ['', '1+', '(1', 'foo(1)', '1 $ 2', 'sd(1)', 'constructor(1)', 'sin(1,2)']) expect(() => compile(s), s).toThrow();
    expect(compile('constructor').eval({})).toBeNaN();
  });
  it('calculates columns in any order and catches loops', () => {
    const f = (role: 'y' | 'none', formula: string) => ({ ...newColumn(role), formula });
    const e = extract(proj(newColumn('x', '', ['1', '2']), f('y', 'C*2'), f('none', 'A+1')));
    expect(e.series[0]!.y).toEqual([4, 6]);
    expect(extract(proj(newColumn('x', '', ['1']), f('y', 'C'), f('y', 'B'))).issues[0]!.text).toContain('refers back to itself');
  });
});

describe('project files', () => {
  it('round-trips', () => {
    const p = newProject();
    p.columns[1]!.cells = ['1', 'x'];
    p.columns[1]!.style.fit = { ...p.columns[1]!.style.fit, model: 'gaussian', from: 2 };
    p.figure.x.max = 5; p.figure.refs = [{ id: 'q', axis: 'x', value: 2, label: 'a' }];
    const q = deserialize(serialize(p));
    const strip = (v: Project) => JSON.stringify(v, (k, x) => (k === 'id' ? 0 : x));
    expect(strip(q)).toBe(strip(p));
  });
  it('repairs damaged values and refuses other files', () => {
    const q = deserialize('{"app":"SimpleGraph","version":2,"columns":[{"role":"evil","cells":[1,null],"style":{"color":"\\"><script>","size":"big","fit":{"model":"toString"}}}],"figure":{"widthMm":1e9,"palette":"constructor","x":5}}');
    expect(q.columns[0]).toMatchObject({ role: 'none', cells: ['1', ''] });
    expect(q.columns[0]!.style).toMatchObject({ color: null, size: 4, fit: { model: 'none' } });
    expect(q.figure).toMatchObject({ widthMm: 1000, palette: 'okabe' });
    expect(() => deserialize('hello')).toThrow(); expect(() => deserialize('{}')).toThrow();
    expect(() => deserialize('{"app":"SimpleGraph","version":3,"columns":[]}')).toThrow(/newer/);
  });
});
