import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { copyFigure, exportFigure, follow, FORMATS, keepWork, loadFile, newFigure, open, paste as pasteTable, save, syncTitle, type ExportOptions, type Format } from '../actions';
import { parseTable } from '../core/importer';
import { buildFigure } from '../core/plot';
import { isEmpty, serialize } from '../core/project';
import { closeWindow, fromBlob, isDesktop, onCloseRequest, setPinned, setUnsaved } from '../platform';
import { preference, remember, saveSession } from '../session';
import { dismiss, get, isDirty, redo, set, undo, useStore } from '../store';
import { NumberInput, Popover, Segmented, Toggle } from './controls';
import { Confirm } from './Confirm';
import { Grid } from './Grid';
import { currentSeries, Inspector } from './Inspector';
import { Plot } from './Plot';

const isTyping = (e: Event) => { const t = e.target as HTMLElement; return (t.tagName === 'INPUT' && !['checkbox', 'range', 'color'].includes((t as HTMLInputElement).type)) || (t.tagName === 'TEXTAREA' && !t.classList.contains('keys')); };
const cmd = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+';

const sessionNow = () => ({ json: serialize(get().project), name: get().name, saved: !isDirty() });

export function App() {
  const project = useStore((s) => s.project);
  const shown = useDeferredValue(project); // keeps typing smooth while a large figure redraws
  const built = useMemo(() => buildFigure(shown), [shown]);
  const name = useStore((s) => s.name);
  const saved = useStore((s) => s.saved);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const following = useStore((s) => s.following);
  const source = useStore((s) => s.source);
  const toasts = useStore((s) => s.toasts);
  const series = useStore((s) => s.series);
  const question = useStore((s) => s.question);
  const dirty = project !== saved && !isEmpty(project);
  const [exporting, setExporting] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [pinned, pin] = useState(() => preference('pinned', false));
  const [width, setWidth] = useState(() => preference('sheetWidth', 344));
  const empty = isEmpty(project);

  useEffect(() => { if (isDesktop) void setPinned(pinned); remember('pinned', pinned); }, [pinned]);
  useEffect(syncTitle, [name, project, saved]);
  useEffect(() => {
    const store = () => void saveSession(sessionNow());
    const t = setTimeout(store, 400);
    addEventListener('pagehide', store);
    return () => { clearTimeout(t); removeEventListener('pagehide', store); };
  }, [project, name, saved]);

  useEffect(() => {
    if (isDesktop) { void setUnsaved(dirty); return; }
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => onCloseRequest(async () => {
    if (!(await keepWork('closing'))) return;
    await saveSession(sessionNow());
    await closeWindow();
  }), []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (get().question) { if (e.ctrlKey || e.metaKey) e.preventDefault(); return; }
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if ((k === 'z' || k === 'y') && isTyping(e)) return; // the text field has its own undo
      const f = { o: () => void open(), s: () => void save(e.shiftKey), e: () => { if (!isEmpty(get().project)) setExporting(true); }, n: () => void newFigure(), z: e.shiftKey ? redo : undo, y: redo }[k] ?? (k === 'c' && e.shiftKey ? () => void copyFigure() : null);
      if (f) { e.preventDefault(); f(); }
    };
    const paste = (e: ClipboardEvent) => {
      if (isTyping(e) || get().question) return;
      const file = e.clipboardData?.files[0];
      const text = e.clipboardData?.getData('text/plain');
      if (text) { e.preventDefault(); void pasteTable(parseTable(text)); }
      else if (file) { e.preventDefault(); void fromBlob(file).then(loadFile); }
    };
    addEventListener('keydown', key);
    addEventListener('paste', paste);
    return () => { removeEventListener('keydown', key); removeEventListener('paste', paste); };
  }, []);

  const split = useRef(false);
  const active = currentSeries(project.columns, series);
  return (
    <div
      className="app"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={(e) => { if (e.relatedTarget === null) setDropping(false); }}
      onDrop={(e) => { e.preventDefault(); setDropping(false); const f = e.dataTransfer.files[0]; if (f) void fromBlob(f).then(loadFile); }}
    >
      <header>
        <img src="./icon.png" alt="" width={26} height={26} />
        <button type="button" onClick={() => void newFigure()} title={`New figure (${cmd}N)`}>New</button>
        <button type="button" onClick={() => void open()} title={`Open data or a project (${cmd}O)`}>Open</button>
        <button type="button" onClick={() => void save(false)} title={`Save the project, so you can edit it later (${cmd}S)`}>Save</button>
        <span className="sep" />
        <button type="button" disabled={!canUndo} onClick={undo} title={`Undo (${cmd}Z)`} aria-label="Undo">↶</button>
        <button type="button" disabled={!canRedo} onClick={redo} title={`Redo (${cmd}Shift+Z)`} aria-label="Redo">↷</button>
        <span className="doc-name">{name || 'Untitled'}{dirty && <em> not saved</em>}</span>
        {source?.id != null && <button type="button" aria-pressed={!!following} className={following ? 'live' : ''} title={`Update the plot whenever ${source.name} changes`} onClick={() => follow(!following)}>{following ? '● Live' : 'Follow file'}</button>}
        {isDesktop && <button type="button" aria-pressed={pinned} className={pinned ? 'on' : ''} title="Keep this window above all others" onClick={() => pin(!pinned)}>Pin on top</button>}
        <button type="button" disabled={empty} onClick={() => void copyFigure()} title={`Copy the figure as an image (${cmd}Shift+C)`}>Copy figure</button>
        <button type="button" className="primary" disabled={empty} onClick={() => setExporting(true)} title={`Export (${cmd}E)`}>Export</button>
        {exporting && <ExportPanel onClose={() => setExporting(false)} />}
      </header>
      <main style={{ gridTemplateColumns: `${width}px 5px minmax(300px, 1fr) 286px` }}>
        <Grid colors={built.colors} activeCol={active ? project.columns.indexOf(active) : -1} />
        <div className="splitter" role="separator" aria-orientation="vertical"
          onPointerDown={(e) => { split.current = true; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { if (split.current) setWidth(Math.max(180, Math.min(innerWidth - 620, e.clientX))); }}
          onPointerUp={() => { split.current = false; remember('sheetWidth', width); }} />
        <Plot built={built} stale={shown !== project} />
        <Inspector built={built} />
      </main>
      {question && <Confirm q={question} onClosed={() => { if (document.activeElement === document.body) set({ focusGrid: get().focusGrid + 1 }); }} />}
      {dropping && <div className="drop">Drop to open</div>}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}><span>{t.text}</span>{t.undo && <button type="button" onClick={() => { undo(); dismiss(t.id); }}>Undo</button>}<button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)}>×</button></div>)}
      </div>
    </div>
  );
}

function ExportPanel({ onClose }: { onClose: () => void }) {
  const fig = useStore((s) => s.project.figure);
  const [o, setO] = useState<ExportOptions>(() => preference('export', { format: 'pdf', dpi: 300, transparent: false, withData: true }));
  const image = o.format === 'png' || o.format === 'tiff';
  const go = () => { remember('export', o); onClose(); void exportFigure(o); };
  const px = (mm: number) => Math.round((mm / 25.4) * o.dpi);
  return (
    <Popover right={10} y={46} onClose={onClose} label="Export">
      <form className="export" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <Segmented<Format> label="Format" value={o.format} options={(Object.keys(FORMATS) as Format[]).map((v) => ({ v, label: FORMATS[v].label }))} onChange={(format) => setO({ ...o, format })} />
        <p>{FORMATS[o.format].hint}</p>
        {image && <div className="field"><span>Resolution</span><span className="pair"><Segmented label="Resolution" value={String(o.dpi)} options={['150', '300', '600'].map((v) => ({ v, label: v }))} onChange={(v) => setO({ ...o, dpi: Number(v) })} /><NumberInput label="DPI" value={o.dpi} min={36} max={2400} onChange={(v) => v !== null && setO({ ...o, dpi: v })} />dpi</span></div>}
        {(o.format === 'png' || o.format === 'svg') && <Toggle value={o.transparent} onChange={(transparent) => setO({ ...o, transparent })}>Transparent background</Toggle>}
        <Toggle value={o.withData} onChange={(withData) => setO({ ...o, withData })} title="Existing files are never replaced">Save the data beside it as CSV</Toggle>
        <button type="submit" className="primary" data-autofocus>Export {FORMATS[o.format].label}</button>
        <small>{fig.widthMm} × {fig.heightMm} mm{image && `, ${px(fig.widthMm)} × ${px(fig.heightMm)} pixels`}</small>
      </form>
    </Popover>
  );
}
