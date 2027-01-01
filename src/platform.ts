import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

/** A file the user picked. `id` exists only in the desktop app, where it can be re-read and overwritten. */
export interface FileRef { name: string; id: number | null }
export const isDesktop = '__TAURI_INTERNALS__' in window;

type Handle = { id: number; name: string };
const read = async (h: Handle) => new Uint8Array(await invoke<ArrayBuffer>('read_file', { id: h.id }));
const raw = <T>(cmd: string, id: number, bytes: Uint8Array) => invoke<T>(cmd, bytes, { headers: { 'x-file-id': String(id) } });

export interface Opened { file: FileRef; bytes: Uint8Array }

export async function startupFile(): Promise<Opened | null> {
  if (!isDesktop) return null;
  const h = await invoke<Handle | null>('startup_file');
  return h && { file: h, bytes: await read(h) };
}

export async function openFile(): Promise<Opened | null> {
  if (isDesktop) {
    const h = await invoke<Handle | null>('pick_open');
    return h && { file: h, bytes: await read(h) };
  }
  return new Promise((done) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.sgraph,.csv,.tsv,.txt,.dat,.xlsx';
    // It must be in the page: a detached input can be garbage-collected while the picker is open.
    input.hidden = true;
    document.body.append(input);
    input.onchange = () => { const f = input.files?.[0]; input.remove(); done(f ? fromBlob(f) : null); };
    input.oncancel = () => { input.remove(); done(null); };
    input.click();
  });
}

export const fromBlob = async (f: File): Promise<Opened> => ({ file: { name: f.name, id: null }, bytes: new Uint8Array(await f.arrayBuffer()) });

function download(name: string, bytes: Uint8Array<ArrayBuffer>) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes]));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/** Ask where to save. Null if the user cancels. */
export async function pickSave(name: string, label: string, ext: string): Promise<FileRef | null> {
  return isDesktop ? invoke<Handle | null>('pick_save', { name, label, ext }) : { name, id: null };
}

export async function write(file: FileRef, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
  if (file.id !== null) await raw('write_file', file.id, bytes);
  else download(file.name, bytes);
}

/** Save the data next to a figure, never replacing an existing file. Returns the name used. */
export async function writeDataBeside(figure: FileRef, bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (figure.id !== null) return raw<string>('write_data_beside', figure.id, bytes);
  const name = figure.name.replace(/\.[^.]*$/, '') + '.csv';
  download(name, bytes);
  return name;
}

export const fileStamp = (id: number) => invoke<string>('file_stamp', { id });
export const readAgain = (f: FileRef) => read({ id: f.id!, name: f.name });
export const setPinned = (pinned: boolean) => invoke('set_pinned', { pinned });
export const setUnsaved = (unsaved: boolean) => invoke('set_unsaved', { unsaved });
export const closeWindow = () => invoke('close_window');
/** Runs when the user tries to close the window with unsaved work. */
export function onCloseRequest(f: () => Promise<void>): () => void {
  if (!isDesktop) return () => {};
  const stop = listen('close-requested', () => { void invoke('close_seen'); void f(); });
  return () => void stop.then((s) => s());
}
export const setTitle = (title: string) => { document.title = title; if (isDesktop) void invoke('set_title', { title }); };
