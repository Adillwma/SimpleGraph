import { runFit, type FitOutcome } from './fit';
import { PALETTES } from './project';
import { layoutText, line, MM, pushCircle, rect, text, type Node, type PathNode, type Rect, type Scene, type Seg } from './scene';
import { extent, quantile, t95 } from './stats';
import { extract, type Extracted, type Series } from './table';
import { dateTicks, linearTicks, logTicks, type Ticks } from './ticks';
import type { Axis, Dash, Issue, Marker, Project } from './types';

export interface Hit { series: string; col: number; row: number; px: number; py: number; x: number; y: number; excluded: boolean }

export interface Built {
  scene: Scene;
  plot: Rect;
  data: Extracted;
  fits: Map<string, FitOutcome>;
  colors: Map<string, string>;
  issues: Issue[];
  hits: Hit[];
  labels: { x: string; y: string; y2: string };
  limits: { x: [number, number]; y: [number, number]; y2: [number, number] };
  legend: Rect | null;
  hasRight: boolean;
}

const DASHES: Record<Dash, number[]> = { solid: [], dash: [4, 2.5], dot: [1, 2], dashdot: [5, 2, 1, 2] };
const dashOf = (d: Dash, w: number) => (d === 'solid' ? undefined : DASHES[d].map((v) => v * Math.max(0.7, w)));

// --- fits are cached, so changing a colour or label never refits -----------------------
const fitCache = new Map<string, { key: string; s: Series; r: FitOutcome }>();
const same = (a: number[] | null, b: number[] | null) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]));
function fitFor(s: Series): FitOutcome {
  const { legend: _l, band: _b, extend: _e, ...rest } = s.style.fit;
  const key = JSON.stringify(rest);
  const hit = fitCache.get(s.id);
  if (hit && hit.key === key && same(hit.s.x, s.x) && same(hit.s.y, s.y) && same(hit.s.ey, s.ey)) return hit.r;
  const r = runFit(s.style.fit, s.x, s.y, s.ey);
  if (fitCache.size > 200) fitCache.clear();
  fitCache.set(s.id, { key, s, r });
  return r;
}

interface Scale { lo: number; hi: number; log: boolean; map: (v: number) => number; ok: (v: number) => boolean }
function scale(lo: number, hi: number, log: boolean, a: number, b: number): Scale {
  const t = log ? Math.log10 : (v: number) => v;
  const l = t(lo), k = (b - a) / (t(hi) - l);
  return { lo, hi, log, map: (v) => a + (t(v) - l) * k, ok: (v) => Number.isFinite(v) && (!log || v > 0) };
}

function limits(axis: Axis, name: string, range: [number, number] | null, positive: [number, number] | null, pad: [number, number], issues: Issue[]): [number, number] {
  const log = axis.scale === 'log';
  const src = log ? positive : range;
  let lo: number, hi: number;
  if (!src) [lo, hi] = log ? [1, 10] : [0, 1];
  else {
    [lo, hi] = src;
    if (log) {
      const r = Math.log10(hi / lo) || 1;
      lo /= 10 ** (r * 0.05); hi *= 10 ** (r * 0.05);
    } else {
      const r = hi - lo || Math.abs(hi) * 0.2 || 1;
      lo -= r * pad[0]; hi += r * pad[1];
      if (range![0] === range![1]) { lo = src[0] - r / 2; hi = src[1] + r / 2; }
    }
  }
  const min = axis.min !== null && log && axis.min <= 0 ? null : axis.min;
  const max = axis.max !== null && log && axis.max <= 0 ? null : axis.max;
  if (min !== axis.min || max !== axis.max) issues.push({ level: 'warn', text: `${name} axis: a log scale can’t start at or below zero, so that limit is ignored` });
  const a = min ?? lo, b = max ?? hi;
  if (a < b) return [a, b];
  if (min !== null && max !== null) { issues.push({ level: 'error', text: `${name} axis: the minimum must be below the maximum, so automatic limits are used` }); return [lo, hi]; }
  // One fixed end lies beyond the data: keep it and open the other side.
  const r = hi - lo;
  return min !== null ? [min, log ? min * 10 : min + r] : [log ? max! / 10 : max! - r, max!];
}

function markerPath(d: Seg, m: Marker, x: number, y: number, r: number) {
  switch (m) {
    case 'circle': pushCircle(d, x, y, r); break;
    case 'square': { const a = r * 0.89; d.push(...rect(x - a, y - a, 2 * a, 2 * a)); break; }
    case 'triangle': d.push(0, x, y - r * 1.2, 1, x + r * 1.1, y + r * 0.75, 1, x - r * 1.1, y + r * 0.75, 3); break;
    case 'diamond': d.push(0, x, y - r * 1.25, 1, x + r * 1.1, y, 1, x, y + r * 1.25, 1, x - r * 1.1, y, 3); break;
    case 'cross': { const a = r * 0.9; d.push(0, x - a, y - a, 1, x + a, y + a, 0, x + a, y - a, 1, x - a, y + a); break; }
    case 'plus': d.push(0, x - r * 1.15, y, 1, x + r * 1.15, y, 0, x, y - r * 1.15, 1, x, y + r * 1.15); break;
  }
}

const AXIS = '#000000';
const LINE = 0.75;

export function buildFigure(p: Project): Built {
  const fig = p.figure;
  const data = extract(p);
  const issues = [...data.issues];
  const W = fig.widthMm * MM, H = fig.heightMm * MM;
  const fs = fig.fontSize, small = fs * 0.9, font = fig.font;
  const palette = PALETTES[fig.palette]!.colors;
  const nodes: Node[] = [{ t: 'path', d: rect(0, 0, W, H), fill: '#ffffff', tag: 'paper' }];
  const colors = new Map<string, string>();
  data.series.forEach((s, i) => colors.set(s.id, s.style.color ?? palette[i % palette.length]!));
  const color = (s: Series) => colors.get(s.id)!;
  const shown = data.series.filter((s) => s.style.visible && s.x.length + s.out.length > 0);
  const xy = fig.kind === 'xy';

  // --- fits ---------------------------------------------------------------------------
  const fits = new Map<string, FitOutcome>();
  if (xy) for (const s of data.series) {
    if (s.style.fit.model === 'none' || !s.x.length) continue;
    fits.set(s.id, data.xKind === 'date' || data.xKind === 'category'
      ? { ok: false, error: `Fits need numbers on the X axis, not ${data.xKind === 'date' ? 'dates' : 'text'}.` } : fitFor(s));
  }
  for (const s of shown) {
    const f = fits.get(s.id);
    if (!f) continue;
    if (!f.ok) issues.push({ level: 'error', text: `${s.name}: no fit drawn. ${f.error}` });
    else for (const w of f.warnings) issues.push({ level: 'warn', text: `${s.name} fit: ${w}` });
  }

  // --- data ranges ----------------------------------------------------------------------
  const hist = fig.kind === 'histogram' ? histogram(shown, fig.bins) : null;
  const boxes = fig.kind === 'box' ? shown.filter((s) => s.y.length).map(boxStats) : null;
  const categories = boxes ? boxes.map((b) => b.s.name) : data.xKind === 'category' && xy ? data.categories : null;
  const isDate = xy && data.xKind === 'date';
  const xAxis: Axis = categories || isDate ? { ...fig.x, scale: 'linear' } : fig.x;
  const bars = xy ? shown.filter((s) => s.style.draw === 'bar') : [];

  const range = (vals: Iterable<number>): { all: [number, number] | null; pos: [number, number] | null } => {
    const a = [...vals].filter(Number.isFinite);
    return { all: extent(a), pos: extent(a.filter((v) => v > 0)) };
  };
  function* xs() {
    if (hist) { yield hist.edges[0]!; yield hist.edges.at(-1)!; return; }
    for (const s of shown) {
      for (let i = 0; i < s.x.length; i++) { const e = s.ex?.[i] ?? 0; yield s.x[i]!; if (e) { yield s.x[i]! - e; yield s.x[i]! + e; } }
      for (const o of s.out) yield o.x;
    }
  }
  function* ys(side: 'left' | 'right') {
    if (hist) { yield 0; for (const c of hist.counts) yield* c; return; }
    for (const s of shown) {
      if (s.style.axis !== side && xy) continue;
      const ax = side === 'left' ? fig.y : fig.y2;
      for (let i = 0; i < s.y.length; i++) { const e = s.ey?.[i] ?? 0; yield s.y[i]!; if (e && xy) { yield s.y[i]! - e; yield s.y[i]! + e; } }
      for (const o of s.out) yield o.y;
      if (xy && (s.style.draw === 'bar' || s.style.draw === 'area') && ax.scale === 'linear') yield 0;
      const f = fits.get(s.id);
      const r = extent(s.x);
      if (f?.ok && r) { // include the curve, but don't let a runaway one set the scale
        const ry = extent(s.y)!;
        const room = ry[1] - ry[0];
        for (let i = 0; i <= 60; i++) { const v = f.f(r[0] + ((r[1] - r[0]) * i) / 60); if (v > ry[0] - room && v < ry[1] + room) yield v; }
      }
    }
  }
  const hasRight = xy && shown.some((s) => s.style.axis === 'right');
  const hasLeft = !xy || !hasRight || shown.some((s) => s.style.axis === 'left');
  const rx = range(xs());
  const ry = range(ys('left'));
  const ry2 = range(ys('right'));
  const zeroBase = (side: 'left' | 'right', r: [number, number] | null): [number, number] => {
    const base = !!hist || shown.some((s) => xy && s.style.axis === side && (s.style.draw === 'bar' || s.style.draw === 'area'));
    return base && r ? [r[0] === 0 ? 0 : 0.05, r[1] === 0 ? 0 : 0.05] : [0.05, 0.05];
  };
  let xlim: [number, number];
  if (categories) xlim = [-0.6, Math.max(1, categories.length) - 0.4];
  else {
    let pad = hist ? 0.02 : 0.05;
    if (bars.length && rx.all) {
      const u = [...new Set(bars.flatMap((s) => s.x))].sort((a, b) => a - b);
      let gap = Infinity;
      for (let i = 1; i < u.length; i++) gap = Math.min(gap, u[i]! - u[i - 1]!);
      if (Number.isFinite(gap)) pad = Math.max(pad, (gap * 0.55) / (rx.all[1] - rx.all[0]));
    }
    xlim = limits(xAxis, 'X', rx.all, rx.pos, [pad, pad], issues);
  }
  const ylim = limits(fig.y, 'Y', ry.all, ry.pos, zeroBase('left', ry.all), issues);
  const y2lim = limits(fig.y2, 'Right Y', ry2.all, ry2.pos, zeroBase('right', ry2.all), issues);
  if (xy) {
    const hidden = shown.reduce((n, s) => {
      const ly = (s.style.axis === 'left' ? fig.y : fig.y2).scale === 'log';
      const lx = xAxis.scale === 'log';
      return n + s.x.filter((v, i) => (lx && v <= 0) || (ly && s.y[i]! <= 0)).length;
    }, 0);
    if (hidden) issues.push({ level: 'warn', text: `${hidden} point${hidden > 1 ? 's are' : ' is'} zero or negative and can’t be shown on a log axis` });
  }

  // --- labels: blank means automatic, a single space means none ---------------------------
  const xCol = shown.find((s) => s.xCol !== null)?.xCol;
  const only = (side: 'left' | 'right') => { const a = shown.filter((s) => s.style.axis === side); return a.length === 1 ? p.columns[a[0]!.col]!.name : ''; };
  const auto = {
    x: hist ? (shown.length === 1 ? p.columns[shown[0]!.col]!.name : 'Value') : boxes ? '' : xCol !== undefined && xCol !== null ? p.columns[xCol]!.name : '',
    y: hist ? 'Count' : boxes ? '' : only('left'), y2: only('right'),
  };
  const labels = { x: fig.x.label || auto.x, y: fig.y.label || auto.y, y2: fig.y2.label || auto.y2 };
  const has = (s: string) => s.trim() !== '';

  // --- layout -------------------------------------------------------------------------------
  const tickLen = fs * 0.4, gap = fs * 0.35, edge = fs * 0.8;
  const outTick = fig.ticks === 'out' ? tickLen : 0;
  const showTitle = has(fig.title);
  const showRes = xy && fig.residuals && shown.some((s) => fits.get(s.id)?.ok);
  const entries = legendEntries(p, shown, fits, color, !!boxes);
  const legendOn = fig.legend !== 'off' && entries.length > 0 && !(fig.legend === 'auto' && entries.length < 2);
  const legendSize = entries.reduce((s, e) => ({ w: Math.max(s.w, layoutText(e.label, small, font).w), h: s.h + small * 1.4 }), { w: 0, h: 0 });
  const swatch = small * 2.2;
  const lw = legendSize.w + swatch + small * 1.5, lh = legendSize.h + small * 0.6;

  const top = edge + (showTitle ? fs * 1.15 + gap * 1.6 : 0);
  const bottom = edge + (has(labels.x) ? fs + gap * 1.4 : 0) + small + gap + outTick;
  const innerH = Math.max(10, H - top - bottom);
  const resH = showRes ? innerH * 0.24 : 0;
  const plotH = innerH - (showRes ? resH + fs * 0.8 : 0);

  const ticksFor = (a: Axis, lim: [number, number], px: number, per: number): Ticks =>
    (a.scale === 'log' ? logTicks : linearTicks)(lim[0], lim[1], Math.max(2, Math.min(10, px / per)));
  const yt = ticksFor(fig.y, ylim, plotH, fs * 3.2);
  const y2t = ticksFor(fig.y2, y2lim, plotH, fs * 3.2);
  const resLim = showRes ? residualRange(shown, fits) : ([-1, 1] as [number, number]);
  const resT = linearTicks(resLim[0], resLim[1], 3);
  const widest = (t: Ticks) => Math.max(0, ...t.major.map((m) => layoutText(m.label, small, font).w));
  const left = edge + (has(labels.y) && hasLeft ? fs + gap * 1.4 : 0) + Math.max(hasLeft ? widest(yt) : 0, showRes ? widest(resT) : 0) + gap + outTick;
  // Half of the last x label hangs past the end of the axis.
  const overhang = categories || isDate || hasRight ? 0 : widest(ticksFor(xAxis, xlim, W - left - edge, fs * 5)) / 2;
  const right = Math.max(edge * 1.2, overhang + edge * 0.5) + (hasRight ? widest(y2t) + gap + outTick + (has(labels.y2) ? fs + gap * 1.4 : 0) : 0) + (legendOn && fig.legend === 'outside' ? lw + gap * 2 : 0);
  // Room for a "×10^n" above the axis when there's no title
  const multTop = (hasLeft && yt.multiplier) || (hasRight && y2t.multiplier) ? small * 1.1 : 0;
  const box: Rect = { x: left, y: top + multTop, w: Math.max(10, W - left - right), h: Math.max(10, plotH - multTop) };
  const resBox: Rect = { x: box.x, y: box.y + box.h + fs * 0.8, w: box.w, h: resH };
  const base = showRes ? resBox.y + resBox.h : box.y + box.h;

  const flip = (a: Axis, lo: number, hi: number): [number, number] => (a.reversed ? [hi, lo] : [lo, hi]);
  const X = scale(...xlim, xAxis.scale === 'log', ...flip(xAxis, box.x, box.x + box.w));
  const Y = scale(...ylim, fig.y.scale === 'log', ...flip(fig.y, box.y + box.h, box.y));
  const Y2 = scale(...y2lim, fig.y2.scale === 'log', ...flip(fig.y2, box.y + box.h, box.y));
  const yOf = (s: Series) => (s.style.axis === 'right' ? Y2 : Y);

  let xt: Ticks;
  if (categories) {
    const width = Math.max(0, ...categories.slice(0, 200).map((c) => layoutText(c, small, font).w)) + small * 0.6;
    const every = Math.max(1, Math.ceil(width / (box.w / Math.max(1, xlim[1] - xlim[0]))));
    xt = { major: categories.map((label, v) => ({ v, label })).filter((t) => t.v % every === 0), minor: [], multiplier: '' };
    if (every > 1) issues.push({ level: 'info', text: `Only every ${every === 2 ? 'second' : every === 3 ? 'third' : `${every}th`} X label fits. Make the figure wider to show them all` });
  } else if (isDate) xt = dateTicks(xlim[0], xlim[1], Math.max(2, box.w / (fs * 6)));
  else xt = ticksFor(xAxis, xlim, box.w, fs * 5);

  // --- grid ----------------------------------------------------------------------------------
  if (fig.grid > 0) {
    const d: Seg = [];
    if (!categories) for (const t of xt.major) d.push(...line(X.map(t.v), box.y, X.map(t.v), box.y + box.h));
    for (const t of (hasLeft ? yt : y2t).major) { const v = (hasLeft ? Y : Y2).map(t.v); d.push(...line(box.x, v, box.x + box.w, v)); }
    nodes.push({ t: 'path', d, stroke: '#9a9a9a', width: 0.5, opacity: fig.grid });
  }

  // --- data ----------------------------------------------------------------------------------
  const hits: Hit[] = [];
  const clip: Rect = { x: box.x, y: box.y, w: box.w, h: box.h };
  // Markers sitting on the frame should not be cut in half.
  const inside = (x: number, y: number) => x >= box.x - 0.5 && x <= box.x + box.w + 0.5 && y >= box.y - 0.5 && y <= box.y + box.h + 0.5;

  if (hist) {
    hist.counts.forEach((c, k) => {
      const s = shown[k]!;
      const d: Seg = [];
      const y0 = Math.min(box.y + box.h, Math.max(box.y, Y.log ? Y.map(Y.lo) : Y.map(0)));
      c.forEach((n, i) => {
        if (!n || (X.log && hist.edges[i]! <= 0)) return;
        const a = X.map(hist.edges[i]!), b = X.map(hist.edges[i + 1]!);
        d.push(...rect(Math.min(a, b), Math.min(y0, Y.map(n)), Math.abs(b - a), Math.abs(y0 - Y.map(n))));
      });
      nodes.push({ t: 'path', d, fill: color(s), stroke: '#ffffff', width: 0.4, opacity: (shown.length > 1 ? 0.6 : 0.9) * s.style.opacity, clip, tag: `series:${s.id}` });
    });
  } else if (boxes) drawBoxes(nodes, boxes, X, Y, color, clip);
  else {
    const px = [...new Set(bars.flatMap((s) => s.x.filter(X.ok).map(X.map)))].sort((a, b) => a - b);
    let space = categories ? box.w / (xlim[1] - xlim[0]) : box.w / 4;
    for (let i = 1; i < px.length; i++) space = Math.min(space, px[i]! - px[i - 1]!);
    const barW = bars.length ? (space * 0.8) / bars.length : 0;

    for (const s of [...shown.filter((v) => v.style.draw === 'area'), ...bars, ...shown.filter((v) => v.style.draw !== 'bar' && v.style.draw !== 'area')]) {
      const st = s.style, c = color(s), ys = yOf(s), tag = `series:${s.id}`, op = st.opacity;
      const bar = bars.indexOf(s);
      const off = bar < 0 ? 0 : (bar - (bars.length - 1) / 2) * barW;
      const n = s.x.length;
      const pxs = new Float64Array(n), pys = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const ok = X.ok(s.x[i]!) && ys.ok(s.y[i]!);
        pxs[i] = ok ? X.map(s.x[i]!) + off : NaN;
        pys[i] = ok ? ys.map(s.y[i]!) : NaN;
        if (ok && inside(pxs[i]!, pys[i]!)) hits.push({ series: s.id, col: s.col, row: s.row[i]!, px: pxs[i]!, py: pys[i]!, x: s.x[i]!, y: s.y[i]!, excluded: false });
      }
      const floor = Math.min(box.y + box.h, Math.max(box.y, ys.log ? ys.map(ys.lo) : ys.map(0)));

      if (st.draw === 'bar') {
        const d: Seg = [];
        for (let i = 0; i < n; i++) if (pxs[i] === pxs[i]) d.push(...rect(pxs[i]! - barW / 2, Math.min(floor, pys[i]!), barW, Math.abs(floor - pys[i]!)));
        nodes.push({ t: 'path', d, fill: st.hollow ? '#ffffff' : c, stroke: c, width: st.hollow ? st.width : 0.3, opacity: op, clip, tag });
      } else if (st.draw !== 'points') {
        const d = thinLine(pxs, pys, st.draw === 'step');
        if (st.draw === 'area' && d.length) {
          const fill: Seg = [];
          let start = NaN, lastX = NaN;
          for (let i = 0; i < d.length; i += 3) {
            if (d[i] === 0) { if (start === start) fill.push(1, lastX, floor, 1, start, floor, 3); start = d[i + 1]!; }
            fill.push(d[i]!, d[i + 1]!, d[i + 2]!); lastX = d[i + 1]!;
          }
          fill.push(1, lastX, floor, 1, start, floor, 3);
          nodes.push({ t: 'path', d: fill, fill: c, opacity: 0.25 * op, clip, tag });
        }
        nodes.push({ t: 'path', d, stroke: c, width: st.width, dash: dashOf(st.dash, st.width), opacity: op, clip, tag });
      }

      if (s.ex || s.ey) {
        const d: Seg = [];
        const cap = Math.max(1.2, st.size * 0.55);
        for (let i = 0; i < n; i++) {
          const x = pxs[i]!, y = pys[i]!;
          if (x !== x || x < box.x - 0.5 || x > box.x + box.w + 0.5) continue;
          const ey = s.ey?.[i] ?? 0, ex = s.ex?.[i] ?? 0;
          if (ey > 0) {
            const up = ys.map(s.y[i]! + ey);
            const low = s.y[i]! - ey;
            const open = ys.log && low <= 0; // the lower bar runs off a log axis
            const dn = open ? (fig.y.reversed ? box.y : box.y + box.h) : ys.map(low);
            d.push(...line(x, up, x, dn), ...line(x - cap, up, x + cap, up));
            if (!open) d.push(...line(x - cap, dn, x + cap, dn));
          }
          if (ex > 0) {
            const hi = X.map(s.x[i]! + ex) + off;
            const low = s.x[i]! - ex;
            const open = X.log && low <= 0;
            const lo = open ? (xAxis.reversed ? box.x + box.w : box.x) : X.map(low) + off;
            d.push(...line(lo, y, hi, y), ...line(hi, y - cap, hi, y + cap));
            if (!open) d.push(...line(lo, y - cap, lo, y + cap));
          }
        }
        nodes.push({ t: 'path', d, stroke: st.draw === 'bar' && !st.hollow ? '#333333' : c, width: Math.max(0.5, st.width * 0.7), opacity: op, clip, tag });
      }

      if (st.draw === 'points' || st.draw === 'both') {
        const d: Seg = [];
        const r = st.size / 2;
        for (let i = 0; i < n; i++) if (inside(pxs[i]!, pys[i]!)) markerPath(d, st.marker, pxs[i]!, pys[i]!, r);
        const open = st.marker === 'cross' || st.marker === 'plus';
        nodes.push({ t: 'path', d, fill: open ? undefined : st.hollow ? '#ffffff' : c, stroke: open || st.hollow ? c : undefined, width: Math.max(0.6, st.size * 0.18), opacity: op, tag });
      }
      if (s.out.length) {
        const d: Seg = [];
        for (const o of s.out) {
          if (!X.ok(o.x) || !ys.ok(o.y)) continue;
          const x = X.map(o.x) + off, y = ys.map(o.y);
          if (!inside(x, y)) continue;
          markerPath(d, 'cross', x, y, Math.max(1.8, st.size / 2));
          hits.push({ series: s.id, col: s.col, row: o.row, px: x, py: y, x: o.x, y: o.y, excluded: true });
        }
        nodes.push({ t: 'path', d, stroke: '#a0a0a0', width: 0.8, tag });
      }
    }

    // fit curves on top of the data
    for (const s of shown) {
      const f = fits.get(s.id);
      const r = extent(s.x);
      if (!f?.ok || !r) continue;
      const ys = yOf(s), spec = s.style.fit;
      const [a, b] = spec.extend ? xlim : [Math.max(r[0], spec.from ?? r[0]), Math.min(r[1], spec.to ?? r[1])];
      const N = 400;
      const at = (i: number) => (X.log ? 10 ** (Math.log10(Math.max(a, X.lo)) + (Math.log10(b / Math.max(a, X.lo)) * i) / N) : a + ((b - a) * i) / N);
      const mid: Seg = [], upper: number[][] = [], lower: number[][] = [];
      const t = spec.band && f.dof > 0 ? t95(f.dof) : 0;
      let pen = false;
      // Keep runaway values finite: PDF viewers reject enormous coordinates.
      const safe = (v: number) => Math.min(H * 20, Math.max(-H * 20, v));
      for (let i = 0; i <= N; i++) {
        const x = at(i), v = f.f(x);
        if (!ys.ok(v) || !X.ok(x)) { pen = false; continue; }
        mid.push(pen ? 1 : 0, X.map(x), safe(ys.map(v)));
        pen = true;
        if (t) {
          const e = f.seAt(x) * t;
          if (Number.isFinite(e)) {
            upper.push([X.map(x), safe(ys.map(v + e))]);
            lower.push([X.map(x), safe(ys.ok(v - e) ? ys.map(v - e) : box.y + box.h)]);
          }
        }
      }
      if (upper.length) {
        const d: Seg = [];
        [...upper, ...lower.reverse()].forEach((q, i) => d.push(i ? 1 : 0, q[0]!, q[1]!));
        d.push(3);
        nodes.push({ t: 'path', d, fill: color(s), opacity: 0.16, clip, tag: `series:${s.id}` });
      }
      nodes.push({ t: 'path', d: mid, stroke: color(s), width: Math.max(1.1, s.style.width), dash: s.style.draw === 'line' || s.style.draw === 'both' ? [4, 2.5] : undefined, clip, tag: `series:${s.id}` });
    }
  }

  // --- reference lines and notes ----------------------------------------------------------------
  for (const r of fig.refs) {
    const s = r.axis === 'x' ? X : Y;
    if (!s.ok(r.value) || r.value < s.lo || r.value > s.hi) continue;
    const v = s.map(r.value);
    nodes.push({ t: 'path', d: r.axis === 'x' ? line(v, box.y, v, box.y + box.h) : line(box.x, v, box.x + box.w, v), stroke: '#555555', width: 0.8, dash: [3, 2], tag: 'figure' });
    if (r.label) nodes.push(r.axis === 'x'
      ? text(r.label, v + small * 0.95, box.y + small * 0.5, { size: small, font, color: '#555555', rotate: -90, align: 'end', tag: 'figure' })
      : text(r.label, box.x + box.w - small * 0.5, v - small * 0.35, { size: small, font, color: '#555555', align: 'end', tag: 'figure' }));
  }

  // --- frame, ticks and labels -------------------------------------------------------------------
  const frame = (b: Rect, rightAxis: boolean): Seg => {
    if (fig.frame === 'box') return rect(b.x, b.y, b.w, b.h);
    return [...(hasLeft ? [0, b.x, b.y, 1, b.x, b.y + b.h] : [0, b.x, b.y + b.h]), 1, b.x + b.w, b.y + b.h, ...(rightAxis ? [1, b.x + b.w, b.y] : [])];
  };
  const axisLines: Seg = [];
  const dir = fig.ticks === 'out' ? 1 : -1;
  const xticks = (b: Rect, labelled: boolean) => {
    const y = b.y + b.h;
    for (const t of xt.major) {
      const x = X.map(t.v);
      if (!categories) axisLines.push(...line(x, y, x, y + dir * tickLen));
      if (!categories && fig.ticks === 'in' && fig.frame === 'box') axisLines.push(...line(x, b.y, x, b.y + tickLen));
      if (labelled) nodes.push(text(t.label, x, y + outTick + gap + small * 0.78, { size: small, font, align: 'middle', tag: 'xaxis' }));
    }
    if (fig.minorTicks || X.log) for (const v of xt.minor) axisLines.push(...line(X.map(v), y, X.map(v), y + dir * tickLen * 0.55));
  };
  const yticks = (b: Rect, t: Ticks, s: Scale, side: 'left' | 'right', tag: string) => {
    const x = side === 'left' ? b.x : b.x + b.w;
    const d = side === 'left' ? -dir : dir;
    for (const m of t.major) {
      const y = s.map(m.v);
      axisLines.push(...line(x, y, x + d * tickLen, y));
      if (fig.ticks === 'in' && fig.frame === 'box' && !hasRight) axisLines.push(...line(b.x + b.w, y, b.x + b.w - tickLen, y));
      nodes.push(text(m.label, side === 'left' ? x - outTick - gap : x + outTick + gap, y + small * 0.34, { size: small, font, align: side === 'left' ? 'end' : 'start', tag }));
    }
    if (fig.minorTicks || s.log) for (const v of t.minor) axisLines.push(...line(x, s.map(v), x + d * tickLen * 0.55, s.map(v)));
  };
  axisLines.push(...frame(box, hasRight));
  xticks(box, !showRes);
  if (hasLeft) yticks(box, yt, Y, 'left', 'yaxis');
  if (hasRight) yticks(box, y2t, Y2, 'right', 'y2axis');
  if (hasLeft && yt.multiplier) nodes.push(text(yt.multiplier, box.x, box.y - small * 0.45, { size: small, font, tag: 'yaxis' }));
  if (hasRight && y2t.multiplier) nodes.push(text(y2t.multiplier, box.x + box.w, box.y - small * 0.45, { size: small, font, align: 'end', tag: 'y2axis' }));

  if (showRes) {
    axisLines.push(...frame(resBox, false));
    xticks(resBox, true);
    const R = scale(...resLim, false, resBox.y + resBox.h, resBox.y);
    yticks(resBox, resT, R, 'left', 'yaxis');
    nodes.push({ t: 'path', d: line(resBox.x, R.map(0), resBox.x + resBox.w, R.map(0)), stroke: '#777777', width: 0.6, dash: [3, 2] });
    for (const s of shown) {
      const f = fits.get(s.id);
      if (!f?.ok) continue;
      const d: Seg = [];
      s.x.forEach((x, i) => {
        const q = X.ok(x) ? X.map(x) : NaN, v = R.map(s.y[i]! - f.f(x));
        if (q >= resBox.x - 0.5 && q <= resBox.x + resBox.w + 0.5 && Number.isFinite(v)) markerPath(d, 'circle', q, v, Math.min(2, s.style.size / 2));
      });
      nodes.push({ t: 'path', d, fill: color(s), tag: `series:${s.id}` });
    }
    nodes.push(text('Residual', edge + fs * 0.8, resBox.y + resBox.h / 2, { size: small, font, align: 'middle', rotate: -90 }));
  }
  nodes.push({ t: 'path', d: axisLines, stroke: AXIS, width: LINE });

  if (has(labels.x)) nodes.push(text(labels.x, box.x + box.w / 2, H - edge - fs * 0.15, { size: fs, font, align: 'middle', tag: 'xlabel' }));
  if (xt.multiplier) nodes.push(text(xt.multiplier, box.x + box.w, base + outTick + gap + small * 0.78 + small * 1.25, { size: small, font, align: 'end', tag: 'xaxis' }));
  if (hasLeft && has(labels.y)) nodes.push(text(labels.y, edge + fs * 0.8, box.y + box.h / 2, { size: fs, font, align: 'middle', rotate: -90, tag: 'ylabel' }));
  if (hasRight && has(labels.y2)) {
    const lx = box.x + box.w + outTick + gap + widest(y2t) + gap * 1.4;
    nodes.push(text(labels.y2, lx + fs * 0.2, box.y + box.h / 2, { size: fs, font, align: 'middle', rotate: 90, tag: 'y2label' }));
  }
  if (showTitle) nodes.push(text(fig.title, box.x + box.w / 2, edge + fs * 0.95, { size: fs * 1.15, font, bold: true, align: 'middle', tag: 'title' }));

  // --- legend --------------------------------------------------------------------------------------
  let legend: Rect | null = null;
  if (legendOn) {
    const m = fs * 0.6;
    const corner = {
      tl: [box.x + m, box.y + m], tr: [box.x + box.w - lw - m, box.y + m],
      bl: [box.x + m, box.y + box.h - lh - m], br: [box.x + box.w - lw - m, box.y + box.h - lh - m],
    } as const;
    let at: readonly number[];
    if (fig.legend === 'outside') at = [W - edge - lw, box.y];
    else if (fig.legend === 'custom') at = [box.x + fig.legendXY[0] * box.w, box.y + fig.legendXY[1] * box.h];
    else if (fig.legend === 'auto') {
      // the corner that covers the fewest points and the least curve
      const curves: number[][] = [];
      for (const n of nodes) if (n.t === 'path' && n.tag?.startsWith('series:') && n.stroke && !n.fill) for (let i = 0; i + 2 < n.d.length && curves.length < 4000; i += 3) if (n.d[i]! < 2) curves.push([n.d[i + 1]!, n.d[i + 2]!]);
      const cost = (c: readonly number[]) => {
        const hit = (x: number, y: number) => x > c[0]! - 3 && x < c[0]! + lw + 3 && y > c[1]! - 3 && y < c[1]! + lh + 3;
        return hits.filter((h) => hit(h.px, h.py)).length * 5 + curves.filter((q) => hit(q[0]!, q[1]!)).length;
      };
      at = [corner.tr, corner.tl, corner.br, corner.bl].map((c) => ({ c, k: cost(c) })).reduce((a, b) => (b.k < a.k ? b : a)).c;
    } else at = corner[fig.legend as 'tl'];
    legend = { x: Math.min(W - lw, Math.max(0, at[0]!)), y: Math.min(H - lh, Math.max(0, at[1]!)), w: lw, h: lh };
    nodes.push({ t: 'path', d: rect(legend.x, legend.y, lw, lh), fill: '#ffffff', opacity: fig.legend === 'outside' ? 0 : 0.8, tag: 'legend' });
    entries.forEach((e, i) => {
      const y = legend!.y + small * 0.3 + small * 1.4 * (i + 0.5);
      const x0 = legend!.x + small * 0.4, x1 = x0 + swatch, mid = (x0 + x1) / 2;
      const add = (n: Omit<PathNode, 't'>) => nodes.push({ t: 'path', tag: 'legend', ...n });
      const st = e.s.style;
      if (e.fit) add({ d: line(x0, y, x1, y), stroke: e.color, width: Math.max(1.1, st.width), dash: st.draw === 'line' || st.draw === 'both' ? [4, 2.5] : undefined });
      else if (hist || boxes || st.draw === 'bar' || st.draw === 'area')
        add({ d: rect(mid - small * 0.5, y - small * 0.35, small, small * 0.7), fill: st.hollow && st.draw === 'bar' ? '#ffffff' : e.color, stroke: e.color, width: 0.6, opacity: st.draw === 'area' ? 0.45 : hist && shown.length > 1 ? 0.6 * st.opacity : st.opacity });
      else {
        if (st.draw !== 'points') add({ d: line(x0, y, x1, y), stroke: e.color, width: st.width, dash: dashOf(st.dash, st.width), opacity: st.opacity });
        if (st.draw === 'points' || st.draw === 'both') {
          const d: Seg = [];
          const open = st.marker === 'cross' || st.marker === 'plus';
          markerPath(d, st.marker, mid, y, Math.min(st.size / 2, small * 0.55));
          add({ d, fill: open ? undefined : st.hollow ? '#ffffff' : e.color, stroke: open || st.hollow ? e.color : undefined, width: Math.max(0.6, st.size * 0.18), opacity: st.opacity });
        }
      }
      nodes.push(text(e.label, x1 + small * 0.5, y + small * 0.34, { size: small, font, tag: 'legend' }));
    });
  }
  for (const n of fig.notes) if (n.text) nodes.push(text(n.text, box.x + n.x * box.w, box.y + n.y * box.h, { size: small, font, tag: `note:${n.id}` }));

  return { scene: { w: W, h: H, nodes }, plot: box, data, fits, colors, issues, hits, labels, limits: { x: xlim, y: ylim, y2: y2lim }, legend, hasRight };
}

interface Entry { label: string; color: string; s: Series; fit: boolean }
function legendEntries(p: Project, shown: Series[], fits: Map<string, FitOutcome>, color: (s: Series) => string, box: boolean): Entry[] {
  if (box) return [];
  return shown.filter((s) => s.style.inLegend).flatMap((s) => {
    const f = fits.get(s.id);
    const mode = s.style.fit.legend;
    const out: Entry[] = [{ label: s.name, color: color(s), s, fit: false }];
    if (p.figure.kind === 'xy' && f?.ok && mode !== 'none') out.push({ label: mode === 'name' ? `${f.label} fit` : f.equation, color: color(s), s, fit: true });
    return out;
  });
}

/** Polyline through the points, thinned to what the output can actually resolve. */
function thinLine(x: Float64Array, y: Float64Array, step: boolean): Seg {
  const d: Seg = [];
  let pen = false, py = 0;
  const n = x.length;
  if (n > 5000 && !step) {
    // Per 0.1 pt column keep first, lowest, highest and last, so no spike is lost.
    for (let i = 0; i < n;) {
      if (x[i] !== x[i]) { pen = false; i++; continue; }
      const c = Math.floor(x[i]! * 10);
      let lo = i, hi = i, j = i;
      while (j + 1 < n && Math.floor(x[j + 1]! * 10) === c) { j++; if (y[j]! < y[lo]!) lo = j; if (y[j]! > y[hi]!) hi = j; }
      for (const k of [...new Set([i, lo, hi, j])].sort((a, b) => a - b)) { d.push(pen ? 1 : 0, x[k]!, y[k]!); pen = true; }
      i = j + 1;
    }
    return d;
  }
  for (let i = 0; i < n; i++) {
    if (x[i] !== x[i]) { pen = false; continue; }
    if (pen && step) d.push(1, x[i]!, py);
    d.push(pen ? 1 : 0, x[i]!, y[i]!);
    py = y[i]!;
    pen = true;
  }
  return d;
}

function residualRange(shown: Series[], fits: Map<string, FitOutcome>): [number, number] {
  let m = 0;
  for (const s of shown) { const f = fits.get(s.id); if (f?.ok) s.x.forEach((x, i) => { const r = Math.abs(s.y[i]! - f.f(x)); if (Number.isFinite(r)) m = Math.max(m, r); }); }
  m = m * 1.15 || 1;
  return [-m, m];
}

export function histogram(series: Series[], bins: number | null): { edges: number[]; counts: number[][] } {
  const all = series.flatMap((s) => s.y).sort((a, b) => a - b);
  if (!all.length) return { edges: [0, 1], counts: series.map(() => [0]) };
  let lo = all[0]!, hi = all.at(-1)!;
  if (lo === hi) { lo -= 0.5; hi += 0.5; }
  let n = bins ?? 0;
  if (!n) { // Freedman–Diaconis, falling back to Sturges
    const h = (2 * (quantile(all, 0.75) - quantile(all, 0.25))) / Math.cbrt(all.length);
    n = Math.min(200, Math.max(1, h > 0 ? Math.ceil((hi - lo) / h) : Math.ceil(Math.log2(all.length) + 1)));
  }
  const edges = Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n);
  const counts = series.map((s) => {
    const c = Array<number>(n).fill(0);
    for (const v of s.y) c[Math.min(n - 1, Math.floor(((v - lo) / (hi - lo)) * n))]!++;
    return c;
  });
  return { edges, counts };
}

interface BoxStats { s: Series; q1: number; med: number; q3: number; lo: number; hi: number; mean: number; outliers: number[] }
export function boxStats(s: Series): BoxStats {
  const v = [...s.y].sort((a, b) => a - b);
  const [q1, med, q3] = [quantile(v, 0.25), quantile(v, 0.5), quantile(v, 0.75)];
  const f = 1.5 * (q3 - q1);
  const ins = v.filter((x) => x >= q1 - f && x <= q3 + f);
  return { s, q1, med, q3, lo: ins[0]!, hi: ins.at(-1)!, mean: v.reduce((a, b) => a + b, 0) / v.length, outliers: v.filter((x) => x < q1 - f || x > q3 + f) };
}

function drawBoxes(nodes: Node[], boxes: BoxStats[], X: Scale, Y: Scale, color: (s: Series) => string, clip: Rect) {
  const w = Math.abs(X.map(1) - X.map(0)) * 0.5;
  boxes.forEach((b, i) => {
    const x = X.map(i), c = color(b.s), tag = `series:${b.s.id}`;
    if (Y.log && b.lo <= 0) return;
    const [q1, med, q3, lo, hi] = [b.q1, b.med, b.q3, b.lo, b.hi].map(Y.map) as [number, number, number, number, number];
    nodes.push({ t: 'path', d: rect(x - w / 2, Math.min(q1, q3), w, Math.abs(q1 - q3)), fill: c, opacity: 0.25 * b.s.style.opacity, clip, tag });
    nodes.push({ t: 'path', d: [...rect(x - w / 2, Math.min(q1, q3), w, Math.abs(q1 - q3)), ...line(x, q3, x, hi), ...line(x, q1, x, lo), ...line(x - w / 4, hi, x + w / 4, hi), ...line(x - w / 4, lo, x + w / 4, lo)], stroke: c, width: 1, clip, tag });
    nodes.push({ t: 'path', d: line(x - w / 2, med, x + w / 2, med), stroke: c, width: 2, clip, tag });
    const o: Seg = [];
    for (const v of b.outliers) markerPath(o, 'circle', x, Y.map(v), b.s.style.size / 2);
    if (o.length) nodes.push({ t: 'path', d: o, stroke: c, fill: '#ffffff', width: 0.8, clip, tag });
  });
}
