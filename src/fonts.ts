import { setMeasure } from './core/scene';

const file = (font: 'sans' | 'serif', bold: boolean) => `./fonts/Liberation${font === 'sans' ? 'Sans' : 'Serif'}-${bold ? 'Bold' : 'Regular'}.ttf`;
const cache = new Map<string, Promise<Uint8Array>>();

export function loadFont(font: 'sans' | 'serif', bold: boolean): Promise<Uint8Array> {
  const url = file(font, bold);
  let p = cache.get(url);
  if (!p) cache.set(url, (p = fetch(url).then(async (r) => { if (!r.ok) throw new Error('A font is missing from this installation'); return new Uint8Array(await r.arrayBuffer()); })));
  return p;
}

/** Figures use bundled fonts, so they look the same on every computer. */
export async function initFonts() {
  await Promise.all((['sans', 'serif'] as const).flatMap((f) => [false, true].map(async (b) => {
    const face = new FontFace(f === 'sans' ? 'Liberation Sans' : 'Liberation Serif', (await loadFont(f, b)) as Uint8Array<ArrayBuffer>, { weight: b ? 'bold' : 'normal' });
    document.fonts.add(await face.load());
  }))).catch((e) => console.error(e));
  const ctx = document.createElement('canvas').getContext('2d')!;
  setMeasure((s, f, b) => {
    ctx.font = `${b ? 'bold ' : ''}100px ${f === 'sans' ? '"Liberation Sans", Arial, sans-serif' : '"Liberation Serif", "Times New Roman", serif'}`;
    return ctx.measureText(s).width / 100;
  });
}
