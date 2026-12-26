// dev/_maptool/test3.js — 全部官方地图往返一致性 + 缩放/检查器编辑/撤销/低倍率绘制/密道层
'use strict';
const path = require('path');
const { launch, sleep } = require('./cdp');
const OUT = path.join(__dirname, 'shots');
const BASE = process.env.ME_BASE || 'http://127.0.0.1:8099';
const ASSETS = process.env.ME_ASSETS || '../florr2/assets';

(async () => {
  const b = await launch({ width: 1600, height: 950, port: 9482 });
  const log = (...a) => console.log(...a);
  try {
    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)');
    await b.eval(`__editor.loadDb(${JSON.stringify(ASSETS)})`);
    await b.waitFor('!!window.__editor.db && window.__editor.meta', 30000);

    // 1) 所有地图往返一致性
    const rt = await b.eval(`(async () => {
      const app = __editor, DOC = ME.DOC;
      const maps = app.db.maps;
      const dec = async (l) => {
        const bytes = DOC.b64ToBytes(l.data);
        let raw = bytes;
        if (l.compression === 'gzip') raw = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
        else if (l.compression === 'zlib') raw = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
        const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        const out = new Uint32Array(l.width*l.height);
        for (let i=0;i<out.length;i++) out[i] = v.getUint32(i*4, true);
        return out;
      };
      const results = [];
      for (const m of maps) {
        const orig = JSON.parse(await (await fetch('/api/editor/file?dir=assets&path=' + encodeURIComponent(m.rel))).text());
        const doc = await DOC.importTmj(orig, { name: m.name, path: m.rel }, app.db);
        const out = await DOC.exportTmj(doc, app.db);
        let diffs = [], objDiffs = [];
        for (let i = 0; i < orig.layers.length; i++) {
          const a = orig.layers[i], c = out.layers[i];
          if (!c) { diffs.push(a.name + ' missing'); continue; }
          if (a.type === 'tilelayer') {
            const da = await dec(a), dc = await dec(c);
            let n = 0, first = -1;
            for (let k = 0; k < da.length; k++) if (da[k] !== dc[k]) { n++; if (first < 0) first = k; }
            if (n) diffs.push(a.name + ':' + n + '@' + first);
          } else if (a.type === 'objectgroup') {
            if (JSON.stringify(a.objects) !== JSON.stringify(c.objects)) objDiffs.push(a.name);
          } else if (JSON.stringify(a) !== JSON.stringify(c)) objDiffs.push(a.name + '(other)');
        }
        // 再导入一次导出结果，确认模型稳定（二次导出仍一致）
        const doc2 = await DOC.importTmj(out, { name: m.name + '_rt', path: null }, app.db);
        const out2 = await DOC.exportTmj(doc2, app.db);
        let stable = true;
        for (let i = 0; i < out.layers.length; i++) {
          const a = out.layers[i], c = out2.layers[i];
          if (a.type === 'tilelayer') { const da = await dec(a), dc = await dec(c); for (let k=0;k<da.length;k++) if (da[k]!==dc[k]) { stable = false; break; } }
          else if (JSON.stringify(a) !== JSON.stringify(c)) stable = false;
        }
        results.push({ name: m.name, layers: orig.layers.length + '/' + out.layers.length, diffs, objDiffs, stable });
      }
      return results;
    })()`);
    let bad = 0;
    for (const r of rt) { if (r.diffs.length || r.objDiffs.length || !r.stable || r.layers.split('/')[0] !== r.layers.split('/')[1]) { bad++; log('  ROUNDTRIP ISSUE', JSON.stringify(r)); } }
    log('roundtrip maps:', rt.length, 'issues:', bad);

    // 2) 打开 garden 并放大到 0.22（一格 112px），看细节
    await b.eval(`__editor.openMap('static/maps/garden.tmj','garden')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='garden') && document.getElementById('busy').classList.contains('hidden')`, 30000);
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; const l=d.stack.find(x=>x.name==='castle'); let best=null; for(let ty=1;ty<d.height-1;ty++){ for(let tx=1;tx<d.width-1;tx++){ let ok=true; for(let dy=-1;dy<=1&&ok;dy++) for(let dx=-1;dx<=1;dx++) if(!l.grid[(ty+dy)*d.width+tx+dx]) { ok=false; break; } if(ok){ best={tx,ty}; break; } } if(best) break; } R.view.zoom=0.28; R.centerOn((best.tx+0.5)*d.tilewidth, (best.ty+0.5)*d.tileheight); __editor.requestRender(); window.__castleCenter=best; })()`);
    await b.eval(`__editor.setTool('brush');`);
    await sleep(400);
    await b.screenshot(path.join(OUT, '11-garden-zoom-visual.png'));
    await b.eval(`__editor.setMode('collision')`);
    await sleep(400);
    await b.screenshot(path.join(OUT, '12-garden-zoom-collision.png'));
    await b.eval(`__editor.setMode('visual')`);

    // 3) 检查器编辑 + 撤销：选中一个生成区
    const selInfo = await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.name==='mobs'); const o=l.objects[0]; __editor.setTool('select'); __editor.selectObject(l,o); return JSON.stringify({id:o.id, diff:o.properties.find(p=>p.name==='difficulty').value, density:o.properties.find(p=>p.name==='density').value}); })()`);
    log('selected spawn zone:', selInfo);
    await sleep(150);
    await b.screenshot(path.join(OUT, '13-object-inspector.png'));
    // 用 JS 模拟聚焦 + 修改 difficulty 输入框
    const edited = await b.eval(`(async function(){
      const app = __editor;
      const inputs = Array.from(document.querySelectorAll('#inspector input'));
      // 找到 difficulty 字段（label 文本包含 difficulty）
      const fields = Array.from(document.querySelectorAll('#inspector .field'));
      const f = fields.find(el => (el.querySelector('label')||{}).textContent && el.querySelector('label').textContent.indexOf('difficulty') === 0);
      const inp = f.querySelector('input');
      inp.focus();
      inp.value = '33.5';
      inp.dispatchEvent(new Event('input', {bubbles:true}));
      inp.blur();
      await new Promise(r=>setTimeout(r,50));
      const o = app.getSelObj().obj;
      return JSON.stringify({ after: o.properties.find(p=>p.name==='difficulty').value, undo: app.undoStack.length, dirty: app.doc.dirty });
    })()`);
    log('inspector edit:', edited);
    const undone = await b.eval(`(function(){ __editor.undo(); const o=__editor.getSelObj()? __editor.getSelObj().obj : __editor.doc.stack.find(x=>x.name==='mobs').objects[0]; return JSON.stringify({diff:o.properties.find(p=>p.name==='difficulty').value, undo:__editor.undoStack.length, redo:__editor.redoStack.length}); })()`);
    log('after undo:', undone);

    // 4) 低倍率（fit）下画一笔：验证合成画布局部重绘
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; R.fit(d); __editor.requestRender(); __editor.deselectObject(); })()`);
    await sleep(400);
    await b.eval(`__editor.selectMaterial('castle'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    const before = await b.eval(`(function(){ const l=__editor.getActiveTileLayer(); return l.name+' grid='+Array.from(l.grid).reduce((a,b)=>a+b,0); })()`);
    const pt = await b.eval(`(function(){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(), d=__editor.doc, l=__editor.getActiveTileLayer(); let q=-1, best=1e18; const cx0=d.width/2, cy0=d.height/2; for(let i=0;i<l.grid.length;i++){ if(!l.grid[i]) { const tx=i%d.width, ty=(i/d.width)|0; const dd=(tx-cx0)*(tx-cx0)+(ty-cy0)*(ty-cy0); if(dd<best){best=dd;q=i;} } } const tx=q%d.width, ty=(q/d.width)|0; const s=R.worldToScreen((tx+0.5)*d.tilewidth, (ty+0.5)*d.tileheight); window.__paintT=[tx,ty]; return {x:r.left+s.x, y:r.top+s.y}; })()`);
    await b.mouse('mousePressed', pt.x, pt.y, { buttons: 1 });
    await b.mouse('mouseReleased', pt.x, pt.y, { buttons: 0 });
    await sleep(300);
    const after = await b.eval(`(function(){ const l=__editor.getActiveTileLayer(); return l.name+' grid='+Array.from(l.grid).reduce((a,b)=>a+b,0)+' t='+window.__paintT+' now='+l.grid[window.__paintT[1]*__editor.doc.width+window.__paintT[0]]; })()`);
    log('fit-zoom paint:', before, '→', after);
    await b.screenshot(path.join(OUT, '14-garden-painted-fit.png'));

    // 5) 撤销 + 滚轮缩放
    await b.eval(`__editor.undo()`);
    const z0 = await b.eval(`ME.Render.view.zoom`);
    await b.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 700, y: 450, deltaX: 0, deltaY: -300 });
    await sleep(150);
    const z1 = await b.eval(`ME.Render.view.zoom`);
    log('wheel zoom:', z0.toFixed(4), '→', z1.toFixed(4));

    // 6) 添加密道层
    const sc = await b.eval(`(function(){ __editor.addShortcutLayer(); const l=__editor.getSelectedLayer(); return JSON.stringify({name:l.name, mat:l.mat, props:l.properties, stack:__editor.doc.stack.map(x=>x.name).join(',')}); })()`);
    log('shortcut layer:', sc);
    await sleep(200);
    await b.screenshot(path.join(OUT, '15-garden-shortcut-layer.png'));

    const errs = b.consoleErrors();
    log('console errors:', errs.length ? errs.join('\n') : 'none');
  } catch (e) {
    console.error('TEST FAIL', e);
    try { await b.screenshot(path.join(OUT, 'err3.png')); } catch (e2) { /* ignore */ }
    console.log('console errors:', b.consoleErrors().join('\n'));
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
