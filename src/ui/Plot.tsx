import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { columnsFromRows, parseTable } from '../core/importer';
import { fmt } from '../core/numbers';
import type { Built, Hit } from '../core/plot';
import { toSVG } from '../core/render';
import type { Axis, Figure, Issue } from '../core/types';
import { isEmpty } from '../core/project';
import { open } from '../actions';
import { get, moveTo, replaceDoc, set, setExcluded, setFigure, update, useStore } from '../store';
import { Popover, Segmented } from './controls';

const EXAMPLE = `Time (h)\tRun 1\tRun 1 error\tRun 2\tRun 2 error
1\t18\t4\t10\t4\n2\t61\t4\t50\t4\n3\t80\t5\t71\t4\n4\t93\t5\t88\t5\n5\t104\t5\t92\t5
6\t115\t6\t94\t5\n7\t132\t6\t97\t5\n8\t147\t6\t99\t5\n9\t151\t7\t101\t5\n10\t171\t7\t102\t5`;

function example() {
  const columns = columnsFromRows(parseTable(EXAMPLE));
  for (const i of [1, 3]) columns[i]!.style = { ...columns[i]!.style, draw: 'points', fit: { ...columns[i]!.style.fit, model: 'expoff', band: true } };
  const figure = { ...get().project.figure, y: { ...get().project.figure.y, label: 'Mass (kg)' } };
  replaceDoc({ version: 2, columns, figure }, null, 'example', true);
}

type Edit = { key: 'title' | 'x' | 'y' | 'y2' | `note:${string}`; x: number; y: number };
type Box = { x0: number; y0: number; x1: number; y1: number };

export function Plot({ built, stale }: { built: Built; stale: boolean }) {
  const project = useStore((s) => s.project);
  const fig = project.figure;
  const empty = isEmpty(project);
  const { scene, plot } = built;
  const svg = useMemo(() => toSVG(scene, { interactive: true }), [scene]);
  const area = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 400 });
  const [hover, setHover] = useState<Hit | null>(null);
  const [picked, setPicked] = useState<(Hit & { cx: number; cy: number }) | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [zoom, setZoom] = useState<Box | null>(null);
  const drag = useRef<{ kind: 'legend' | 'zoom' | 'note'; id?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: e!.contentRect.width, h: e!.contentRect.height }));
    ro.observe(area.current!);
    return () => ro.disconnect();
  }, []);
  const k = Math.max(0.2, Math.min((size.w - 40) / scene.w, (size.h - 40) / scene.h));
  const at = (e: { clientX: number; clientY: number }) => { const b = paper.current!.getBoundingClientRect(); return { x: (e.clientX - b.left) / k, y: (e.clientY - b.top) / k }; };
  const nearest = (p: { x: number; y: number }) => {
    let best: Hit | null = null, d = (9 / k) ** 2;
    for (const h of built.hits) { const q = (h.px - p.x) ** 2 + (h.py - p.y) ** 2; if (q < d) { d = q; best = h; } }
    return best;
  };
  const tagOf = (e: { target: EventTarget }) => (e.target as Element).closest?.('[data-tag]')?.getAttribute('data-tag') ?? '';
  const inPlot = (p: { x: number; y: number }) => p.x >= plot.x && p.x <= plot.x + plot.w && p.y >= plot.y && p.y <= plot.y + plot.h;

  const down = (e: PointerEvent) => {
    if (e.button !== 0 || edit || empty || (e.target as Element).closest('button')) return;
    const p = at(e), tag = tagOf(e);
    const start = (kind: 'legend' | 'zoom' | 'note', ox: number, oy: number, id?: string) => {
      drag.current = { kind, id, sx: p.x, sy: p.y, ox, oy, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    };
    if (tag === 'legend' && built.legend) start('legend', built.legend.x, built.legend.y);
    else if (tag.startsWith('note:')) { const n = fig.notes.find((v) => `note:${v.id}` === tag); if (n) start('note', n.x, n.y, n.id); }
    else if (inPlot(p)) start('zoom', 0, 0);
  };
  const move = (e: PointerEvent) => {
    const p = at(e), d = drag.current;
    if (!d) { setHover(nearest(p)); return; }
    if (!d.moved && Math.hypot(p.x - d.sx, p.y - d.sy) * k < 5) return;
    d.moved = true;
    setHover(null);
    if (d.kind === 'legend') setFigure({ legend: 'custom', legendXY: [(d.ox + p.x - d.sx - plot.x) / plot.w, (d.oy + p.y - d.sy - plot.y) / plot.h] }, 'legend');
    else if (d.kind === 'note') setFigure({ notes: fig.notes.map((n) => (n.id === d.id ? { ...n, x: d.ox + (p.x - d.sx) / plot.w, y: d.oy + (p.y - d.sy) / plot.h } : n)) }, 'note');
    else {
      const cx = (v: number) => Math.min(plot.x + plot.w, Math.max(plot.x, v)), cy = (v: number) => Math.min(plot.y + plot.h, Math.max(plot.y, v));
      setZoom({ x0: cx(Math.min(d.sx, p.x)), x1: cx(Math.max(d.sx, p.x)), y0: cy(Math.min(d.sy, p.y)), y1: cy(Math.max(d.sy, p.y)) });
    }
  };
  const up = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (empty || (e.target as Element).closest('button')) return;
    if (!d?.moved) { press(e); return; }
    if (d.kind === 'zoom' && zoom && zoom.x1 - zoom.x0 > 4 && zoom.y1 - zoom.y0 > 4) setFigure(zoomed(fig, built, zoom));
    setZoom(null);
  };
  const press = (e: MouseEvent) => {
    const p = at(e);
    const h = nearest(p);
    if (h) { set({ series: h.series, tab: 'series' }); moveTo(h.row, h.col); setPicked({ ...h, cx: e.clientX, cy: e.clientY }); return; }
    const el = document.elementsFromPoint(e.clientX, e.clientY).find((n) => n.getAttribute('data-tag') || n.closest('[data-tag]'));
    const tag = el?.closest('[data-tag]')?.getAttribute('data-tag') ?? '';
    if (tag.startsWith('series:')) set({ series: tag.slice(7), tab: 'series' });
    else if (tag === 'xaxis' || tag === 'yaxis' || tag === 'y2axis') set({ tab: 'axes' });
    else if (tag === 'legend' || tag === 'figure') set({ tab: 'figure' });
    else if (tag === 'title') setEdit({ key: 'title', x: p.x, y: p.y });
    else if (tag === 'xlabel') setEdit({ key: 'x', x: p.x, y: p.y });
    else if (tag === 'ylabel') setEdit({ key: 'y', x: p.x, y: p.y });
    else if (tag === 'y2label') setEdit({ key: 'y2', x: p.x, y: p.y });
  };

  const custom = ([fig.x, fig.y, fig.y2] as Axis[]).some((a) => a.min !== null || a.max !== null);
  const ghost = (key: 'title' | 'x' | 'y', text: string, style: object) => <button type="button" className={`ghost ghost-${key}`} style={style} onClick={() => setEdit({ key, x: key === 'y' ? 0 : scene.w / 2, y: key === 'title' ? 4 : key === 'x' ? scene.h - 10 : scene.h / 2 })}>{text}</button>;
  const shownHit = picked ?? hover;

  return (
    <section className="plot" aria-label="Figure">
      <div className="plot-bar">
        <Segmented label="Kind of figure" value={fig.kind} onChange={(kind) => setFigure({ kind })} options={[
          { v: 'xy', label: 'XY plot' }, { v: 'histogram', label: 'Histogram' }, { v: 'box', label: 'Box plot' }]} />
        {custom && <button type="button" className="quiet" onClick={() => update((p) => ({ ...p, figure: resetZoom(p.figure) }))}>Show all data</button>}
        <span className="dims">{fig.widthMm} × {fig.heightMm} mm</span>
      </div>
      <div className="plot-area" ref={area}>
        <div
          ref={paper} className={`paper ${stale ? 'stale' : ''}`} style={{ width: scene.w * k, height: scene.h * k }}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => setHover(null)}
          onDoubleClick={(e) => {
            const tag = tagOf(e);
            if (tag.startsWith('note:')) { const p = at(e); setEdit({ key: tag as `note:${string}`, x: p.x, y: p.y }); }
            else if (custom && inPlot(at(e)) && !nearest(at(e))) update((p) => ({ ...p, figure: resetZoom(p.figure) }));
          }}
        >
          <div className="svg" role="img" aria-label={describe(built, fig)} dangerouslySetInnerHTML={{ __html: svg }} />
          {shownHit && <div className="ring" style={{ left: shownHit.px * k, top: shownHit.py * k }} />}
          {hover && !picked && <div className="tip" style={{ left: hover.px * k, top: hover.py * k }}><b>{built.data.series.find((s) => s.id === hover.series)?.name}</b> {coords(built, hover)}{hover.excluded ? ' (left out)' : ''}</div>}
          {zoom && <div className="zoom" style={{ left: zoom.x0 * k, top: zoom.y0 * k, width: (zoom.x1 - zoom.x0) * k, height: (zoom.y1 - zoom.y0) * k }} />}
          {!empty && !fig.title.trim() && ghost('title', '+ Title', { top: 2, left: '50%' })}
          {!empty && !built.labels.x.trim() && ghost('x', '+ X label', { bottom: 2, left: '50%' })}
          {!empty && !built.labels.y.trim() && ghost('y', '+ Y label', { left: 2, top: '50%' })}
          {edit && <LabelEditor edit={edit} built={built} k={k} onClose={() => setEdit(null)} />}
          {empty && (
            <div className="start">
              <h2>Paste your data</h2>
              <p>Copy cells from Excel, Origin or a text file, then press <kbd>Ctrl</kbd> <kbd>V</kbd>. The plot appears straight away.</p>
              <div><button type="button" className="primary" onClick={() => void open()}>Open a file</button><button type="button" onClick={example}>Try an example</button></div>
              <small>You can also drop a file here, or type into the table.</small>
            </div>
          )}
        </div>
      </div>
      {!empty && <Issues issues={built.issues} stale={stale} />}
      {picked && (
        <Popover x={picked.cx + 10} y={picked.cy + 10} onClose={() => setPicked(null)} label="Point">
          <div className="menu">
            <div className="menu-title">{coords(built, picked)}</div>
            <button type="button" className="item" onClick={() => { setExcluded([picked.series], picked.row, picked.row, !picked.excluded); setPicked(null); }}>{picked.excluded ? 'Use this point again' : 'Leave this point out'}</button>
          </div>
        </Popover>
      )}
    </section>
  );
}

const resetZoom = (f: Figure): Figure => { const r = (a: Axis) => ({ ...a, min: null, max: null }); return { ...f, x: r(f.x), y: r(f.y), y2: r(f.y2) }; };

/** Limits for a dragged rectangle, rounded to a sensible number of digits. */
function zoomed(f: Figure, b: Built, z: Box): Partial<Figure> {
  const inv = (lim: [number, number], a: Axis, t: number, log: boolean) => {
    const u = a.reversed ? 1 - t : t;
    return log ? 10 ** (Math.log10(lim[0]) + (Math.log10(lim[1]) - Math.log10(lim[0])) * u) : lim[0] + (lim[1] - lim[0]) * u;
  };
  const apply = (a: Axis, lim: [number, number], t0: number, t1: number, whole = false): Axis => {
    const log = a.scale === 'log';
    const v = [inv(lim, a, t0, log), inv(lim, a, t1, log)].sort((p, q) => p - q) as [number, number];
    const digits = whole ? 0 : Math.max(0, Math.min(12, 2 - Math.floor(Math.log10(v[1] - v[0]))));
    const r = v.map((n) => Number(log ? n.toPrecision(3) : n.toFixed(digits)));
    return r[0]! < r[1]! ? { ...a, min: r[0]!, max: r[1]! } : a;
  };
  const tx = (x: number) => (x - b.plot.x) / b.plot.w, ty = (y: number) => 1 - (y - b.plot.y) / b.plot.h;
  const numeric = f.kind === 'histogram' || (f.kind === 'xy' && b.data.xKind !== 'category');
  return {
    ...(numeric ? { x: apply(f.x, b.limits.x, tx(z.x0), tx(z.x1), b.data.xKind === 'date') } : {}),
    y: apply(f.y, b.limits.y, ty(z.y1), ty(z.y0)),
    ...(b.hasRight ? { y2: apply(f.y2, b.limits.y2, ty(z.y1), ty(z.y0)) } : {}),
  };
}

function coords(b: Built, h: Hit): string {
  const x = b.data.xKind === 'category' ? b.data.categories[h.x] : b.data.xKind === 'date' ? new Date(h.x).toISOString().slice(0, 16).replace('T', ' ').replace(' 00:00', '') : fmt(h.x);
  return `${x}, ${fmt(h.y)}`;
}

const describe = (b: Built, f: Figure) => `${f.title || 'Figure'}: ${b.data.series.map((s) => `${s.name}, ${s.x.length} points`).join('; ')}`;

function LabelEditor({ edit, built, k, onClose }: { edit: Edit; built: Built; k: number; onClose: () => void }) {
  const fig = useStore((s) => s.project.figure);
  const note = edit.key.startsWith('note:') ? fig.notes.find((n) => `note:${n.id}` === edit.key) : undefined;
  const axis = edit.key === 'x' || edit.key === 'y' || edit.key === 'y2' ? edit.key : null;
  const [v, setV] = useState(note ? note.text : axis ? built.labels[axis] : fig.title);
  const done = (save: boolean) => {
    if (save) {
      if (note) setFigure({ notes: v.trim() ? fig.notes.map((n) => (n === note ? { ...n, text: v } : n)) : fig.notes.filter((n) => n !== note) });
      else if (axis) { if (v !== built.labels[axis]) setFigure({ [axis]: { ...fig[axis], label: v.trim() ? v : ' ' } }); }
      else if (v !== fig.title) setFigure({ title: v });
    }
    onClose();
  };
  const w = 260;
  return (
    <div className="label-edit" style={{ left: Math.min(Math.max(4, edit.x * k - w / 2), built.scene.w * k - w - 4), top: Math.min(Math.max(4, edit.y * k - 18), built.scene.h * k - 62), width: w }} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
      <input autoFocus value={v} aria-label="Text" onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} onBlur={() => done(true)} onKeyDown={(e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); }} />
      <small>x^2, H_2O, V_{'{max}'} and \mu, \Delta work here</small>
    </div>
  );
}

function Issues({ issues, stale }: { issues: Issue[]; stale: boolean }) {
  const sorted = [...issues].sort((a, b) => 'error warn info'.indexOf(a.level) - 'error warn info'.indexOf(b.level));
  return (
    <div className="issues" role="status">
      {sorted.length === 0 ? <div className={`issue ${stale ? 'info' : 'ok'}`}>{stale ? 'Updating…' : 'All data plotted'}</div> : sorted.slice(0, 30).map((i, n) => (
        <div key={n} className={`issue ${i.level}`}>
          <span>{i.text}</span>
          {i.cell && <button type="button" onClick={() => { moveTo(i.cell!.row, i.cell!.col); set({ focusGrid: get().focusGrid + 1 }); }}>Show</button>}
        </div>
      ))}
    </div>
  );
}
