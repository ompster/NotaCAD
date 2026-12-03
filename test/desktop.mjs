// Checks the built Windows app by driving its WebView2 through the debugging port.
//   node test/desktop.mjs [path to NotaCAD.exe]
import { chromium } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const exe = resolve(process.argv[2] ?? join(root, 'dist', 'desktop', 'NotaCAD-portable.exe'));
const results = join(root, 'test', 'results');
mkdirSync(results, { recursive: true });
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const profile = mkdtempSync(join(tmpdir(), 'notacad-test-'));
const PORT = 9333;
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); if (!ok) failures++; };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

// Network connections held by the app and the browser processes it started.
function connections(pid) {
  const script = `$all = Get-CimInstance Win32_Process; $ids = @(${pid}); do { $n = $ids.Count; $ids += $all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object ProcessId } while ($ids.Count -ne $n); Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess } | ForEach-Object { "$($_.State) $($_.LocalAddress):$($_.LocalPort) $($_.RemoteAddress):$($_.RemotePort)" }; "processes $($ids.Count)"`;
  return execFileSync('pwsh', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim().split(/\r?\n/);
}

async function launch(args) {
  const app = spawn(exe, args, {
    cwd: root,
    env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT} --enable-unsafe-swiftshader` },
    stdio: 'ignore',
  });
  let browser;
  for (let i = 0; i < 60 && !browser; i++) {
    await wait(500);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(() => null);
  }
  if (!browser) { app.kill(); throw new Error('The debugging port did not open.'); }
  let page;
  for (let i = 0; i < 40 && !page; i++) {
    page = browser.contexts()[0]?.pages().find((p) => p.url().includes('tauri.localhost'));
    if (!page) await wait(250);
  }
  // Closes the window as a person would, so settings are saved.
  const stop = async () => {
    const gone = new Promise((done) => app.once('exit', done));
    execFileSync('taskkill', ['/pid', String(app.pid)], { stdio: 'ignore' });
    const closed = await Promise.race([gone.then(() => true), wait(15000).then(() => false)]);
    if (!closed) { app.kill(); check('the window closes when asked', false); }
    await browser.close().catch(() => {});
    await wait(2000);
  };
  return { app, page, stop };
}

const settled = (page) => page.waitForFunction(() => ['shown', 'empty', 'error'].includes(document.body.dataset.state), null, { timeout: 240000 });

try {
  // 1. Started with a file, as when a drawing is double-clicked.
  let { app, page, stop } = await launch([join(root, 'visualization_-_conference_room.dwg')]);
  await settled(page);
  const state = () => page.evaluate(() => `${document.body.dataset.state} | ${document.querySelector('#status').textContent} | ${document.querySelector('#error-text').textContent}`);
  check('opens the file it was started with', (await page.evaluate(() => document.body.dataset.state)) === 'shown', await state());
  await page.evaluate(() => { window.__blocked = []; document.addEventListener('securitypolicyviolation', (e) => window.__blocked.push(e.violatedDirective)); });
  check('no policy violations while loading', (await page.evaluate(() => window.__blocked.length)) === 0);
  await page.screenshot({ path: join(results, 'desktop-room.png') });
  const online = await page.evaluate(() => fetch('https://example.com/').then(() => 'reached', () => 'blocked'));
  check('the page cannot reach the internet', online === 'blocked');
  await page.evaluate(() => { location.href = 'https://example.com/'; });
  await wait(1500);
  check('the window cannot leave the built-in page', page.url().includes('tauri.localhost'), page.url());
  const engine = execFileSync('pwsh', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${app.pid} AND Name='msedgewebview2.exe'").CommandLine`], { encoding: 'utf8' });
  check('the browser engine is started with outside access cut off', engine.includes('--proxy-server=http://127.0.0.1:9'), engine.match(/--proxy-server=\S+/)?.[0] ?? 'no proxy argument');
  check('the test used its own settings folder', engine.includes(profile.split(/[\/]/).pop()), engine.match(/--user-data-dir=("[^"]+"|\S+)/)?.[0]);
  const net = connections(app.pid);
  const outside = net.filter((l) => !l.startsWith('processes') && !/ (127\.0\.0\.1|::1|0\.0\.0\.0|::):\d+$/.test(l));
  check('no network connections to other computers', outside.length === 0, JSON.stringify(net));

  // 2. A file dropped on the window, then the file picker, another format, and the theme.
  const dropped = join(root, 'samples', 'cadprops', 'fixture-plate.dxf');
  const cdp = await page.context().newCDPSession(page);
  for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x: 400, y: 400, data: { items: [], files: [dropped], dragOperationsMask: 1 } });
  const arrived = await page.waitForFunction(() => document.querySelector('#status').textContent.includes('fixture-plate') && document.body.dataset.state === 'shown', null, { timeout: 60000 }).then(() => true, () => false);
  check('a dropped file opens', arrived, await state());
  await page.setInputFiles('#file', join(root, 'samples', 'cadprops', 'bearing-housing.step'));
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('bearing') && document.body.dataset.state === 'shown', null, { timeout: 120000 });
  check('the file picker opens a STEP file', true);
  await page.click('#theme');
  await page.click('#about');
  check('About shows the version and the app libraries', await page.evaluate((v) => document.querySelector('#about-dialog').textContent.includes(`Version ${v}`) && /tauri 2\./.test(document.querySelector('#about-text').textContent), version));
  await page.screenshot({ path: join(results, 'desktop-about.png') });
  await wait(1000);
  await stop();

  // 3. Started with nothing: the theme is remembered.
  ({ app, page, stop } = await launch([]));
  // The page script, which applies the saved theme, has finished once the sample list is filled.
  await page.waitForFunction(() => document.querySelector('#samples-list')?.children.length > 0, null, { timeout: 60000 });
  check('the theme survives a restart', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'blueprint');
  await page.screenshot({ path: join(results, 'desktop-start.png') });
  await stop();

  // 4. A path that does not exist gives the normal error.
  ({ app, page, stop } = await launch([join(root, 'no-such-file.dwg')]));
  await settled(page);
  check('a missing file shows an error', (await page.evaluate(() => document.body.dataset.state)) === 'error', await page.evaluate(() => document.querySelector('#error-text').textContent));
  await stop();
} catch (err) {
  check('the app run', false, err.message);
} finally {
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* the engine can hold files briefly */ }
}
console.log(failures ? `${failures} FAILED` : 'All desktop checks passed');
process.exit(failures ? 1 : 0);
