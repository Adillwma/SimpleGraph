import { useState } from 'react';
import { compile } from '../core/expr';
import { fitReport, modelLabel, MODELS, prettyParam, type FitOutcome } from '../core/fit';
import { fmt, fmtWithError } from '../core/numbers';
import type { Built } from '../core/plot';
import { newId, PALETTES } from '../core/project';
import type { Axis, Column, Dash, Draw, ErrorMode, Figure, FitModel, LegendPos, Marker } from '../core/types';
import { copyText } from '../actions';
import { insertColumn, set, setColumn, setFigure, setFit, setStyle, toast, update, useStore, type Tab } from '../store';
import { Field, NumberInput, Segmented, Select, Slider, Toggle } from './controls';

export function Inspector({ built }: { built: Built }) {
  const tab = useStore((s) => s.tab);
  const tabs: { v: Tab; label: string }[] = [{ v: 'series', label: 'Series' }, { v: 'axes', label: 'Axes' }, { v: 'figure', label: 'Figure' }];
  return (
    <aside className="inspector" aria-label="Options">
      <div className="tabs" role="tablist">{tabs.map((t) => <button key={t.v} type="button" role="tab" aria-selected={tab === t.v} className={tab === t.v ? 'on' : ''} onClick={() => set({ tab: t.v })}>{t.label}</button>)}</div>
      <div className="pane" role="tabpanel">{tab === 'series' ? <SeriesPane built={built} /> : tab === 'axes' ? <AxesPane built={built} /> : <FigurePane />}</div>
    </aside>
  );
}

const icon = (d: string, fill = false) => <svg viewBox="0 0 24 16" width="24" height="16" aria-hidden="true"><path d={d} fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={fill ? 0 : 1.6} strokeLinejoin="round" /></svg>;
const dots = 'M3 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M10 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M17 9a2 2 0 1 0 4 0a2 2 0 1 0-4 0';
const DRAW: { v: Draw; title: string; label: React.ReactNode }[] = [
  { v: 'points', title: 'Points', label: icon(dots, true) },
  { v: 'both', title: 'Points and line', label: <svg viewBox="0 0 24 16" width="24" height="16" aria-hidden="true"><path d="M5 12L12 6L19 9" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d={dots} fill="currentColor" /></svg> },
  { v: 'line', title: 'Line', label: icon('M3 13L10 5L15 9L21 3') },
  { v: 'step', title: 'Steps', label: icon('M3 13H8V8H14V4H21') },
  { v: 'area', title: 'Filled area', label: icon('M3 14V11L10 5L15 8L21 3V14Z', true) },
  { v: 'bar', title: 'Bars', label: icon('M4 14V8H8V14ZM10 14V3H14V14ZM16 14V6H20V14Z', true) },
];
const MARKERS: { v: Marker; label: string }[] = [{ v: 'circle', label: 'Circle' }, { v: 'square', label: 'Square' }, { v: 'triangle', label: 'Triangle' }, { v: 'diamond', label: 'Diamond' }, { v: 'cross', label: 'Cross' }, { v: 'plus', label: 'Plus' }];
const DASHES: { v: Dash; label: string }[] = [{ v: 'solid', label: 'Solid' }, { v: 'dash', label: 'Dashed' }, { v: 'dot', label: 'Dotted' }, { v: 'dashdot', label: 'Dash-dot' }];

export const currentSeries = (columns: Column[], id: string | null) => columns.find((c) => c.id === id && c.role === 'y') ?? columns.find((c) => c.role === 'y');

function SeriesPane({ built }: { built: Built }) {
  const project = useStore((s) => s.project);
  const c = currentSeries(project.columns, useStore((s) => s.series));
  const ys = project.columns.filter((k) => k.role === 'y');
  const addSeries = () => { insertColumn(project.columns.length); };
  if (!c) return <div className="hint">There is no Y column yet.<button type="button" onClick={addSeries}>Add a series</button></div>;
  const s = c.style;
  const st = (patch: Partial<typeof s>, key = '') => setStyle(c.id, patch, key && key + c.id);
  const kind = project.figure.kind;
  const hasPoints = s.draw === 'points' || s.draw === 'both' || kind === 'box';
  const hasLine = s.draw !== 'points' && s.draw !== 'bar' && kind === 'xy';
  const series = built.data.series.find((k) => k.id === c.id);
  const palette = PALETTES[project.figure.palette]!.colors;
  return (
    <>
      <div className="series-list">
        {ys.map((k) => (
          <div key={k.id} className={`series-item ${k.id === c.id ? 'on' : ''} ${k.style.visible ? '' : 'hidden'}`}>
            <button type="button" className="pick" aria-pressed={k.id === c.id} onClick={() => set({ series: k.id })}><i style={{ background: built.colors.get(k.id) }} />{built.data.series.find((v) => v.id === k.id)?.name}</button>
            <button type="button" className="eye" aria-label={k.style.visible ? 'Hide' : 'Show'} title={k.style.visible ? 'Hide' : 'Show'} onClick={() => setStyle(k.id, { visible: !k.style.visible })}>{k.style.visible ? '👁' : '–'}</button>
          </div>
        ))}
        <button type="button" className="quiet" onClick={addSeries}>+ Add a series</button>
      </div>

      <h3>Style</h3>
      {kind === 'xy' && <Segmented label="Draw as" value={s.draw} options={DRAW} onChange={(draw) => st({ draw })} />}
      <div className="swatches" role="radiogroup" aria-label="Colour">
        {palette.map((v) => <button key={v} type="button" role="radio" aria-checked={built.colors.get(c.id) === v} aria-label={v} className={built.colors.get(c.id) === v ? 'on' : ''} style={{ background: v }} onClick={() => st({ color: v })} />)}
        <label className="swatch-any" title="Any colour"><input type="color" aria-label="Any colour" value={built.colors.get(c.id) ?? '#000000'} onChange={(e) => st({ color: e.target.value }, 'color')} /></label>
      </div>
      {hasPoints && kind === 'xy' && <Field label="Marker"><Select value={s.marker} options={MARKERS} onChange={(marker) => st({ marker })} /></Field>}
      {hasPoints && <Field label="Marker size"><Slider label="Marker size" value={s.size} min={1} max={14} step={0.5} onChange={(size) => st({ size }, 'size')} /></Field>}
      {hasLine && <Field label="Line"><Select value={s.dash} options={DASHES} onChange={(dash) => st({ dash })} /></Field>}
      {kind === 'xy' && <Field label="Line width"><Slider label="Line width" value={s.width} min={0.25} max={5} step={0.25} onChange={(width) => st({ width }, 'width')} /></Field>}
      <Field label="Opacity"><Slider label="Opacity" value={s.opacity} min={0.1} max={1} step={0.05} onChange={(opacity) => st({ opacity }, 'op')} /></Field>
      <div className="toggles">
        {kind === 'xy' && <Toggle value={s.hollow} onChange={(hollow) => st({ hollow })}>Hollow</Toggle>}
        {kind !== 'box' && <Toggle value={s.inLegend} onChange={(inLegend) => st({ inLegend })}>In legend</Toggle>}
        {kind === 'xy' && <Toggle value={s.axis === 'right'} onChange={(r) => st({ axis: r ? 'right' : 'left' })}>Right-hand axis</Toggle>}
      </div>
      {ys.length > 1 && <button type="button" className="quiet" onClick={() => { const { color: _c, fit: _f, axis: _a, visible: _v, inLegend: _i, yErr: _y, yErrValue: _yv, xErr: _x, xErrValue: _xv, ...look } = s; update((p) => ({ ...p, columns: p.columns.map((k) => (k.role === 'y' ? { ...k, style: { ...k.style, ...look } } : k)) })); toast('Style copied to every series', 'ok', true); }}>Use this style for every series</button>}

      {kind === 'xy' && <>
        <h3>Error bars</h3>
        <ErrorField label="Y error" mode={s.yErr} value={s.yErrValue} onChange={(yErr, yErrValue) => st({ yErr, yErrValue }, 'ye')} />
        <ErrorField label="X error" mode={s.xErr} value={s.xErrValue} onChange={(xErr, xErrValue) => st({ xErr, xErrValue }, 'xe')} />
        <FitSection c={c} outcome={built.fits.get(c.id)} hasErrors={!!series?.ey} name={series?.name ?? ''} />
      </>}
    </>
  );
}

function ErrorField({ label, mode, value, onChange }: { label: string; mode: ErrorMode; value: number; onChange: (m: ErrorMode, v: number) => void }) {
  return (
    <Field label={label}>
      <span className="pair">
        <Select label={label} value={mode} options={[{ v: 'column', label: 'From ± column' }, { v: 'constant', label: 'Same for all' }, { v: 'percent', label: 'Percentage' }, { v: 'none', label: 'Hide' }]} onChange={(m) => onChange(m, value)} />
        {(mode === 'constant' || mode === 'percent') && <NumberInput label={`${label} value`} value={value} min={0} onChange={(v) => v !== null && onChange(mode, v)} />}
        {mode === 'percent' && '%'}
      </span>
    </Field>
  );
}

const GROUP: Partial<Record<FitModel, string>> = {
  linear: 'Lines and curves', proportional: 'Lines and curves', poly2: 'Lines and curves', poly3: 'Lines and curves', poly4: 'Lines and curves', poly5: 'Lines and curves', poly6: 'Lines and curves',
  exp: 'Growth and decay', expoff: 'Growth and decay', power: 'Growth and decay', log: 'Growth and decay', logistic: 'Growth and decay', michaelis: 'Growth and decay',
  gaussian: 'Peaks and waves', lorentzian: 'Peaks and waves', sine: 'Peaks and waves', custom: 'Your own',
};
const ORDER: FitModel[] = ['none', 'linear', 'proportional', 'poly2', 'poly3', 'poly4', 'poly5', 'poly6', 'exp', 'expoff', 'power', 'log', 'logistic', 'michaelis', 'gaussian', 'lorentzian', 'sine', 'custom'];

function FitSection({ c, outcome, hasErrors, name }: { c: Column; outcome: FitOutcome | undefined; hasErrors: boolean; name: string }) {
  const fit = c.style.fit;
  const set1 = (patch: Partial<typeof fit>, key = '') => setFit(c.id, patch, key && key + c.id);
  const [more, setMore] = useState(false);
  let params: string[] = [];
  let bad = '';
  if (fit.model === 'custom') try { params = compile(fit.formula).names.filter((n) => n !== 'x'); } catch (e) { bad = (e as Error).message; }
  const choose = (model: FitModel) => setColumn(c.id, (k) => ({
    ...k, style: {
      ...k.style, fit: { ...k.style.fit, model },
      // A line joining the points would hide the curve.
      draw: model !== 'none' && k.style.draw === 'both' ? 'points' : k.style.draw,
    },
  }));
  return (
    <>
      <h3>Fit</h3>
      <Field label="Model"><Select value={fit.model} options={ORDER.map((v) => ({ v, label: modelLabel(v), group: GROUP[v] }))} onChange={choose} /></Field>
      {fit.model === 'custom' && <>
        <Field label="y ="><input className={bad ? 'bad mono' : 'mono'} value={fit.formula} spellCheck={false} aria-label="Formula" onChange={(e) => set1({ formula: e.target.value }, 'formula')} /></Field>
        {params.length > 0 && <div className="guesses"><span>Starting values</span>{params.map((p) => <label key={p}>{p}<NumberInput label={`Starting value of ${p}`} value={fit.guesses[p] ?? 1} onChange={(v) => v !== null && set1({ guesses: { ...fit.guesses, [p]: v } }, 'guess')} /></label>)}</div>}
      </>}
      {fit.model !== 'none' && outcome && (outcome.ok ? (
        <div className="fit-card">
          <div className="equation">{outcome.model === 'custom' ? outcome.label : modelEquation(outcome.model)}</div>
          <table><tbody>{outcome.params.map((p) => { const t = fmtWithError(p.value, p.se); return <tr key={p.name}><th><Sub s={prettyParam(p.name)} /></th><td>{t.value}</td><td>{t.error && `± ${t.error}`}</td></tr>; })}</tbody></table>
          <div className="quality">
            <span title="Share of the variation in Y that the fit explains">R² <b>{Number.isFinite(outcome.r2) ? outcome.r2.toFixed(4) : '–'}</b></span>
            {outcome.chi2red !== null && <span title="Reduced chi-squared. Near 1 means the fit agrees with your error bars.">χ²/ν <b>{fmt(outcome.chi2red, 3)}</b></span>}
            <span title="Points used">n <b>{outcome.n}</b></span>
          </div>
          {outcome.warnings.map((w) => <p key={w} className="warn">{w}</p>)}
          <small>± is one standard error. {outcome.weighted ? 'Weighted by the Y error bars.' : 'All points count equally.'}</small>
          <button type="button" onClick={() => void copyText(fitReport(name, outcome), 'Fit results')}>Copy results</button>
        </div>
      ) : <div className="fit-card error">{outcome.error}</div>)}
      {fit.model !== 'none' && <>
        <Field label="In legend"><Select value={fit.legend} options={[{ v: 'none', label: 'Nothing' }, { v: 'name', label: 'Name of fit' }, { v: 'equation', label: 'Equation' }]} onChange={(legend) => set1({ legend })} /></Field>
        <div className="toggles">
          <Toggle value={fit.band} onChange={(band) => set1({ band })} title="Where the true curve lies with 95 % confidence">95 % confidence band</Toggle>
          <Toggle value={fit.extend} onChange={(extend) => set1({ extend })}>Extend across the plot</Toggle>
          {hasErrors && <Toggle value={fit.weighted} onChange={(weighted) => set1({ weighted })}>Weight by error bars</Toggle>}
          <ResidualToggle />
        </div>
        <button type="button" className="quiet" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Hide fit range' : 'Fit only part of the data…'}</button>
        {(more || fit.from !== null || fit.to !== null) && <Field label="X from / to"><span className="pair"><NumberInput label="Fit from" value={fit.from} placeholder="Start" onChange={(from) => set1({ from }, 'from')} /><NumberInput label="Fit to" value={fit.to} placeholder="End" onChange={(to) => set1({ to }, 'to')} /></span></Field>}
      </>}
    </>
  );
}

const ResidualToggle = () => <Toggle value={useStore((s) => s.project.figure.residuals)} onChange={(residuals) => setFigure({ residuals })} title="Show how far each point is from the fit">Residuals below the plot</Toggle>;

/** Renders ^ and _ markup, for the fit card. */
function Sub({ s }: { s: string }) {
  const parts = s.split(/([\^_](?:\{(?:[^{}]|\{[^{}]*\})*\}|[A-Za-z0-9μσγωφ]))/);
  return <>{parts.map((p, i) => { const t = p.slice(1).replace(/^\{|\}$/g, ''); return i % 2 === 0 ? p : p[0] === '^' ? <sup key={i}>{t}</sup> : <sub key={i}>{t}</sub>; })}</>;
}
function modelEquation(m: FitModel) {
  const d = MODELS[m as keyof typeof MODELS];
  let t = d.equation;
  for (const p of d.params) t = t.replaceAll(`{${p}}`, prettyParam(p));
  return <Sub s={`y = ${t}`} />;
}

function AxesPane({ built }: { built: Built }) {
  const fig = useStore((s) => s.project.figure);
  const date = fig.kind === 'xy' && built.data.xKind === 'date';
  const text = fig.kind === 'box' || (fig.kind === 'xy' && built.data.xKind === 'category');
  const one = (k: 'x' | 'y' | 'y2', title: string, isText = false) => {
    const a = fig[k];
    const put = (patch: Partial<Axis>, key = '') => setFigure({ [k]: { ...a, ...patch } }, key && k + key);
    const auto = built.limits[k];
    const show = (v: number) => (k === 'x' && date ? new Date(v).toISOString().slice(0, 10) : fmt(v, 3));
    return (
      <>
        <h3>{title}</h3>
        <Field label="Label"><input value={a.label} placeholder={built.labels[k] || 'None'} aria-label={`${title} label`} onChange={(e) => put({ label: e.target.value }, 'label')} /></Field>
        {!isText && <Field label="From / to"><span className="pair">
          <NumberInput label={`${title} minimum`} date={k === 'x' && date} value={a.min} placeholder={show(auto[0])} onChange={(min) => put({ min }, 'min')} />
          <NumberInput label={`${title} maximum`} date={k === 'x' && date} value={a.max} placeholder={show(auto[1])} onChange={(max) => put({ max }, 'max')} />
        </span></Field>}
        <div className="toggles">
          {!isText && !(k === 'x' && date) && <Toggle value={a.scale === 'log'} onChange={(l) => put({ scale: l ? 'log' : 'linear' })}>Log scale</Toggle>}
          <Toggle value={a.reversed} onChange={(reversed) => put({ reversed })}>Reversed</Toggle>
        </div>
      </>
    );
  };
  const refs = fig.refs;
  return (
    <>
      {one('x', 'X axis', text)}
      {one('y', 'Y axis')}
      {built.hasRight && one('y2', 'Right-hand axis')}
      <h3>Ticks and frame</h3>
      <Field label="Frame"><Segmented label="Frame" value={fig.frame} options={[{ v: 'box', label: 'Box' }, { v: 'open', label: 'Open' }]} onChange={(frame) => setFigure({ frame })} /></Field>
      <Field label="Ticks"><Segmented label="Ticks" value={fig.ticks} options={[{ v: 'out', label: 'Outside' }, { v: 'in', label: 'Inside' }]} onChange={(ticks) => setFigure({ ticks })} /></Field>
      <div className="toggles"><Toggle value={fig.minorTicks} onChange={(minorTicks) => setFigure({ minorTicks })}>Minor ticks</Toggle></div>
      <Field label="Grid lines"><Slider label="Grid lines" value={fig.grid} min={0} max={1} step={0.1} onChange={(grid) => setFigure({ grid }, 'grid')} /></Field>
      <h3>Reference lines</h3>
      {refs.map((r) => {
        const put = (patch: Partial<typeof r>) => setFigure({ refs: refs.map((v) => (v === r ? { ...r, ...patch } : v)) }, `ref${r.id}`);
        return (
          <div className="ref" key={r.id}>
            <Select label="Axis" value={r.axis} options={[{ v: 'x', label: 'x =' }, { v: 'y', label: 'y =' }]} onChange={(axis) => put({ axis })} />
            <NumberInput label="Value" value={r.value} onChange={(value) => value !== null && put({ value })} />
            <input aria-label="Label" placeholder="Label" value={r.label} onChange={(e) => put({ label: e.target.value })} />
            <button type="button" aria-label="Remove line" title="Remove" onClick={() => setFigure({ refs: refs.filter((v) => v !== r) })}>×</button>
          </div>
        );
      })}
      <button type="button" className="quiet" onClick={() => { const [a, b] = built.limits.y; setFigure({ refs: [...refs, { id: newId(), axis: 'y', value: Number(((a + b) / 2).toPrecision(2)), label: '' }] }); }}>+ Add a line</button>
    </>
  );
}

const SIZES: { v: string; label: string; w: number; h: number; fs: number }[] = [
  { v: 'single', label: 'Journal, one column (89 mm)', w: 89, h: 67, fs: 7.5 },
  { v: 'default', label: 'Journal, 1.5 columns (120 mm)', w: 120, h: 90, fs: 9 },
  { v: 'double', label: 'Journal, two columns (183 mm)', w: 183, h: 110, fs: 9 },
  { v: 'slide', label: 'Slide, 16:9', w: 254, h: 143, fs: 18 },
  { v: 'square', label: 'Square (100 mm)', w: 100, h: 100, fs: 9 },
];
const LEGENDS: { v: LegendPos; label: string }[] = [
  { v: 'auto', label: 'Automatic' }, { v: 'tr', label: 'Top right' }, { v: 'tl', label: 'Top left' }, { v: 'br', label: 'Bottom right' }, { v: 'bl', label: 'Bottom left' },
  { v: 'outside', label: 'Beside the plot' }, { v: 'custom', label: 'Where I dragged it' }, { v: 'off', label: 'Hidden' },
];

function FigurePane() {
  const fig = useStore((s) => s.project.figure);
  const put = (patch: Partial<Figure>, key = '') => setFigure(patch, key);
  const size = SIZES.find((s) => s.w === fig.widthMm && s.h === fig.heightMm)?.v ?? 'custom';
  return (
    <>
      <h3>Size</h3>
      <Field label="Made for"><Select value={size} options={[...SIZES, ...(size === 'custom' ? [{ v: 'custom', label: 'Custom' }] : [])]} onChange={(v) => { const s = SIZES.find((k) => k.v === v); if (s) put({ widthMm: s.w, heightMm: s.h, fontSize: s.fs }); }} /></Field>
      <Field label="Width × height"><span className="pair"><NumberInput label="Width in mm" value={fig.widthMm} min={20} max={1000} step={1} onChange={(v) => v !== null && put({ widthMm: v }, 'w')} /><NumberInput label="Height in mm" value={fig.heightMm} min={20} max={1000} step={1} onChange={(v) => v !== null && put({ heightMm: v }, 'h')} />mm</span></Field>
      <h3>Text</h3>
      <Field label="Title"><input value={fig.title} placeholder="None" aria-label="Title" onChange={(e) => put({ title: e.target.value }, 'title')} /></Field>
      <Field label="Font"><Segmented label="Font" value={fig.font} options={[{ v: 'sans', label: 'Sans' }, { v: 'serif', label: 'Serif' }]} onChange={(font) => put({ font })} /></Field>
      <Field label="Size (pt)"><NumberInput label="Font size" value={fig.fontSize} min={3} max={72} step={0.5} onChange={(v) => v !== null && put({ fontSize: v }, 'fs')} /></Field>
      <h3>Colours</h3>
      <div role="radiogroup" aria-label="Colours">
        {Object.entries(PALETTES).map(([k, p]) => <button key={k} type="button" role="radio" aria-checked={fig.palette === k} className={`palette ${fig.palette === k ? 'on' : ''}`} onClick={() => update((q) => ({ ...q, figure: { ...q.figure, palette: k }, columns: q.columns.map((c) => (c.style.color ? { ...c, style: { ...c.style, color: null } } : c)) }))}><span>{p.label}</span><span>{p.colors.slice(0, 6).map((c) => <i key={c} style={{ background: c }} />)}</span></button>)}
      </div>
      <h3>Legend</h3>
      <Field label="Position" hint="You can also drag the legend on the plot"><Select value={fig.legend} options={LEGENDS.filter((l) => l.v !== 'custom' || fig.legend === 'custom')} onChange={(legend) => put({ legend })} /></Field>
      {fig.kind === 'histogram' && <><h3>Histogram</h3><Field label="Number of bins"><NumberInput label="Number of bins" value={fig.bins} placeholder="Automatic" min={1} max={500} step={1} onChange={(v) => put({ bins: v === null ? null : Math.round(v) }, 'bins')} /></Field></>}
      <h3>Notes on the plot</h3>
      {fig.notes.map((n) => <div className="ref" key={n.id}><input aria-label="Note" value={n.text} onChange={(e) => put({ notes: fig.notes.map((v) => (v === n ? { ...n, text: e.target.value } : v)) }, `n${n.id}`)} /><button type="button" aria-label="Remove note" title="Remove" onClick={() => put({ notes: fig.notes.filter((v) => v !== n) })}>×</button></div>)}
      <button type="button" className="quiet" onClick={() => put({ notes: [...fig.notes, { id: newId(), text: 'Note', x: 0.4, y: 0.5 }] })}>+ Add a note</button>
      {fig.notes.length > 0 && <small>Drag notes on the plot to move them.</small>}
    </>
  );
}
