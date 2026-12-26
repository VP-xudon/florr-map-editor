// test/static-test.js — 静态托管模式（纯静态服务器、无本地 API）：浏览器内选 assets 文件夹、载入、编辑、导出
'use strict';
const path = require('path');
const fs = require('fs');
const http = require('http');
const { launch, sleep } = require('./cdp');
const ROOT = path.join(__dirname, '..');
const ASSETS_ABS = path.resolve(process.env.ME_ASSETS || path.join(ROOT, '..', 'florr2', 'assets'));
const PORT = 8098;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

(async () => {
  // ME_URL=https://vp-xudon.github.io/florr-map-editor/ 可直接验收已部署的在线站点；不设则起本地纯静态服务器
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
  const b = await launch({ width: 1600, height: 950, port: 9496 });
  const log = (...a) => console.log(...a);
  try {
    await b.goto(LIVE || ('http://127.0.0.1:' + PORT + '/'));
    await b.waitFor('!!(window.__editor && window.__editor.staticMode === true)', 10000);
    log('1) static mode detected:', await b.eval(`__editor.staticMode`), '| static row visible:', await b.eval(`!document.getElementById('dbRowStatic').classList.contains('hidden')`), '| server row hidden:', await b.eval(`document.getElementById('dbRowServer').classList.contains('hidden')`), '| pick button:', await b.eval(`document.getElementById('btnPickAssetsDir').textContent`));
    await b.screenshot(path.join(__dirname, 'shots', '71-static-start.png'));

    // 用 CDP 给 <input webkitdirectory> 设置目录
    await b.send('DOM.enable');
    const doc = await b.send('DOM.getDocument', { depth: -1 });
    const node = await b.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#assetsDirInput' });
    await b.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [ASSETS_ABS] });
    const ok = await b.waitFor(`!!(window.__editor.db && window.__editor.meta && document.getElementById('busy').classList.contains('hidden'))`, 30000);
    log('2) loaded from local folder picker:', ok, '| db.dir=', await b.eval(`__editor.db.dir`), '| static=', await b.eval(`__editor.db.staticMode`), '| maps=', await b.eval(`__editor.db.maps.length`), '| meta maps/species/presets=', await b.eval(`__editor.meta.maps + '/' + __editor.meta.speciesList.length + '/' + __editor.meta.spawnPresets.length`));
    log('   status:', (await b.eval(`document.getElementById('dbStatus').textContent`)).slice(0, 140));
    log('   map list buttons:', await b.eval(`document.querySelectorAll('#mapList .map-item').length`));
    await sleep(300);
    await b.screenshot(path.join(__dirname, 'shots', '72-static-loaded.png'));

    // 打开 garden
    await b.eval(`(function(){ const el=document.querySelector('#mapList button[data-name="garden"]'); el.scrollIntoView({block:'center'}); })()`);
    const gi = await b.eval(`(function(){ const el=document.querySelector('#mapList button[data-name="garden"]'); const r=el.getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2}; })()`);
    await b.mouse('mousePressed', gi.x, gi.y, { buttons: 1 }); await b.mouse('mouseReleased', gi.x, gi.y, { buttons: 0 });
    const openOk = await b.waitFor(`!!(__editor.doc && __editor.doc.name==='garden') && document.getElementById('busy').classList.contains('hidden') && document.getElementById('startOverlay').classList.contains('hidden')`, 30000);
    log('3) garden opened in static mode:', openOk, '| path=', await b.eval(`__editor.doc.path`), '| layers=', await b.eval(`__editor.doc.stack.length`));
    await sleep(400);
    await b.screenshot(path.join(__dirname, 'shots', '73-static-garden.png'));
    // 碰撞模式 + 画笔编辑一笔（整格）
    await b.eval(`__editor.setMode('collision')`); await sleep(250);
    await b.eval(`__editor.setMode('visual')`);
    const edited = await b.eval(`(async function(){
      const app=__editor, d=app.doc, db=app.db, DOC=ME.DOC;
      app.selectMaterial('castle'); app.setTool('brush'); app.setBrushSize(1);
      let spot=null; for(let ty=5;ty<d.height-5&&!spot;ty++) for(let tx=5;tx<d.width-5;tx++){ if(!d.stack.find(l=>l.name==='castle').grid[ty*d.width+tx]){ spot={tx,ty}; break; } }
      app.beginAction(); DOC.paintMaterial(d, db, d.stack.find(l=>l.name==='castle'), spot.tx, spot.ty, 0); app._rev++; d.dirty=true; app.commitAction();
      const tmj = await app.buildTmj();
      return JSON.stringify({spot, layers: tmj.layers.length, dirty: d.dirty});
    })()`);
    log('4) edit + build tmj in static mode:', edited);
    // 保存（静态模式 → 下载）
    await b.eval(`__editor.saveDoc()`);
    await sleep(400);
    log('5) saveDoc static toast:', await b.eval(`document.getElementById('toast').textContent`));
    // 新建地图（tileset 引用按 assets 相对路径计算）
    const ref = await b.eval(`(async function(){
      const app=__editor; app.doc.dirty=false;
      return app.computeTilesetRef();
    })()`);
    log('6) tileset ref for new map (static):', ref);
    const errs = b.consoleErrors();
    log('console errors:', errs.length ? errs.join('\n') : 'none');
  } catch (e) {
    console.error('TEST FAIL', e);
    try { await b.screenshot(path.join(__dirname, 'shots', 'err-static.png')); } catch (e2) { /* ignore */ }
    console.log('console errors:', b.consoleErrors().join('\n'));
    process.exitCode = 1;
  } finally { await b.close(); if (srv) srv.close(); }
})();
