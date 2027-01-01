import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { parseTable, toDelimited } from '../core/importer';
import { colLetter, parseCell, parseDate } from '../core/numbers';
import { calculate, cellText, kindOf, rowCount } from '../core/table';
import { FUNCTION_NAMES } from '../core/expr';
import type { Role } from '../core/types';
import { clearCells, insertColumn, insertRow, moveTo, putCells, range, set, setColumn, setExcluded, useStore, get } from '../store';
import { copyText, fillDown, paste, removeColumn, removeRows } from '../actions';
import { Popover } from './controls';

const ROW = 25, HEAD = 56, NUM = 44, COL = 96;
export const ROLES: { v: Role; label: string; hint: string }[] = [
  { v: 'x', label: 'X', hint: 'Horizontal axis, for the Y columns to its right' },
  { v: 'y', label: 'Y', hint: 'A series to plot' },
  { v: 'yerr', label: '± Y', hint: 'Error bars for the Y column to its left' },
  { v: 'xerr', label: '± X', hint: 'Error bars for the X column to its left' },
  { v: 'none', label: 'Not plotted', hint: 'Notes, or input for calculations' },
];
const chip: Record<Role, string> = { x: 'X', y: 'Y', yerr: '±Y', xerr: '±X', none: '–' };

/** A list typed into one cell fills the column, as in SimpleGraph 1. */
function asList(s: string): string[] | null {
  const t = s.trim();
  if (/^[+-]?\d{1,3}(,\d{3})+$/.test(t)) return null;
  const parts = t.split(/\s*,\s*|\s+/).filter(Boolean);
  return parts.length >= 3 && parts.every((v) => typeof parseCell(v) === 'number') ? parts : null;
}

export function Grid({ colors, activeCol }: { colors: Map<string, string>; activeCol: number }) {
  const project = useStore((s) => s.project);
  const cursor = useStore((s) => s.cursor);
  const focusGrid = useStore((s) => s.focusGrid);
  const cols = project.columns;
  const calc = useMemo(() => calculate(cols), [cols]);
  const kinds = useMemo(() => cols.map(kindOf), [cols]);
  // Full date-times need more room than numbers.
  const widths = useMemo(() => cols.map((c, i) => (kinds[i] === 'date' && c.cells.some((v) => v.length > 11) ? 142 : COL)), [cols, kinds]);
  const lefts = useMemo(() => widths.map((_, i) => widths.slice(0, i).reduce((a, b) => a + b, NUM)), [widths]);
  const full = widths.reduce((a, b) => a + b, NUM);
  const [view, setView] = useState({ top: 0, h: 600 });
  const [edit, setEdit] = useState<{ text: string; row: number; col: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; col?: number; rows?: [number, number] } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const keys = useRef<HTMLTextAreaElement>(null);
  const sel = range(cursor);
  const used = rowCount(cols);
  const total = Math.max(used + 40, cursor.row2 + 20, 60);

  useEffect(() => {
    const el = scroller.current!;
    const ro = new ResizeObserver(() => setView((v) => ({ ...v, h: el.clientHeight })));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { keys.current?.focus({ preventScroll: true }); }, [focusGrid]);
  useLayoutEffect(() => { // keep the moving end of the selection in sight
    const el = scroller.current!;
    const y = cursor.row2 * ROW, x = lefts[cursor.col2] ?? NUM, w = widths[cursor.col2] ?? COL;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW > el.scrollTop + el.clientHeight - HEAD) el.scrollTop = y + ROW - el.clientHeight + HEAD;
    if (x - NUM < el.scrollLeft) el.scrollLeft = x - NUM;
    else if (x + w > el.scrollLeft + el.clientWidth) el.scrollLeft = x + w - el.clientWidth;
  }, [cursor, lefts, widths]);

  const go = (row: number, col: number, extend = false) => {
    const r = Math.max(0, row), c = Math.max(0, Math.min(cols.length - 1, col));
    if (extend) set({ cursor: { ...get().cursor, row2: r, col2: c } }); else moveTo(r, c);
  };
  const finished = useRef<typeof edit>(null);
  const commit = (dr: number, dc: number) => {
    // Moving focus blurs the input, which would commit the same edit a second time.
    if (edit && finished.current !== edit) {
      finished.current = edit;
      const old = cellText(cols[edit.col]!, edit.row, calc);
      const list = asList(edit.text);
      if (list) {
        const { row, col } = edit;
        setEdit(null);
        void fillDown(row, col, list, () => go(row + (dr ? list.length : 0), col + dc));
        keys.current?.focus({ preventScroll: true });
        return;
      }
      if (edit.text !== old) putCells(edit.row, edit.col, [[edit.text]]);
      setEdit(null);
      go(edit.row + dr, edit.col + dc);
    }
    keys.current?.focus({ preventScroll: true });
  };
  const begin = (row: number, col: number, text?: string) => {
    const c = cols[col];
    if (!c) return;
    if (c.formula) { openColumn(col); return; }
    setEdit({ row, col, text: text ?? c.cells[row] ?? '' });
  };
  const openColumn = (col: number) => {
    const b = scroller.current!.getBoundingClientRect();
    setMenu({ col, x: Math.max(b.left, b.left + lefts[col]! - scroller.current!.scrollLeft), y: b.top + HEAD });
  };
  const copy = () => {
    const rows: string[][] = [];
    for (let r = sel.r0; r <= Math.min(sel.r1, Math.max(used - 1, sel.r0)); r++) rows.push(cols.slice(sel.c0, sel.c1 + 1).map((c) => cellText(c, r, calc)));
    return toDelimited(rows, '\t');
  };

  const onKey = (e: KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    const { row, col, row2, col2 } = cursor;
    const [r, c] = e.shiftKey ? [row2, col2] : [row, col];
    const edge = (dr: number) => { // Ctrl+arrow jumps to the end of the data
      const cells = cols[c]?.cells ?? [];
      if (dr < 0) return 0;
      return Math.max(r, cells.length - 1);
    };
    const moves: Record<string, () => void> = {
      ArrowUp: () => go(mod ? edge(-1) : r - 1, c, e.shiftKey), ArrowDown: () => go(mod ? edge(1) : r + 1, c, e.shiftKey),
      ArrowLeft: () => go(r, c - 1, e.shiftKey), ArrowRight: () => go(r, c + 1, e.shiftKey),
      PageUp: () => go(r - 20, c, e.shiftKey), PageDown: () => go(r + 20, c, e.shiftKey),
      Home: () => go(mod ? 0 : r, 0, e.shiftKey), End: () => go(mod ? Math.max(0, used - 1) : r, cols.length - 1, e.shiftKey),
      Enter: () => go(row + (e.shiftKey ? -1 : 1), col),
      Tab: () => go(row, col + (e.shiftKey ? -1 : 1)),
      F2: () => begin(row, col),
      Delete: clearCells, Backspace: clearCells,
    };
    if (e.key === 'Tab' && (e.shiftKey ? col === 0 : col === cols.length - 1)) return; // let focus leave the table
    const move = moves[e.key];
    if (move) { e.preventDefault(); move(); }
    else if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); set({ cursor: { row: 0, col: 0, row2: Math.max(0, used - 1), col2: cols.length - 1 } }); }
    else if (e.key.length === 1 && !mod && !e.altKey && !e.nativeEvent.isComposing) { e.preventDefault(); begin(row, col, e.key); }
  };

  const first = Math.max(0, Math.floor(view.top / ROW) - 4);
  const last = Math.min(total, first + Math.ceil(view.h / ROW) + 8);
  const isBad = (c: number, text: string) => {
    const k = cols[c]!;
    if (!text.trim() || k.role === 'none' || k.formula) return false;
    if (k.role === 'x' && kinds[c] === 'category') return false;
    return k.role === 'x' && kinds[c] === 'date' ? parseDate(text) === null : typeof parseCell(text) !== 'number';
  };

  return (
    <div className="grid" ref={scroller} onScroll={(e) => setView({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight })}>
      <textarea
        ref={keys} className="keys" aria-label="Data table. Type to edit the selected cell, or paste from a spreadsheet." autoFocus spellCheck={false} value="" onChange={() => {}} onKeyDown={onKey}
        onCopy={(e) => { e.preventDefault(); e.clipboardData.setData('text/plain', copy()); }}
        onCut={(e) => { e.preventDefault(); e.clipboardData.setData('text/plain', copy()); clearCells(); }}
        onPaste={(e) => { e.preventDefault(); e.stopPropagation(); void paste(parseTable(e.clipboardData.getData('text/plain'))); }}
      />
      <div style={{ width: full + 44, height: HEAD + total * ROW, position: 'relative' }}>
        <div className="grid-head" style={{ height: HEAD }}>
          <div className="corner" style={{ width: NUM }} />
          {cols.map((c, i) => (
            <div key={c.id} className={`col-head role-${c.role} ${i >= sel.c0 && i <= sel.c1 ? 'sel' : ''} ${i === activeCol ? 'active' : ''}`} style={{ width: widths[i] }}>
              <button
                type="button" className="role" title={`${ROLES.find((r) => r.v === c.role)!.hint}. Click for options.`} aria-label={`Column ${colLetter(i)}, ${chip[c.role]}. Options`}
                onClick={() => { if (c.role === 'y') set({ series: c.id, tab: 'series' }); openColumn(i); }}
              >
                <b>{colLetter(i)}</b>
                {c.role === 'y' && <i style={{ background: colors.get(c.id) }} />}
                <span>{c.formula ? 'ƒ ' : ''}{chip[c.role]} ▾</span>
              </button>
              <input
                value={c.name} placeholder="Name" spellCheck={false} aria-label={`Name of column ${colLetter(i)}`}
                onChange={(e) => setColumn(c.id, (k) => ({ ...k, name: e.target.value }), `name${c.id}`)}
                onKeyDown={(e) => { if (e.key === 'Enter') { moveTo(0, i); keys.current?.focus(); } }}
              />
            </div>
          ))}
          <button type="button" className="add-col" title="Add a column" aria-label="Add a column" onClick={() => insertColumn(cols.length)}>+</button>
        </div>
        {Array.from({ length: Math.max(0, last - first) }, (_, k) => {
          const r = first + k;
          return (
            <div key={r} className="row" style={{ top: HEAD + r * ROW, height: ROW }}>
              <button
                type="button" tabIndex={-1} className={`row-num ${r >= sel.r0 && r <= sel.r1 ? 'sel' : ''}`} style={{ width: NUM }} aria-label={`Row ${r + 1}`} title="Click to select the row. Right-click for options."
                onMouseDown={(e) => { if (e.button === 0) { set({ cursor: { row: e.shiftKey ? cursor.row : r, col: 0, row2: r, col2: cols.length - 1 } }); setTimeout(() => keys.current?.focus({ preventScroll: true })); } }}
                onContextMenu={(e) => { e.preventDefault(); const all = r >= sel.r0 && r <= sel.r1 && sel.c1 - sel.c0 === cols.length - 1; if (!all) set({ cursor: { row: r, col: 0, row2: r, col2: cols.length - 1 } }); setMenu({ x: e.clientX, y: e.clientY, rows: all ? [sel.r0, sel.r1] : [r, r] }); }}
              >{r + 1}</button>
              {cols.map((c, i) => {
                const t = cellText(c, r, calc);
                const on = r >= sel.r0 && r <= sel.r1 && i >= sel.c0 && i <= sel.c1;
                const editing = edit?.row === r && edit.col === i;
                return (
                  <div
                    key={c.id} style={{ width: widths[i] }} title={isBad(i, t) ? 'This isn’t a number, so it isn’t plotted' : undefined}
                    className={`cell ${on ? 'sel' : ''} ${r === cursor.row && i === cursor.col ? 'cursor' : ''} ${isBad(i, t) ? 'bad' : ''} ${c.formula ? 'calc' : ''} ${c.role === 'none' ? 'unused' : ''} ${c.excluded.includes(r) ? 'out' : ''}`}
                    onMouseDown={(e) => { if (editing || e.button !== 0) return; if (edit) commit(0, 0); go(r, i, e.shiftKey); setTimeout(() => keys.current?.focus({ preventScroll: true })); }}
                    onMouseEnter={(e) => { if (e.buttons === 1 && !edit) go(r, i, true); }}
                    onDoubleClick={() => begin(r, i)}
                  >
                    {editing ? (
                      <input
                        autoFocus value={edit.text} spellCheck={false} aria-label={`Cell ${colLetter(i)}${r + 1}`}
                        onChange={(e) => setEdit({ ...edit, text: e.target.value })}
                        onBlur={() => edit && commit(0, 0)}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') { e.preventDefault(); commit(e.shiftKey ? -1 : 1, 0); }
                          else if (e.key === 'Tab') { e.preventDefault(); commit(0, e.shiftKey ? -1 : 1); }
                          else if (e.key === 'Escape') { finished.current = edit; setEdit(null); keys.current?.focus({ preventScroll: true }); }
                          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); commit(e.key === 'ArrowDown' ? 1 : -1, 0); }
                        }}
                      />
                    ) : t}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      {menu?.col !== undefined && cols[menu.col] && <ColumnMenu col={menu.col} x={menu.x} y={menu.y} error={calc.get(cols[menu.col]!.id)?.error ?? null} onClose={() => setMenu(null)} />}
      {menu?.rows && <RowMenu rows={menu.rows} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </div>
  );
}

function ColumnMenu({ col, x, y, error, onClose }: { col: number; x: number; y: number; error: string | null; onClose: () => void }) {
  const cols = useStore((s) => s.project.columns);
  const c = cols[col]!;
  const act = (f: () => void) => () => { f(); onClose(); };
  return (
    <Popover x={x} y={y} onClose={onClose} label={`Column ${colLetter(col)}`}>
      <div className="menu" style={{ width: 268 }}>
        <div role="radiogroup" aria-label="Use this column as">
          {ROLES.map((r) => (
            <button type="button" role="radio" aria-checked={c.role === r.v} key={r.v} className={`item ${c.role === r.v ? 'on' : ''}`} onClick={act(() => setColumn(c.id, (k) => ({ ...k, role: r.v })))}>
              <b className={`tag role-${r.v}`}>{chip[r.v]}</b><span>{r.hint}</span>
            </button>
          ))}
        </div>
        <div className="menu-form">
          <label htmlFor="formula">Calculate this column</label>
          <input id="formula" value={c.formula} placeholder="e.g. B / 2.5 or mean(B, C, D)" spellCheck={false} className={error ? 'bad' : ''} onChange={(e) => setColumn(c.id, (k) => ({ ...k, formula: e.target.value }), `f${c.id}`)} onKeyDown={(e) => e.key === 'Enter' && onClose()} />
          <small className={error ? 'error' : ''}>{error ?? <>Use column letters. Includes <span title={FUNCTION_NAMES.join(', ')}>mean, sd, sem, ln, log, sqrt…</span></>}</small>
        </div>
        <div className="menu-row">
          <button type="button" onClick={act(() => insertColumn(col))}>Insert left</button>
          <button type="button" onClick={act(() => insertColumn(col + 1))}>Insert right</button>
          <button type="button" className="danger" onClick={act(() => void removeColumn(col))}>Delete</button>
        </div>
      </div>
    </Popover>
  );
}

function RowMenu({ rows: [r0, r1], x, y, onClose }: { rows: [number, number]; x: number; y: number; onClose: () => void }) {
  const cols = useStore((s) => s.project.columns);
  const ys = cols.filter((c) => c.role === 'y');
  const out = ys.length > 0 && ys.every((c) => c.excluded.includes(r0));
  const n = r1 > r0 ? `${r1 - r0 + 1} rows` : 'row';
  const act = (f: () => void) => () => { f(); onClose(); };
  return (
    <Popover x={x} y={y} onClose={onClose} label="Row options">
      <div className="menu">
        <button type="button" className="item" onClick={act(() => setExcluded(ys.map((c) => c.id), r0, r1, !out))}>{out ? `Use ${n} again` : `Leave ${n} out of plots and fits`}</button>
        <button type="button" className="item" onClick={act(() => insertRow(r0))}>Insert row above</button>
        <button type="button" className="item" onClick={act(() => void copyText(toDelimited(Array.from({ length: r1 - r0 + 1 }, (_, i) => cols.map((c) => c.cells[r0 + i] ?? '')), '\t'), 'Row'))}>Copy</button>
        <button type="button" className="item danger" onClick={act(() => void removeRows(r0, r1))}>Delete {n}</button>
      </div>
    </Popover>
  );
}
