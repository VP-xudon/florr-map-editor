// dev/_maptool/cdp.js — 极简 Edge headless + CDP 驱动（仅供本地验证脚本使用）
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch(opts = {}) {
  const W = opts.width || 1600, H = opts.height || 950;
  const port = opts.port || 9479;
  const bins = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].filter((p) => fs.existsSync(p));
  if (!bins.length) throw new Error('找不到 Edge/Chrome');
  const prof = path.join(__dirname, 'prof' + Date.now() + Math.floor(Math.random() * 1000));
  const ch = spawn(bins[0], ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-port=' + port,
    '--window-size=' + W + ',' + H, '--user-data-dir=' + prof, '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });
  let page = null;
  for (let i = 0; i < 100; i++) {
    try {
      const l = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
      page = l.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) break;
    } catch (e) { /* not up */ }
    await sleep(200);
  }
  if (!page) { ch.kill(); throw new Error('CDP 没起来'); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const waits = new Map(); const events = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); }
    else if (m.method) events.push(m);
  };
  await new Promise((r) => { ws.onopen = r; });
  const send = (method, params) => new Promise((res, rej) => {
    const i = ++id; waits.set(i, (m) => { if (m.error) rej(new Error(method + ': ' + m.error.message)); else res(m.result); });
    ws.send(JSON.stringify({ id: i, method, params: params || {} }));
  });
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  const api = {
    send, events,
    async goto(url) { await send('Page.navigate', { url }); await sleep(opts.navWait || 900); },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error('eval 异常: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
      return r.result.value;
    },
    async waitFor(expression, timeout = 20000, step = 200) {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        try { if (await api.eval(expression)) return true; } catch (e) { /* retry */ }
        await sleep(step);
      }
      return false;
    },
    async screenshot(file, clip) {
      const r = await send('Page.captureScreenshot', Object.assign({ format: 'png' }, clip ? { clip: Object.assign({ scale: 1 }, clip) } : {}));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
      return file;
    },
    async mouse(type, x, y, opts2) {
      await send('Input.dispatchMouseEvent', Object.assign({ type, x, y, button: 'left', clickCount: 1 }, opts2 || {}));
    },
    async key(key, code, opts2) {
      const base = Object.assign({ key, code: code || key, windowsVirtualKeyCode: opts2 && opts2.vk || 0 }, opts2 || {});
      await send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown' }, base));
      await send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
    },
    consoleErrors() {
      const out = [];
      for (const ev of events) {
        if (ev.method === 'Runtime.exceptionThrown') out.push('EXCEPTION: ' + (ev.params.exceptionDetails.exception && ev.params.exceptionDetails.exception.description || ev.params.exceptionDetails.text));
        if (ev.method === 'Runtime.consoleAPICalled' && (ev.params.type === 'error' || ev.params.type === 'warning')) out.push(ev.params.type.toUpperCase() + ': ' + ev.params.args.map((a) => a.value || a.description || '').join(' '));
        if (ev.method === 'Log.entryAdded' && ev.params.entry.level === 'error') out.push('LOG: ' + ev.params.entry.text);
      }
      return out;
    },
    async close() {
      try { ws.close(); } catch (e) { /* ignore */ }
      try { ch.kill(); } catch (e) { /* ignore */ }
      await sleep(500);
      for (let i = 0; i < 6; i++) { try { fs.rmSync(prof, { recursive: true, force: true }); break; } catch (e) { await sleep(300); } }
    },
  };
  return api;
}
module.exports = { launch, sleep };
