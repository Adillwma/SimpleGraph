import { useEffect, useRef, useState, type ReactNode } from 'react';
import { parseCell, parseDate } from '../core/numbers';

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="field" title={hint}><span>{label}</span>{children}</label>;
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => <button key={o.v} type="button" role="radio" aria-checked={o.v === value} title={o.title} aria-label={o.title} className={o.v === value ? 'on' : ''} onClick={() => onChange(o.v)}>{o.label}</button>)}
    </div>
  );
}

export function Select<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; label: string; group?: string }[]; onChange: (v: T) => void; label?: string }) {
  const groups = [...new Set(options.map((o) => o.group ?? ''))];
  const items = (g: string) => options.filter((o) => (o.group ?? '') === g).map((o) => <option key={o.v} value={o.v}>{o.label}</option>);
  return <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>{groups.map((g) => (g ? <optgroup key={g} label={g}>{items(g)}</optgroup> : items(g)))}</select>;
}

/** Applies as you type when valid; stays red and changes nothing when not. */
export function NumberInput({ value, onChange, placeholder, min, max, date, label, step }: {
  value: number | null; onChange: (v: number | null) => void; placeholder?: string; min?: number; max?: number; date?: boolean; label?: string; step?: number;
}) {
  const show = (v: number | null) => (v === null ? '' : date ? new Date(v).toISOString().slice(0, 16).replace('T', ' ').replace(' 00:00', '') : String(v));
  const [draft, setDraft] = useState<string | null>(null);
  const parse = (s: string): number | null | undefined => {
    if (!s.trim()) return placeholder === undefined ? undefined : null;
    const v = date ? parseDate(s) : parseCell(s);
    return typeof v !== 'number' || (min !== undefined && v < min) || (max !== undefined && v > max) ? undefined : v;
  };
  const bad = draft !== null && parse(draft) === undefined;
  return (
    <input
      aria-label={label} aria-invalid={bad} className={bad ? 'bad' : ''} placeholder={placeholder} inputMode="decimal" spellCheck={false}
      title={bad ? (date ? 'Use a date such as 2024-05-31' : min !== undefined || max !== undefined ? `Enter a number${min !== undefined ? ` from ${min}` : ''}${max !== undefined ? ` up to ${max}` : ''}` : 'Enter a number') : undefined}
      value={draft ?? show(value)}
      onChange={(e) => { setDraft(e.target.value); const v = parse(e.target.value); if (v !== undefined && v !== value) onChange(v); }}
      onBlur={() => setDraft(null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') { setDraft(null); e.stopPropagation(); }
        if (step && value !== null && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          const v = Number((value + (e.key === 'ArrowUp' ? step : -step)).toFixed(6));
          if ((min === undefined || v >= min) && (max === undefined || v <= max)) { setDraft(null); onChange(v); }
        }
      }}
    />
  );
}

export function Slider({ value, min, max, step, onChange, label }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; label: string }) {
  return <span className="slider"><input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} /><output>{value}</output></span>;
}

export const Toggle = ({ value, onChange, children, title }: { value: boolean; onChange: (v: boolean) => void; children: ReactNode; title?: string }) => (
  <label className="toggle" title={title}><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>
);

/** A panel that closes on Escape or a click elsewhere. */
export function Popover({ x, y, right, onClose, children, label }: { x?: number; y: number; right?: number; onClose: () => void; children: ReactNode; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const [shift, setShift] = useState({ x: 0, y: 0 });
  useEffect(() => {
    const el = ref.current!;
    const b = el.getBoundingClientRect();
    setShift({ x: Math.min(0, innerWidth - 8 - b.right), y: Math.min(0, innerHeight - 8 - b.bottom) });
    const before = document.activeElement as HTMLElement | null;
    (el.querySelector<HTMLElement>('[autofocus], [data-autofocus]') ?? el).focus();
    const down = (e: MouseEvent) => { if (!el.contains(e.target as Node)) close.current(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close.current(); } };
    document.addEventListener('mousedown', down, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('mousedown', down, true);
      document.removeEventListener('keydown', key, true);
      if (el.contains(document.activeElement) || document.activeElement === document.body) before?.focus({ preventScroll: true });
    };
  }, []);
  return <div ref={ref} tabIndex={-1} role="dialog" aria-label={label} className="popover" style={{ left: x, right, top: y, transform: `translate(${shift.x}px, ${shift.y}px)` }}>{children}</div>;
}
