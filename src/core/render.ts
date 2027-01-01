import { eachSeg, FAMILY, runAt, type PathNode, type Scene, type Seg } from './scene';

const r2 = (v: number) => Math.round(v * 100) / 100;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function svgPath(d: Seg): string {
  const out: string[] = [];
  eachSeg(d, (op, a, b, c, e, g, h) => {
    if (op === 0) out.push(`M${r2(a)} ${r2(b)}`);
    else if (op === 1) out.push(`L${r2(a)} ${r2(b)}`);
    else if (op === 2) out.push(`C${r2(a)} ${r2(b)} ${r2(c)} ${r2(e)} ${r2(g)} ${r2(h)}`);
    else out.push('Z');
  });
  return out.join('');
}

/** SVG markup. `interactive` adds data-tag attributes for the on-screen editor. */
export function toSVG(scene: Scene, o: { interactive?: boolean; transparent?: boolean } = {}): string {
  const clips = new Map<string, string>();
  const body: string[] = [];
  for (const n of scene.nodes) {
    if (n.tag === 'paper' && o.transparent) continue;
    const tag = o.interactive && n.tag ? ` data-tag="${esc(n.tag)}"` : '';
    if (n.t === 'path') {
      if (!n.d.length) continue;
      let clip = '';
      if (n.clip) {
        const k = [n.clip.x, n.clip.y, n.clip.w, n.clip.h].map(r2).join(' ');
        if (!clips.has(k)) clips.set(k, `c${clips.size}`);
        clip = ` clip-path="url(#${clips.get(k)})"`;
      }
      const d = svgPath(n.d);
      const dash = n.dash ? ` stroke-dasharray="${n.dash.map(r2).join(' ')}"` : '';
      body.push(`<path d="${d}" fill="${n.fill ?? 'none'}"${n.stroke ? ` stroke="${n.stroke}" stroke-width="${r2(n.width ?? 1)}" stroke-linejoin="round"${dash}` : ''}${n.opacity !== undefined && n.opacity !== 1 ? ` opacity="${r2(n.opacity)}"` : ''}${clip}${tag}/>`);
      // A wide invisible twin makes thin lines easy to click.
      if (o.interactive && n.stroke && !n.fill && n.tag?.startsWith('series:') && n.d.length < 30000)
        body.push(`<path d="${d}" fill="none" stroke="#000" stroke-opacity="0" stroke-width="7"${clip}${tag}/>`);
    } else {
      const fam = esc(FAMILY[n.font]);
      const t = n.rotate ? ` transform="rotate(${n.rotate} ${r2(n.x)} ${r2(n.y)})"` : '';
      body.push(`<g fill="${n.color}" font-family="${fam}"${n.bold ? ' font-weight="bold"' : ''}${t}${tag}>`);
      if (o.interactive && tag) body.push(`<rect x="${r2(n.x - 3)}" y="${r2(n.y - n.size - 1)}" width="${r2(n.w + 6)}" height="${r2(n.size * 1.4 + 2)}" fill="#000" fill-opacity="0"/>`);
      for (const r of n.runs) body.push(`<text x="${r2(n.x + r.dx)}" y="${r2(n.y + r.dy)}" font-size="${r2(r.size)}" xml:space="preserve">${esc(r.s)}</text>`);
      body.push('</g>');
    }
  }
  const defs = [...clips].map(([k, id]) => { const [x, y, w, h] = k.split(' '); return `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath>`; }).join('');
  const size = o.interactive ? '' : ` width="${r2(scene.w)}pt" height="${r2(scene.h)}pt"`;
  return `<svg xmlns="http://www.w3.org/2000/svg"${size} viewBox="0 0 ${r2(scene.w)} ${r2(scene.h)}">${defs ? `<defs>${defs}</defs>` : ''}${body.join('')}</svg>`;
}

function trace(ctx: CanvasRenderingContext2D, d: Seg) {
  ctx.beginPath();
  eachSeg(d, (op, a, b, c, e, g, h) => {
    if (op === 0) ctx.moveTo(a, b);
    else if (op === 1) ctx.lineTo(a, b);
    else if (op === 2) ctx.bezierCurveTo(a, b, c, e, g, h);
    else ctx.closePath();
  });
}

export function toCanvas(scene: Scene, dpi: number, transparent = false): HTMLCanvasElement {
  const k = dpi / 72;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(scene.w * k);
  canvas.height = Math.round(scene.h * k);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This image is too large to create. Try a lower resolution.');
  ctx.scale(canvas.width / scene.w, canvas.height / scene.h);
  ctx.lineJoin = 'round';
  for (const n of scene.nodes) {
    if (n.tag === 'paper' && transparent) continue;
    ctx.save();
    if (n.t === 'path') {
      if (n.clip) { ctx.beginPath(); ctx.rect(n.clip.x, n.clip.y, n.clip.w, n.clip.h); ctx.clip(); }
      ctx.globalAlpha = n.opacity ?? 1;
      trace(ctx, n.d);
      if (n.fill) { ctx.fillStyle = n.fill; ctx.fill(); }
      if (n.stroke) { ctx.strokeStyle = n.stroke; ctx.lineWidth = n.width ?? 1; ctx.setLineDash(n.dash ?? []); ctx.stroke(); }
    } else {
      ctx.translate(n.x, n.y);
      ctx.rotate((n.rotate * Math.PI) / 180);
      ctx.fillStyle = n.color;
      for (const r of n.runs) { ctx.font = `${n.bold ? 'bold ' : ''}${r.size}px ${FAMILY[n.font]}`; ctx.fillText(r.s, r.dx, r.dy); }
    }
    ctx.restore();
  }
  // Browsers return a blank canvas, not an error, when it exceeds their size limit.
  if (!transparent && ctx.getImageData(0, 0, 1, 1).data[3] !== 255) throw new Error('This image is too large to create. Try a lower resolution.');
  return canvas;
}

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(b: Uint8Array) { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** Record the resolution in the file so it opens at its real physical size. */
export function withPngDpi(png: Uint8Array, dpi: number): Uint8Array<ArrayBuffer> {
  const chunk = new Uint8Array(21);
  const v = new DataView(chunk.buffer);
  v.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // pHYs
  const ppm = Math.round(dpi / 0.0254);
  v.setUint32(8, ppm); v.setUint32(12, ppm); chunk[16] = 1;
  v.setUint32(17, crc32(chunk.subarray(4, 17)));
  const out = new Uint8Array(png.length + 21); // goes right after the 33-byte signature + IHDR
  out.set(png.subarray(0, 33)); out.set(chunk, 33); out.set(png.subarray(33), 54);
  return out;
}

export async function toPNG(scene: Scene, dpi: number, transparent: boolean): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = toCanvas(scene, dpi, transparent);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('This image is too large to create. Try a lower resolution.');
  return withPngDpi(new Uint8Array(await blob.arrayBuffer()), dpi);
}

/** Uncompressed RGB TIFF, as many journals ask for. */
export function encodeTIFF(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, dpi: number): Uint8Array<ArrayBuffer> {
  const entries: [number, number, number, number][] = [
    [256, 4, 1, w], [257, 4, 1, h], [258, 3, 3, 158], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, 1, 180],
    [277, 3, 1, 3], [278, 4, 1, h], [279, 4, 1, w * h * 3], [282, 5, 1, 164], [283, 5, 1, 172], [296, 3, 1, 2],
  ];
  const out = new Uint8Array(180 + w * h * 3);
  const v = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  v.setUint16(8, entries.length, true);
  entries.forEach(([tag, type, count, value], i) => {
    const o = 10 + i * 12;
    v.setUint16(o, tag, true); v.setUint16(o + 2, type, true); v.setUint32(o + 4, count, true);
    if (type === 3 && count === 1) v.setUint16(o + 8, value, true); else v.setUint32(o + 8, value, true);
  });
  [8, 8, 8].forEach((b, i) => v.setUint16(158 + i * 2, b, true));
  for (const o of [164, 172]) { v.setUint32(o, Math.round(dpi), true); v.setUint32(o + 4, 1, true); }
  for (let i = 0, j = 180; i < rgba.length; i += 4) { out[j++] = rgba[i]!; out[j++] = rgba[i + 1]!; out[j++] = rgba[i + 2]!; }
  return out;
}

export function toTIFF(scene: Scene, dpi: number): Uint8Array<ArrayBuffer> {
  const c = toCanvas(scene, dpi);
  return encodeTIFF(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data, c.width, c.height, dpi);
}

export type FontLoader = (font: 'sans' | 'serif', bold: boolean) => Promise<Uint8Array>;

/** Vector PDF with embedded fonts. jsPDF is loaded only when it is first needed. */
export async function toPDF(scene: Scene, loadFont: FontLoader, title = ''): Promise<Uint8Array<ArrayBuffer>> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt', format: [scene.w, scene.h], orientation: scene.w > scene.h ? 'l' : 'p', compress: true, precision: 3, putOnlyUsedFonts: true });
  doc.setProperties({ title, creator: 'SimpleGraph' });
  const faces = new Set(scene.nodes.flatMap((n) => (n.t === 'text' ? [`${n.font}-${n.bold ? 'bold' : 'normal'}`] : [])));
  for (const f of faces) {
    const [font, style] = f.split('-') as ['sans' | 'serif', string];
    const bytes = await loadFont(font, style === 'bold');
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
    doc.addFileToVFS(`${f}.ttf`, btoa(bin));
    doc.addFont(`${f}.ttf`, font, style);
  }
  doc.setLineJoin('round');
  const draw = (n: PathNode) => {
    if (!n.d.length || (!n.fill && !n.stroke)) return;
    doc.saveGraphicsState();
    if (n.clip) { doc.rect(n.clip.x, n.clip.y, n.clip.w, n.clip.h, null); doc.clip(); doc.discardPath(); }
    if (n.opacity !== undefined && n.opacity !== 1) doc.setGState(doc.GState({ opacity: n.opacity, 'stroke-opacity': n.opacity }));
    if (n.fill) doc.setFillColor(n.fill);
    if (n.stroke) { doc.setDrawColor(n.stroke); doc.setLineWidth(n.width ?? 1); doc.setLineDashPattern(n.dash ?? [], 0); }
    eachSeg(n.d, (op, a, b, c, e, g, h) => {
      if (op === 0) doc.moveTo(a, b);
      else if (op === 1) doc.lineTo(a, b);
      else if (op === 2) doc.curveTo(a, b, c, e, g, h);
      else doc.close();
    });
    if (n.fill && n.stroke) doc.fillStroke(); else if (n.fill) doc.fill(); else doc.stroke();
    doc.restoreGraphicsState();
  };
  for (const n of scene.nodes) {
    if (n.tag === 'paper') continue;
    if (n.t === 'path') { draw(n); continue; }
    doc.setFont(n.font, n.bold ? 'bold' : 'normal');
    doc.setTextColor(n.color);
    for (const r of n.runs) {
      const [x, y] = runAt(n, r);
      doc.setFontSize(r.size);
      doc.text(r.s, x, y, { angle: -n.rotate });
    }
  }
  return new Uint8Array(doc.output('arraybuffer'));
}
