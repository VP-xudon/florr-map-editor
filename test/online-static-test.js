// test/online-static-test.js — 静态托管模式下的在线素材库（official.json 提供版本号 + 浏览器直连 static.florr.io）
'use strict';
const path = require('path');
const fs = require('fs');
const http = require('http');
const { launch, sleep } = require('./cdp');
const ROOT = path.join(__dirname, '..');
const PORT = 8098;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

(async () => {
  const LIVE = process.env.ME_URL || '';
  let srv = null;
  if (!LIVE) {
    srv = http.createServer((req, res) => {
      let u = decodeURIComponent(req.url.split('?')[0]);
      if (u === '/') u = '/index.html';
      const f = path.join(ROOT, u);
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('404'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => srv.listen(PORT, '127.0.0.1', r));
  }
  const b = await launch({ width: 1600, height: 950, port: 9498 });
  const log = (...a) => console.log(...a);
  let failed = 0;
  const check = (name, cond, extra) => { log((cond ? '  ✓ ' : '  ✗ ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) failed++; };
  try {
    await b.goto(LIVE || ('http://127.0.0.1:' + PORT + '/'));
    const okStatic = await b.waitFor('!!(window.__editor && window.__editor.staticMode === true)', 15000);
    check('static mode detected', okStatic);
    check('online option visible in static mode', await b.eval(`!!document.getElementById('btnLoadOnline') && !document.getElementById('dbRowOnline').classList.contains('hidden')`));
    log('  official.json same-origin:', await b.eval(`(async()=>{ const r=await fetch('./official.json?t='+Date.now(),{cache:'no-store'}); const j=await r.json(); return JSON.stringify({status:r.status, hash:j.hash&&j.hash.slice(0,8), maps:(j.maps||[]).length, tsjs:(j.tsjs||[]).length}); })()`));
    log('  direct static.florr.io fetch from page:', await b.eval(`(async()=>{ try{ const r=await fetch('https://static.florr.io/'+ (await (await fetch('./official.json')).json()).hash +'/static/tiles/garden.tsj'); return r.status+' '+(await r.text()).length+'B'; }catch(e){ return 'ERR '+e.message; } })()`));
    await b.eval(`document.getElementById('btnLoadOnline').click()`);
    const ok = await b.waitFor(`!!(window.__editor.db && window.__editor.db.online === true && document.getElementById('dbStatus').textContent.indexOf('在线素材库就绪') >= 0)`, 120000, 400);
    check('online library loaded in static mode', ok);
    log('  status:', (await b.eval(`document.getElementById('dbStatus').textContent`)).slice(0, 200));
    if (ok) {
      log('  db:', await b.eval(`JSON.stringify({tilesets:__editor.db.stats.tilesets, tiles:__editor.db.stats.tiles, materials:__editor.db.stats.materials, maps:__editor.db.maps.length, missing:__editor.db.stats.missingImages, readOnly:__editor.db.readOnly})`));
      const gi = await b.eval(`(function(){ const el=document.querySelector('#mapList button[data-name="garden"]'); el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2}; })()`);
      await b.mouse('mousePressed', gi.x, gi.y, { buttons: 1 }); await b.mouse('mouseReleased', gi.x, gi.y, { buttons: 0 });
      const openOk = await b.waitFor(`!!(__editor.doc && __editor.doc.name==='garden') && document.getElementById('startOverlay').classList.contains('hidden')`, 60000, 300);
      check('official garden opened in static online mode', openOk);
      const rt = await b.eval(`(async function(){ const app=__editor, DOC=ME.DOC; const tmj=await app.buildTmj(); const orig=JSON.parse(await app.db.readText('static/maps/garden.tmj')); let diffs=0; for(let i=0;i<orig.layers.length;i++){ if(orig.layers[i].type!=='tilelayer') continue; const a=await DOC.decodeLayer(orig.layers[i]), c=await DOC.decodeLayer(tmj.layers[i]); for(let k=0;k<a.length;k++) if(a[k]!==c[k]) diffs++; } return diffs; })()`);
      check('static online garden round-trip gids identical', rt === 0, 'diffs=' + rt);
      const sv = await b.eval(`(async function(){ await __editor.saveDoc(); await new Promise(r=>setTimeout(r,200)); return JSON.stringify({toast:document.getElementById('toast').textContent, saveBtn:document.getElementById('btnSave').textContent, badge:!document.getElementById('onlineBadge').classList.contains('hidden')}); })()`);
      log('  save:', sv);
      const sj = JSON.parse(sv);
      check('save = download only (read-only toast)', /在线素材库为只读/.test(sj.toast));
      check('badge visible & save button = 下载 tmj', sj.badge && sj.saveBtn === '下载 tmj');
      await sleep(300);
      await b.screenshot(path.join(__dirname, 'shots', '83-online-static-garden.png'));
    }
    const errs = b.consoleErrors().filter((e) => !/Failed to load resource|net::ERR|ERR_/.test(e));
    log('console errors (excluding network noise):', errs.length ? errs.join('\n') : 'none');
    check('no unexpected console errors', errs.length === 0);
  } catch (e) {
    console.error('TEST FAIL', e);
    failed++;
    try { await b.screenshot(path.join(__dirname, 'shots', 'err-online-static.png')); } catch (e2) { /* ignore */ }
  } finally { await b.close(); if (srv) srv.close(); }
  log(failed ? ('\nFAILED: ' + failed + ' check(s)') : '\nALL PASS');
  if (failed) process.exitCode = 1;
})();
