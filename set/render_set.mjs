// Renders every model of the set with the web editor itself (headless Chrome, UI hidden) into OUT/renders/ (see designs.mjs).
// Needs docs/ served: python -m http.server 8765 -d docs   then: node set/render_set.mjs [filter]
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { all, OUT as ROOT } from './designs.mjs';
const BASE = 'http://localhost:8765/', OUT = process.env.OUTDIR ? new URL('file:///' + process.env.OUTDIR + '/') : new URL('renders/', ROOT), only = process.argv[2] || '';
mkdirSync(OUT, { recursive: true });
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9334',
  '--user-data-dir=' + process.env.TEMP + '/traysetprof', '--disk-cache-size=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', 'about:blank']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws; for (let i = 0; i < 50 && !ws; i++) { await sleep(200);
  try { ws = (await (await fetch('http://127.0.0.1:9334/json')).json()).find(x => x.type === 'page').webSocketDebuggerUrl; } catch {} }
const s = new WebSocket(ws); await new Promise(r => s.onopen = r);
let id = 0; const pend = {}; s.onmessage = e => { const m = JSON.parse(e.data); pend[m.id]?.(m.result); };
const cmd = (method, params = {}) => new Promise(r => { pend[++id] = r; s.send(JSON.stringify({ id, method, params })); });
const js = async e => (await cmd('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result.value;
await cmd('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1050, deviceScaleFactor: 1, mobile: false });
// layout before the app's first frame (the camera aims once per size), checkboxes after it loaded
await cmd('Page.enable'); await cmd('Network.enable'); await cmd('Network.setCacheDisabled', { cacheDisabled: true }); // else an old model.js comes from the cache
await cmd('Page.addScriptToEvaluateOnNewDocument', { source: `new MutationObserver((_, o) => { if (!document.head) return; o.disconnect();
  document.head.append(Object.assign(document.createElement('style'), { textContent:
  'body{grid-template-columns:1fr!important} aside,#info,#err,#toggles,#actions{display:none!important}' })) }).observe(document, { childList: true, subtree: true })` });
const HIDE = `for (const k of ['dims','grips']) { const c = document.getElementById(k); c.checked = false; c.dispatchEvent(new Event('change')); }`;
let n = 0;
// LIST=file.json: render [{file, state}] from there instead of the set (e.g. candidates)
const models = process.env.LIST ? JSON.parse((await import('node:fs')).readFileSync(process.env.LIST, 'utf8')) : all();
for (const m of models.filter(m => m.file.startsWith(only))) {
  await cmd('Page.navigate', { url: `${BASE}?n=${n++}#${new URLSearchParams(m.state)}` });
  for (let i = 0; i < 100 && !(await js(`document.getElementById('info')?.textContent.includes('cells')`)); i++) await sleep(100);
  await js(HIDE); await sleep(700);
  const shot = await cmd('Page.captureScreenshot', {});
  writeFileSync(new URL(m.file + '.png', OUT), Buffer.from(shot.data, 'base64')); console.log(m.file);
}
chrome.kill(); process.exit(0);
