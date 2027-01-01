// Drives the built app in a real browser. Run `npm run build` first, then `npm run e2e`.
// Needs Playwright: npm i --no-save playwright && npx playwright install chromium
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const out = new URL('./out/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const server = await preview({ preview: { port: Number(process.env.PORT ?? 4199), strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch();
const url = `http://localhost:${process.env.PORT ?? 4199}/`;
const only = process.argv[2];

const DATA = 'Time (h)\tRun 1\tError\n1\t18\t4\n2\t61\t4\n3\t80\t5\n4\t93\t5\n5\t104\t5\n6\t115\t6';
const paste = (page, text) => page.evaluate((t) => {
  const d = new DataTransfer(); d.setData('text/plain', t);
  document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
}, text);
/** Waits for the figure to contain this text; it redraws just after the data changes. */
const expectFigure = (page, re) => page.locator('.svg', { hasText: re }).waitFor();
/** Waits for the message strip to match; the figure updates just after the table. */
const expectIssue = (page, re) => page.locator('.issues', { hasText: re }).waitFor();
const shot = (page, name) => page.screenshot({ path: `${out}${name}.png` });
const exportAs = async (page, format) => {
  await page.keyboard.press('Control+e');
  await page.getByRole('radio', { name: format }).click();
  const files = [];
  const grab = (d) => files.push(d);
  page.on('download', grab);
  await page.getByRole('button', { name: `Export ${format}` }).click();
  await page.locator('.toast', { hasText: `Saved figure.${{ TIFF: 'tif' }[format] ?? format.toLowerCase()}` }).waitFor();
  await page.waitForTimeout(150);
  page.off('download', grab);
  const r = {};
  for (const d of files) { const p = out + d.suggestedFilename(); await d.saveAs(p); r[d.suggestedFilename()] = readFileSync(p); }
  return r;
};

const tests = {
  async 'paste, fit, export in every format'(page) {
    await shot(page, '1-start');
    await paste(page, DATA);
    await page.getByText('All data plotted').waitFor();
    await expectFigure(page, /Time \(h\).*Run 1|Run 1.*Time \(h\)/);
    await page.getByLabel('Model').selectOption('expoff');
    await page.getByText('95 % confidence band').click();
    await page.locator('.fit-card table').waitFor();
    assert.match(await page.locator('.fit-card').innerText(), /R²\s*0\.99/);
    await page.getByRole('tab', { name: 'Figure' }).click();
    await page.getByLabel('Title').fill('Growth of \\alpha, H_2O at 10^{-3} M');
    await shot(page, '2-fit');
    const pdf = await exportAs(page, 'PDF');
    assert.equal(pdf['figure.pdf'].subarray(0, 5).toString(), '%PDF-');
    assert.match(pdf['figure.csv'].toString(), /Time \(h\),Run 1,Error\n1,18,4\n/);
    const png = (await exportAs(page, 'PNG'))['figure.png'];
    assert.equal(png.readUInt32BE(16), Math.round((120 / 25.4) * 300));
    assert.match((await exportAs(page, 'SVG'))['figure.svg'].toString(), /^<svg[^>]+width="340\.16pt"/);
    assert.equal((await exportAs(page, 'TIFF'))['figure.tif'].subarray(0, 2).toString(), 'II');
  },
  async 'typos are flagged, and fixed by typing'(page) {
    await paste(page, DATA.replace('93', '9O'));
    await expectIssue(page, /isn’t a number.*B4/);
    await page.getByRole('button', { name: 'Show' }).first().click();
    await page.keyboard.type('93');
    await page.keyboard.press('Enter');
    await page.getByText('All data plotted').waitFor();
  },
  async 'bad axis limits never crash or apply'(page) {
    await paste(page, DATA);
    await page.getByRole('tab', { name: 'Axes' }).click();
    const min = page.getByLabel('X axis minimum');
    await min.fill('abc');
    assert.equal(await min.getAttribute('aria-invalid'), 'true');
    await min.fill('0');
    await page.getByLabel('X axis maximum').fill('-5');
    await expectIssue(page, /minimum must be below/);
  },
  async 'typing works like a spreadsheet, and undoes'(page) {
    await page.keyboard.type('1, 2, 3, 4'); // a list fills the column
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+Home');
    await page.keyboard.press('ArrowRight');
    for (const v of ['2', '4', '6', '8']) { await page.keyboard.type(v); await page.keyboard.press('Enter'); }
    await page.getByText('All data plotted').waitFor();
    await page.keyboard.press('Control+z');
    await expectIssue(page, /1 X value has no Y \(B4\)/);
    await page.keyboard.press('Control+Shift+z');
    await page.getByText('All data plotted').waitFor();
    await page.keyboard.press('Control+Home');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Delete');
    await expectIssue(page, /2 Y values have no X \(A1, A2\)/);
  },
  async 'calculated columns'(page) {
    await paste(page, 'x\ta\tb\tc\n1\t1\t2\t3\n2\t4\t5\t9');
    await page.getByLabel('Add a column').click();
    await page.getByLabel(/Column E/).first().click();
    await page.getByLabel('Calculate this column').fill('mean(B, C, D)');
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.locator('.cell.calc').evaluateAll((e) => e.slice(0, 2).map((c) => c.textContent)), ['2', '6']);
  },
  async 'editing on the figure: label, legend, point, zoom'(page) {
    await page.getByText('Try an example').click();
    await page.locator('[data-tag="xlabel"] text').first().click();
    await page.getByLabel('Text', { exact: true }).fill('Hours');
    await page.keyboard.press('Enter');
    await page.locator('.svg', { hasText: 'Hours' }).waitFor();
    const n = await page.locator('.ring').count();
    const mark = await page.locator('.paper').boundingBox();
    const legend = await page.locator('[data-tag="legend"]').first().boundingBox();
    await page.mouse.move(legend.x + 20, legend.y + 10); await page.mouse.down();
    await page.mouse.move(legend.x - 60, legend.y - 30, { steps: 5 }); await page.mouse.up();
    await page.waitForTimeout(200);
    const moved = await page.locator('[data-tag="legend"]').first().boundingBox();
    assert.ok(Math.abs(moved.x - legend.x + 80) < 3, `legend moved ${moved.x - legend.x}`);
    // zoom
    const cx = mark.x + mark.width / 2, cy = mark.y + mark.height / 2;
    await page.mouse.move(cx - 40, cy - 90); await page.mouse.down();
    await page.mouse.move(cx + 90, cy + 20, { steps: 5 });
    await shot(page, '3-zooming');
    await page.mouse.up();
    await page.getByText('Show all data').click();
    await page.getByText('Show all data').waitFor({ state: 'hidden' });
    await page.locator('.paper:not(.stale)').waitFor(); // redrawn at full scale
    assert.equal(n, 0);
    // click a point
    const hit = await page.evaluate(() => { const p = document.querySelector('[data-tag^="series:"][fill]:not([fill="none"]):not([opacity])'); const b = p.getBoundingClientRect(); return { x: b.left, y: b.bottom }; });
    await page.mouse.click(hit.x + 4, hit.y - 4);
    await page.getByText('Leave this point out').click();
    assert.equal(await page.locator('.cell.out').count(), 1);
    await shot(page, '4-excluded');
  },
  async 'other figures, options and kinds of axis'(page) {
    await paste(page, 'Treatment\tYield\tSD\tPurity\tSD\nControl\t42\t3\t80\t2\nDrug A\t58\t4\t85\t3\nDrug B\t71\t5\t91\t2');
    for (const r of ['Yield', 'Purity']) { await page.locator('.series-item .pick', { hasText: r }).click(); await page.getByRole('radio', { name: 'Bars' }).click(); }
    await page.getByText('Right-hand axis').click();
    await shot(page, '5-bars');
    await expectFigure(page, /Drug A/);
    await page.getByRole('radio', { name: 'Box plot' }).click();
    await page.getByRole('radio', { name: 'Histogram' }).click();
    await expectFigure(page, /Count/);
  },
  async 'session survives a reload; files open and save'(page) {
    await paste(page, DATA);
    await page.waitForTimeout(700);
    await page.reload();
    await page.getByText('All data plotted').waitFor();
    await expectFigure(page, /Run 1/);
    const [d] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
    await d.saveAs(out + 'p.sgraph');
    await page.keyboard.press('Control+n'); // just saved, so no question
    await page.getByText('Paste your data').waitFor();
    const open = async (f) => { const [c] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+o')]); await c.setFiles(f); };
    await open(out + 'p.sgraph');
    await page.getByText('All data plotted').waitFor();
    await open(new URL('../Images/e.txt', import.meta.url).pathname); // saved by version 1
    await page.getByText('Mass (kg)').first().waitFor();
    assert.equal(await page.locator('.series-item').count(), 4);
    writeFileSync(out + 'bad.sgraph', 'nope');
    await open(out + 'bad.sgraph');
    await page.locator('.toast.error').waitFor();
    assert.equal(await page.locator('.series-item').count(), 4); // nothing lost
  },
  async 'asks before unsaved work is replaced'(page) {
    const dialog = page.locator('dialog.confirm');
    const press = (name) => dialog.getByRole('button', { name, exact: true }).click();
    await page.keyboard.press('Control+n'); // nothing to lose
    assert.equal(await dialog.count(), 0);
    await paste(page, DATA);
    await expectFigure(page, /Run 1/);
    await page.keyboard.press('Control+n');
    await dialog.waitFor();
    await shot(page, '8-confirm');
    await page.keyboard.press('Control+n'); // shortcuts are ignored meanwhile
    await page.keyboard.press('Escape');
    assert.equal(await dialog.count(), 0);
    await expectFigure(page, /Run 1/);
    // opening asks too, and Cancel keeps the work
    writeFileSync(out + 'other.csv', 'Dose,Reply\n1,2\n2,3\n');
    const pick = async () => { const [c] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+o')]); await c.setFiles(out + 'other.csv'); };
    await pick(); await press('Cancel');
    await expectFigure(page, /Run 1/);
    // Save writes the file first
    await pick();
    const [d] = await Promise.all([page.waitForEvent('download'), press('Save')]);
    assert.match(d.suggestedFilename(), /\.sgraph$/);
    await expectFigure(page, /Reply/);
    await pick(); // unchanged import: no question
    await page.waitForTimeout(300);
    assert.equal(await dialog.count(), 0);
    await page.keyboard.type('5'); await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'New' }).click();
    await press('Don’t save');
    await page.getByText('Paste your data').waitFor();
  },
  async 'asks before deleting or pasting over data'(page) {
    const dialog = page.locator('dialog.confirm');
    const press = (name) => dialog.getByRole('button', { name, exact: true }).click();
    const cell = (n) => page.locator('.cell').nth(n).textContent();
    await paste(page, DATA);
    await expectFigure(page, /Run 1/);
    await page.keyboard.press('Control+Home');
    await paste(page, '9\n8\n7');
    assert.match(await dialog.innerText(), /3 filled cells/);
    await press('Cancel');
    assert.equal(await cell(0), '1');
    await page.keyboard.type('9, 8, 7'); await page.keyboard.press('Enter');
    assert.match(await dialog.innerText(), /2 filled cells/);
    await page.keyboard.press('Enter'); // the default button
    await page.waitForFunction(() => document.querySelectorAll('.cell')[3].textContent === '8');
    await page.keyboard.press('Control+z'); // focus is back in the table
    await page.waitForFunction(() => document.querySelectorAll('.cell')[3].textContent === '2');
    await page.getByLabel(/Column C/).first().click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    assert.match(await dialog.innerText(), /contains 6 values/);
    await press('Cancel');
    assert.equal(await page.locator('.col-head').count(), 3);
    await page.getByLabel('Row 2', { exact: true }).click({ button: 'right' });
    await page.getByRole('button', { name: 'Delete row' }).click();
    await press('Delete');
    await page.waitForFunction(() => document.querySelectorAll('.cell')[3].textContent === '3');
    // an empty column goes without a question
    await page.getByLabel('Add a column').click();
    await page.getByLabel(/Column D/).first().click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    assert.equal(await dialog.count(), 0);
  },
  async 'Excel files with dates, and dark mode'(page) {
    await page.emulateMedia({ colorScheme: 'dark' });
    const [c] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Open a file' }).click()]);
    await c.setFiles(new URL('../tests/fixtures/dates.xlsx', import.meta.url).pathname);
    await page.locator('.svg', { hasText: '2 Jan' }).waitFor();
    await expectIssue(page, /1 X value has no Y \(B3\)/);
    await page.getByRole('tab', { name: 'Axes' }).click();
    await page.getByLabel('X axis minimum').fill('2024-01-02');
    await page.getByLabel(/Column B/).first().click();
    await shot(page, '7-dark');
  },
  async 'stays quick with 50,000 rows'(page) {
    const rows = Array.from({ length: 50000 }, (_, i) => `${i}\t${(Math.sin(i / 3000) + Math.sin(i * 12.9898) * 0.2).toFixed(4)}`).join('\n');
    const t = Date.now();
    await paste(page, rows);
    await page.getByText('All data plotted').waitFor();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const load = Date.now() - t;
    const t2 = Date.now();
    await page.keyboard.type('7'); await page.keyboard.press('Enter');
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    console.log(`    50,000 points: paste to plot ${load} ms, edit one cell ${Date.now() - t2} ms`);
    await shot(page, '6-large');
    assert.ok(load < 8000);
  },
};

const results = await Promise.all(Object.entries(tests).filter(([n]) => !only || n.includes(only)).map(async ([name, run]) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  page.on('filechooser', () => {}); // start intercepting now; otherwise the first shortcut can win the race
  page.on('dialog', (d) => d.accept()); // the browser's own "leave this page?"
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  try {
    await page.goto(url);
    await page.locator('.keys').waitFor({ state: 'attached' });
    await run(page);
    assert.deepEqual(errors, []);
    console.log(`  ✓ ${name}`);
    return true;
  } catch (e) {
    console.log(`  ✗ ${name}\n    ${(e.stack.match(/run\.mjs:\d+/g) ?? []).join(" ")} ${String(e.message).split('\n').slice(0, 9).join('\n    ')}\n    ${errors.join('\n    ')}`);
    await shot(page, `FAIL-${name.slice(0, 12).replace(/\W/g, '_')}`).catch(() => {});
    return false;
  } finally { await ctx.close(); }
}));
await browser.close();
await server.close();
process.exit(results.every(Boolean) ? 0 : 1);
