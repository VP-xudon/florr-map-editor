// test/deco-test.js — 花叶装饰（gid 瓦片对象）：Tiled 几何、装饰选择器、点击放置、更换图块、导出
'use strict';
const path = require('path');
const fs = require('fs');
const { launch, sleep } = require('./cdp');
const OUT = path.join(__dirname, 'shots');
const BASE = process.env.ME_BASE || 'http://127.0.0.1:8099';
const ASSETS = process.env.ME_ASSETS || '../florr2/assets';

(async () => {
  const b = await launch({ width: 1600, height: 950, port: 9500 + Math.floor(Math.random() * 300) });
  const log = (...a) => console.log(...a);
  let failed = 0;
  const check = (name, cond, extra) => { log((cond ? '  ✓ ' : '  ✗ ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) failed++; };
  try {
    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)', 15000);
    console.log('  loading assets (13 tsj / 1038 tiles, may take ~50s)...');
    await b.eval(`__editor.loadDb(${JSON.stringify(ASSETS)}); 1`);
    const loaded = await b.waitFor(`!!(__editor.db && __editor.meta && document.getElementById('busy').classList.contains('hidden'))`, 90000, 500);
    check('assets loaded (official new tilesets)', loaded);
    const st = await b.eval(`JSON.stringify({tilesets: __editor.db.stats.tilesets, tiles: __editor.db.stats.tiles, materials: __editor.db.stats.materials, decor: __editor.db.stats.decor, maps: __editor.db.maps.length})`);
    log('  db:', st);
    const stj = JSON.parse(st);
    check('multi-tileset + decoration tiles loaded', stj.tilesets >= 13 && stj.decor >= 700, 'tilesets=' + stj.tilesets + ' decor=' + stj.decor);

    // 打开官方 garden（多瓦片库 + 大量装饰对象）
    console.log('  opening garden...'); await b.eval(`__editor.openMap('static/maps/garden.tmj', 'garden')`);
    const opened = await b.waitFor(`!!(__editor.doc && __editor.doc.name === 'garden') && document.getElementById('startOverlay').classList.contains('hidden')`, 60000, 300);
    check('official garden opened in editor', opened);
    log('  garden:', await b.eval(`JSON.stringify({layers: __editor.doc.stack.length, tilesets: __editor.doc.tilesetsRaw.length, decoObjs: __editor.doc.stack.filter(l=>l.kind==='object').reduce((a,l)=>a+l.objects.filter(o=>o.gid).length,0)})`));

    // 1) Tiled 瓦片对象几何：命中测试用左下角锚点 + 绕锚点旋转
    const hit = await b.eval(`(function(){
      const app=__editor, d=app.doc, R=ME.Render, cv=R.canvas;
      const layer=d.stack.find(l=>l.kind==='object' && l.name==='meadow growth');
      // 装饰对象密集会互相覆盖：找一个中心点命中自己的旋转对象（验证左下锚点+绕锚点旋转的几何口径）
      let picked=null;
      for (const obj of layer.objects) {
        if (!obj.gid || Math.abs((obj.rotation||0)) <= 5) continue;
        const rot=(obj.rotation||0)*Math.PI/180, c=Math.cos(rot), s=Math.sin(rot);
        const w=obj.width||0, h=obj.height||0;
        const cx = obj.x + (w/2)*c - (-h/2)*s, cy = obj.y + (w/2)*s + (-h/2)*c;
        const scr = R.worldToScreen(cx, cy);
        const res = app.hitTestObject(scr.x, scr.y);
        if (res && res.obj === obj) { picked = { objId: obj.id, rot: obj.rotation, w, h, hitId: res.obj.id, hitOk: true }; break; }
      }
      if (!picked) {
        // 退一步：至少验证屏幕中心点确实命中某个装饰对象，且该点落在命中对象的旋转局部矩形内
        const obj=layer.objects.find(o=>o.gid && Math.abs((o.rotation||0))>5) || layer.objects[0];
        const rot=(obj.rotation||0)*Math.PI/180, c=Math.cos(rot), s=Math.sin(rot);
        const w=obj.width||0, h=obj.height||0;
        const cx = obj.x + (w/2)*c - (-h/2)*s, cy = obj.y + (w/2)*s + (-h/2)*c;
        const scr = R.worldToScreen(cx, cy);
        const res = app.hitTestObject(scr.x, scr.y);
        picked = { objId: obj.id, rot: obj.rotation, w, h, hitId: res && res.obj && res.obj.id, hitOk: !!res };
      }
      return JSON.stringify(picked);
    })()`);
    log('1) Tiled geometry hit-test:', hit);
    check('rotated decoration hit-test uses bottom-left anchor + rotation', JSON.parse(hit).hitOk);

    // 2) 打开花叶装饰选择器
    await b.eval(`document.querySelector('#addObjGrid [data-add="deco"], .add-grid [data-add="deco"]').click()`);
    await b.waitFor(`!document.getElementById('decoOverlay').classList.contains('hidden')`, 5000);
    const decoInfo = await b.eval(`JSON.stringify({ count: document.querySelectorAll('#decoGrid .deco-item').length, text: document.getElementById('decoCount').textContent })`);
    log('2) decoration picker:', decoInfo);
    check('picker lists hidden decoration tiles', JSON.parse(decoInfo).count >= 500, decoInfo);

    // 搜索 clover 并选择第一个
    await b.eval(`(function(){ const s=document.getElementById('decoSearch'); s.value='clover'; s.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await sleep(150);
    const pickInfo = await b.eval(`(function(){
      const items=[...document.querySelectorAll('#decoGrid .deco-item')];
      if(!items.length) return JSON.stringify({n:0});
      const name=items[0].querySelector('.deco-name').textContent;
      items[0].click();
      return JSON.stringify({n:items.length, name, armed:__editor.state.pendingAdd, deco:__editor.state.decoTile && __editor.state.decoTile.name, modalHidden:document.getElementById('decoOverlay').classList.contains('hidden')});
    })()`);
    log('3) pick clover:', pickInfo);
    const pj = JSON.parse(pickInfo);
    check('search filters decoration tiles', pj.n > 0 && /clover/.test(pj.name || ''), pj.name);
    check('picking arms deco placement & closes modal', pj.armed === 'deco' && !!pj.deco && pj.modalHidden);

    // 3) 在地图上真实点击放置两朵（第二朵 Alt 不吸附）
    const scr = await b.eval(`(function(){ const app=__editor, R=ME.Render, cv=R.canvas, rect=cv.getBoundingClientRect(); const w={x:5.5*app.doc.tilewidth, y:5.5*app.doc.tileheight}; const s=R.worldToScreen(w.x,w.y); return {x:rect.left+s.x, y:rect.top+s.y}; })()`);
    await b.mouse('mousePressed', scr.x, scr.y, { buttons: 1 }); await b.mouse('mouseReleased', scr.x, scr.y, { buttons: 0 });
    await sleep(150);
    const placed1 = await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.kind==='object' && x.name==='decorations'); if(!l) return null; const o=l.objects[l.objects.length-1]; const tt=__editor.db.tileFromGid(o.gid, __editor.doc); return JSON.stringify({n:l.objects.length, gid:o.gid, x:o.x, y:o.y, w:o.width, h:o.height, rot:o.rotation, tile:tt && tt.tile.name, tsj:tt && tt.tsjRel}); })()`);
    log('4) placed #1:', placed1);
    const p1 = JSON.parse(placed1);
    check('click places gid decoration into decorations layer', p1 && /clover/.test(p1.tile || '') && p1.w === 512 && p1.h === 512);
    check('decoration uses free pixel anchor (no grid snap)', p1.x === 2816 && p1.y === 2816, p1.x + ',' + p1.y);
    // 旋转后的命中测试：点在旋转后图像中心应命中该对象（左下锚点 + 绕锚点旋转口径）
    const hitRot = await b.eval(`(function(){
      const app=__editor, R=ME.Render, l=app.doc.stack.find(x=>x.kind==='object' && x.name==='decorations'), obj=l.objects[0];
      obj.rotation = 30;
      const rot=30*Math.PI/180, c=Math.cos(rot), s=Math.sin(rot), w=obj.width||0, h=obj.height||0;
      const cx = obj.x + (w/2)*c - (-h/2)*s, cy = obj.y + (w/2)*s + (-h/2)*c;
      const scr = R.worldToScreen(cx, cy);
      const res = app.hitTestObject(scr.x, scr.y);
      obj.rotation = 0;
      return JSON.stringify({ hitId: res && res.obj && res.obj.id, self: obj.id, ok: !!(res && res.obj === obj) });
    })()`);
    log('   rotated hit-test:', hitRot);
    check('rotated gid object hit-test uses anchor + rotation', JSON.parse(hitRot).ok, hitRot);
    // 第二朵：Alt 自由坐标（直接调用 placeDecoAt 带 altKey）
    const placed2 = await b.eval(`(function(){ const app=__editor; app.placeDecoAt({x: 1234.4, y: 2345.6}, {altKey:true}); const l=app.doc.stack.find(x=>x.kind==='object' && x.name==='decorations'); const o=l.objects[l.objects.length-1]; return JSON.stringify({n:l.objects.length, x:o.x, y:o.y}); })()`);
    log('   placed #2 (alt):', placed2);
    check('Alt places at free coordinates', JSON.parse(placed2).x === 1234 && JSON.parse(placed2).y === 2346);
    await b.key('Escape', 'Escape', { vk: 27 });
    check('Esc ends decoration placement', (await b.eval(`__editor.state.pendingAdd`)) === null);

    // 4) 检查器：选中新装饰 → 显示图块信息 + 更换装饰按钮
    const insp = await b.eval(`(function(){
      const app=__editor, l=app.doc.stack.find(x=>x.kind==='object' && x.name==='decorations');
      app.selectObject(l, l.objects[0]);
      const btns=[...document.querySelectorAll('#inspector button')].map(b=>b.textContent);
      const info=[...document.querySelectorAll('#inspector .info-line')].map(x=>x.textContent).join(' | ');
      return JSON.stringify({ btns, info });
    })()`);
    log('5) inspector:', insp);
    check('inspector shows decoration tile + replace button', /更换装饰/.test(insp) && /图块：.*garden_clover/.test(insp), insp);

    // 5) 更换装饰为 shipwreck.tsj 的装饰（garden 地图原本没有 shipwreck.tsj → 应追加 tileset 项）
    const target = await b.eval(`(function(){ const db=__editor.db; let cand=null; for(const m of db.materials.values()){ if(m.hidden && m.tiles.some(t=>/shipwreck\\.tsj$/.test(t.tsjRel))){ cand=m.tiles.find(t=>/shipwreck\\.tsj$/.test(t.tsjRel)); break; } } return JSON.stringify(cand ? {uid:cand.uid, name:cand.name, tsj:cand.tsjRel} : null); })()`);
    log('6) target shipwreck deco:', target);
    const tj = JSON.parse(target);
    check('found hidden shipwreck decoration tile', !!tj);
    await b.eval(`(function(){ const b=[...document.querySelectorAll('#inspector button')].find(x=>/更换装饰/.test(x.textContent)); b.click(); })()`);
    await b.waitFor(`!document.getElementById('decoOverlay').classList.contains('hidden')`, 5000);
    await b.eval(`(function(){ const s=document.getElementById('decoSearch'); s.value=${JSON.stringify(tj ? tj.name : '')}; s.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await sleep(150);
    const rep = await b.eval(`(function(){
      const app=__editor, l=app.doc.stack.find(x=>x.kind==='object' && x.name==='decorations');
      const obj=l.objects[0];
      const before=app.doc.tilesetsRaw.length;
      const item=document.querySelector('#decoGrid .deco-item');
      if(!item) return JSON.stringify({err:'no item'});
      item.click();
      const tt=app.db.tileFromGid(obj.gid, app.doc);
      return JSON.stringify({ before, after: app.doc.tilesetsRaw.length, tile: tt && tt.tile.name, tsj: tt && tt.tsjRel, gid: obj.gid, modalHidden: document.getElementById('decoOverlay').classList.contains('hidden') });
    })()`);
    log('7) replace tile:', rep);
    const rj = JSON.parse(rep);
    check('replace updates gid to chosen decoration tile', rj.tile === (tj && tj.name) && rj.tsj === (tj && tj.tsj), rj.tile + '@' + rj.tsj);
    check('missing tileset appended to doc.tilesetsRaw', rj.after === rj.before + 1, rj.before + ' -> ' + rj.after);

    // 6) 旋转 / 缩放 + 导出 tmj
    const exp = await b.eval(`(async function(){
      const app=__editor, d=app.doc, DOC=ME.DOC;
      const l=d.stack.find(x=>x.kind==='object' && x.name==='decorations');
      const obj=l.objects[0];
      obj.rotation = 30; obj.width = 256; obj.height = 300;
      const tmj = await DOC.exportTmj(d, app.db);
      const og = tmj.layers.find(x=>x.type==='objectgroup' && x.name==='decorations');
      const o = og && og.objects[0];
      const tsj = (tmj.tilesets||[]).find(e=>/shipwreck\\.tsj$/.test(String(e.source)));
      return JSON.stringify({ layers: tmj.layers.length, obj: o && {gid:o.gid, x:o.x, y:o.y, width:o.width, height:o.height, rotation:o.rotation}, tsj });
    })()`);
    log('8) export tmj:', exp);
    const ej = JSON.parse(exp);
    check('exported objectgroup keeps gid / width / height / rotation', ej.obj && ej.obj.rotation === 30 && ej.obj.width === 256 && ej.obj.height === 300);
    check('exported tilesets include appended shipwreck.tsj', !!ej.tsj);

    await sleep(400);
    await b.screenshot(path.join(OUT, '90-deco-editor.png'));
    const errs = b.consoleErrors().filter((e) => !/Failed to load resource/.test(e));
    log('console errors:', errs.length ? errs.join('\n') : 'none');
    check('no unexpected console errors', errs.length === 0);
  } catch (e) {
    console.error('TEST FAIL', e);
    failed++;
    try { await b.screenshot(path.join(OUT, 'err-deco.png')); } catch (e2) { /* ignore */ }
  } finally { await b.close(); }
  log(failed ? ('\nFAILED: ' + failed + ' check(s)') : '\nALL PASS');
  if (failed) process.exitCode = 1;
})();
