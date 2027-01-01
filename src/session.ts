/** Keeps the current work in the browser database, so closing or crashing never loses it. */
const open = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open('simplegraph', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('session');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
const run = async <T,>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await open();
  try {
    return await new Promise<T>((ok, no) => { const r = f(db.transaction('session', mode).objectStore('session')); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  } finally { db.close(); }
};
export interface Session { json: string; name: string; /** nothing was unsaved */ saved?: boolean }
export const saveSession = (s: Session) => run('readwrite', (o) => o.put(s, 'last')).catch((e) => console.error('autosave', e));
export const loadSession = () => run<Session | undefined>('readonly', (o) => o.get('last')).catch(() => undefined);

export function preference<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v === null ? fallback : (JSON.parse(v) as T); } catch { return fallback; }
}
export const remember = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } };
