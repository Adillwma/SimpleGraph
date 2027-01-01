import { useLayoutEffect, useRef } from 'react';
import type { Question } from '../store';

export function Confirm({ q, onClosed }: { q: Question; onClosed: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { ref.current!.showModal(); }, []);
  const answer = (id: string | null) => { ref.current!.close(); q.answer(id); setTimeout(onClosed); };
  return (
    <dialog ref={ref} className="confirm" aria-labelledby="confirm-title" aria-describedby="confirm-text" onCancel={(e) => { e.preventDefault(); answer(null); }}>
      <h2 id="confirm-title">{q.title}</h2>
      <p id="confirm-text">{q.text}</p>
      <div>
        {q.choices.map((c, i) => <button key={c.id} type="button" autoFocus={i === 0} className={i === 0 ? `primary ${c.danger ? 'destroy' : ''}` : c.danger ? 'danger' : ''} onClick={() => answer(c.id)}>{c.label}</button>)}
        {!q.choices.some((c) => c.id === 'keep') && <button type="button" onClick={() => answer(null)}>Cancel</button>}
      </div>
    </dialog>
  );
}
