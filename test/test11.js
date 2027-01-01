// dev/_maptool/test11.js — 通用 assets 文件夹 / 参数与预设自动提取 / 多边形生成区（逐点画 + 边上点击加节点）/ 智能生成区
'use strict';
const path = require('path');
const fs = require('fs');
const { launch, sleep } = require('./cdp');
const OUT = path.join(__dirname, 'shots');
const BASE = process.env.ME_BASE || 'http://127.0.0.1:8099';
const ASSETS = process.env.ME_ASSETS || '../florr2/assets';

(async () => {
  const b = await launch({ width: 1600, height: 950, port: 9495 });
  const log = (...a) => console.log(...a);
  try {
    // 0) 服务端接口：assets 扫描 / 非法目录 / 文件夹浏览
    const info = await (await fetch(BASE + '/api/editor/info')).json();
    log('0a) info (no default project path):', JSON.stringify(info));
    const bad = await (await fetch(BASE + '/api/editor/assets?dir=map-editor')).json();
    log('0b) invalid assets dir:', JSON.stringify(bad).slice(0, 120));
    const scan = await (await fetch(BASE + '/api/editor/assets?dir=' + encodeURIComponent(ASSETS))).json();
    log('0c) assets scan: ok=', scan.ok, 'tsjRel=', scan.tsjRel, 'maps=', scan.maps.length, 'mapsDirDefault=', scan.mapsDirDefault, 'registryMobs=', scan.registryMobs.length);
    const fsList = await (await fetch(BASE + '/api/editor/fs?dir=')).json();
    log('0d) fs browse root: isAssets=', fsList.isAssets, 'dirs=', fsList.dirs.slice(0, 5).map((d) => d.name + (d.isAssets ? '[assets]' : '')).join(', '));

    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)');
    log('1a) start page dbPath default (expect empty):', JSON.stringify(await b.eval(`document.getElementById('dbPath').value`)));
    // 浏览弹窗：把输入框填成 assets 路径 → 浏览弹窗直接落在 assets 文件夹，可直接选择
    await b.eval(`document.getElementById('dbPath').value = ${JSON.stringify(ASSETS)}; document.getElementById('btnBrowseAssets').click()`);
    await b.waitFor(`!document.getElementById('browseOverlay').classList.contains('hidden') && document.getElementById('browsePath').textContent.indexOf('assets 文件夹') >= 0`, 10000);
    log('1b) browse modal opened at assets; pick disabled:', await b.eval(`document.getElementById('browsePick').disabled`));
    log('1c) browse assets: path=', await b.eval(`document.getElementById('browsePath').textContent`));
    await b.eval(`document.getElementById('browsePick').click()`);
    const ok = await b.waitFor(`!!(window.__editor.db && window.__editor.meta && document.getElementById('busy').classList.contains('hidden'))`, 120000);
    log('1d) assets loaded:', ok, '| db.dir=', await b.eval(`__editor.db.dir`), '| status=', await b.eval(`document.getElementById('dbStatus').textContent`).then((s) => s.slice(0, 180)));
    log('1e) meta extracted:', await b.eval(`JSON.stringify({maps: __editor.meta.maps, species: __editor.meta.speciesList.length, presets: __editor.meta.spawnPresets.length, topPreset: __editor.meta.spawnPresets[0] && __editor.meta.spawnPresets[0].label, topSpecies: __editor.meta.speciesList.slice(0, 6).map(s=>s.slug), propNames: __editor.meta.objPropNames('spawn_mobs').join(','), warpMaps: [...__editor.meta.warpMaps.keys()].slice(0,6)})`));
    await sleep(300);
    await b.screenshot(path.join(OUT, '61-start-assets.png'));

    // 2) 打开 garden（真实点击地图列表），看检查器的预设 / 物种 chips / datalist
    const gi = await b.eval(`(function(){ const el=document.querySelector('#mapList button[data-name="garden"]'); if(!el) return null; el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2}; })()`);
    await b.mouse('mousePressed', gi.x, gi.y, { buttons: 1 }); await b.mouse('mouseReleased', gi.x, gi.y, { buttons: 0 });
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='garden') && document.getElementById('busy').classList.contains('hidden') && document.getElementById('startOverlay').classList.contains('hidden')`, 120000);
    log('2a) garden opened; path=', await b.eval(`__editor.doc.path`));
    // 选中一个生成区 → 检查器出现 预设 select / 物种 chips / datalist
    await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.name==='mobs'); __editor.setTool('select'); __editor.selectObject(l, l.objects[0]); })()`);
    await sleep(200);
    log('2b) spawn inspector: preset select options=', await b.eval(`(function(){ const s=document.querySelector('#inspector select'); return s ? s.options.length : -1; })()`),
      '| species chips=', await b.eval(`document.querySelectorAll('#inspector .sp-chip').length`),
      '| datalists=', await b.eval(`document.querySelectorAll('#inspector datalist').length`));
    await b.screenshot(path.join(OUT, '62-garden-spawn-inspector.png'));
    // 点一个物种 chip → mobs 追加
    const beforeMobs = await b.eval(`(function(){ const s=__editor.getSelObj(); return s.obj.properties.find(p=>p.name==='mobs').value; })()`);
    await b.eval(`document.querySelector('#inspector .sp-chip').click()`);
    const afterMobs = await b.eval(`(function(){ const s=__editor.getSelObj(); return s.obj.properties.find(p=>p.name==='mobs').value; })()`);
    log('2c) species chip click: appended=', JSON.stringify(afterMobs.slice(beforeMobs.length)), '| grew=', afterMobs.length > beforeMobs.length);
    await b.eval(`__editor.undo(); __editor.deselectObject();`);

    // 3) 多边形生成区：逐点点击画（4 点）→ 点回第一个节点闭合
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; R.view.zoom=0.16; R.centerOn(60*d.tilewidth, 60*d.tileheight); __editor.requestRender(); })()`);
    await sleep(300);
    await b.eval(`window.__tp = function(tx,ty){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(), d=__editor.doc; const s=R.worldToScreen((tx+0.5)*d.tilewidth,(ty+0.5)*d.tileheight); return {x:r.left+s.x, y:r.top+s.y}; };`);
    async function clickAt(p, opts) { await b.mouse('mouseMoved', p.x, p.y, {}); await b.mouse('mousePressed', p.x, p.y, Object.assign({ buttons: 1 }, opts || {})); await b.mouse('mouseReleased', p.x, p.y, { buttons: 0 }); await sleep(60); }
    await b.eval(`document.querySelector('button[data-add="spawn"]').click()`);
    log('3a) tool after click 生成区:', await b.eval(`__editor.state.tool`), '| pending=', await b.eval(`__editor.state.pendingAdd`));
    const nBefore = await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.name==='mobs'); return l.objects.length; })()`);
    const P = [];
    for (const [tx, ty] of [[56, 57], [62, 57], [62, 61], [56, 61]]) P.push(await b.eval(`window.__tp(${tx},${ty})`));
    for (let i = 0; i < 4; i++) await clickAt(P[i]);
    log('3b) after 4 clicks: polyPts=', await b.eval(`__editor.state.polyPts ? __editor.state.polyPts.length : -1`), '| tool=', await b.eval(`__editor.state.tool`));
    await sleep(150);
    await b.screenshot(path.join(OUT, '63-poly-drawing.png'));
    // 点回第一个节点附近（+3px 偏移）闭合
    await clickAt({ x: P[0].x + 3, y: P[0].y + 2 });
    await sleep(120);
    const created = await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.name==='mobs'); const o=l.objects[l.objects.length-1]; return JSON.stringify({count:l.objects.length, type:o.type, x:o.x, y:o.y, pts:o.polygon.length, first:o.polygon[0], third:o.polygon[2], props:o.properties.map(p=>p.name+'='+p.value)}); })()`);
    log('3c) polygon closed:', created, '| objects before/after:', nBefore, '→', await b.eval(`__editor.doc.stack.find(x=>x.name==='mobs').objects.length`), '| tool=', await b.eval(`__editor.state.tool`));
    // 3d) 边上点击新建节点：在底边 (56,61)-(62,61) 中间点一下 → 节点数 4 → 5
    const edgeMid = await b.eval(`(function(){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(), d=__editor.doc; const o=__editor.getSelObj().obj; const a=o.polygon[2], b=o.polygon[3]; const wx=o.x+(a.x+b.x)/2, wy=o.y+(a.y+b.y)/2; const s=R.worldToScreen(wx,wy); return {x:r.left+s.x, y:r.top+s.y}; })()`);
    await b.mouse('mouseMoved', edgeMid.x, edgeMid.y, {});
    await b.mouse('mousePressed', edgeMid.x, edgeMid.y, { buttons: 1 });
    await b.mouse('mouseReleased', edgeMid.x, edgeMid.y, { buttons: 0 });
    await sleep(120);
    log('3d) click on edge inserts vertex: pts=', await b.eval(`__editor.getSelObj() ? __editor.getSelObj().obj.polygon.length : -1`), '(expect 5)');
    await b.eval(`__editor.undo()`);
    log('3e) undo back to 4 pts:', await b.eval(`__editor.getSelObj() ? __editor.getSelObj().obj.polygon.length : -1`));

    // 4) 智能生成区：新建 14×10 地图（草地+泥土实心墙）→ 抠出草地 + 画水/墙 → 框选自动生成多边形
    await b.eval(`(function(){ __editor.doc.dirty=false; document.getElementById('btnOpen').click(); document.getElementById('newName').value='smart_test'; document.getElementById('newW').value='14'; document.getElementById('newH').value='10'; document.getElementById('btnCreate').click(); })()`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='smart_test') && document.getElementById('busy').classList.contains('hidden') && document.getElementById('startOverlay').classList.contains('hidden')`, 20000);
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; R.view.zoom=0.12; R.view.x=(d.width*d.tilewidth - R.cssSize().w/0.12)/2; R.view.y=(d.height*d.tileheight - R.cssSize().h/0.12)/2; __editor.requestRender(); })()`);
    await sleep(250);
    // 整图草地 → 画一块 5×5 水塘 (5..9,3..7) → 再在 (2,2) 画一格泥土墙
    await b.eval(`(function(){ const app=__editor, d=app.doc, DOC=ME.DOC, db=app.db;
      app.beginAction();
      const grass=d.stack.find(l=>l.name==='grass'), dirt=d.stack.find(l=>l.name==='dirt');
      DOC.bucketFill(d, db, grass, 1, 1, {pickVariant:()=>0});
      const waterLayer = (function(){ app.selectMaterial('water'); return app.getActiveTileLayer(); })();
      for(let ty=3;ty<=7;ty++) for(let tx=5;tx<=9;tx++) DOC.paintMaterial(d, db, waterLayer, tx, ty, 0);
      for(let ty=1;ty<=2;ty++) for(let tx=1;tx<=2;tx++) DOC.paintMaterial(d, db, dirt, tx, ty, 0);
      app._rev++; d.dirty=true; app.commitAction(); ME.Render.invalidateAll(); app.requestRender();
      return d.stack.filter(l=>l.kind==='tile').map(l=>l.name+':'+l.mat).join(', ');
    })()`);
    await sleep(200);
    log('4a) scene: layers=', await b.eval(`__editor.doc.stack.filter(l=>l.kind==='tile').map(l=>l.name+':'+l.mat).join(', ')`));
    // 点「智能生成区」按钮 → 弹窗（默认材质 = 当前地面材质 grass；预设可选）
    await b.eval(`document.querySelector('button[data-add="smart"]').click()`);
    await b.waitFor(`!document.getElementById('smartOverlay').classList.contains('hidden')`, 5000);
    log('4b) smart modal: mat options=', await b.eval(`document.getElementById('smartMat').options.length`), 'default=', await b.eval(`document.getElementById('smartMat').value`), '| preset options=', await b.eval(`document.getElementById('smartPreset').options.length`), 'default=', await b.eval(`document.getElementById('smartPreset').value`));
    await b.screenshot(path.join(OUT, '64-smart-modal.png'));
    await b.eval(`document.getElementById('smartGo').click()`);
    await sleep(100);
    log('4c) smart rect tool:', await b.eval(`__editor.state.tool + ' / ' + __editor.state.pendingAdd + ' / mat=' + (__editor.state.smart && __editor.state.smart.matKey)`));
    // 拖一个覆盖全图（留边）的矩形：草地可站立 ¼ 格 = 全图去掉水塘(5×5=25 格=100 ¼) 和泥土墙(2×2=4 格=16 ¼)
    const a0 = await b.eval(`window.__tp(0.2, 0.2)`), a1 = await b.eval(`window.__tp(13.7, 9.7)`);
    const nBefore2 = await b.eval(`__editor.doc.stack.find(x=>x.name==='mobs').objects.length`);
    await b.mouse('mouseMoved', a0.x, a0.y, {});
    await b.mouse('mousePressed', a0.x, a0.y, { buttons: 1 });
    await b.mouse('mouseMoved', (a0.x + a1.x) / 2, (a0.y + a1.y) / 2, { buttons: 1 });
    await b.mouse('mouseMoved', a1.x, a1.y, { buttons: 1 });
    await b.mouse('mouseReleased', a1.x, a1.y, { buttons: 0 });
    await sleep(300);
    const smartRes = await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.name==='mobs'); const arr=l.objects.slice(${nBefore2}); return JSON.stringify({created: arr.length, objs: arr.map(o=>({type:o.type, pts:o.polygon.length, x:o.x, y:o.y, w:Math.max(...o.polygon.map(p=>p.x)), h:Math.max(...o.polygon.map(p=>p.y)), props:o.properties.map(p=>p.name+'='+p.value)})), toast: document.getElementById('toast').textContent}); })()`);
    log('4d) smart zones created:', smartRes);
    await sleep(150);
    await b.screenshot(path.join(OUT, '65-smart-created.png'));
    // 再测「指定材质种类」：默认草地，只框水塘区域（水有碰撞 → 不可站立）→ 应提示没有符合条件的格、不新建
    await b.eval(`document.querySelector('button[data-add="smart"]').click()`);
    await b.waitFor(`!document.getElementById('smartOverlay').classList.contains('hidden')`, 5000);
    await b.eval(`(function(){ document.getElementById('smartMat').value='grass'; document.getElementById('smartGo').click(); })()`);
    await sleep(80);
    const w0 = await b.eval(`window.__tp(4.8, 2.8)`), w1 = await b.eval(`window.__tp(9.2, 7.2)`);
    const cntBefore = await b.eval(`__editor.doc.stack.find(x=>x.name==='mobs').objects.length`);
    await b.mouse('mouseMoved', w0.x, w0.y, {});
    await b.mouse('mousePressed', w0.x, w0.y, { buttons: 1 });
    await b.mouse('mouseMoved', w1.x, w1.y, { buttons: 1 });
    await b.mouse('mouseReleased', w1.x, w1.y, { buttons: 0 });
    await sleep(200);
    log('4e) smart on water pond (grass filter, pond is unwalkable):', await b.eval(`document.getElementById('toast').textContent`), '| mobs count unchanged:', cntBefore, '→', await b.eval(`__editor.doc.stack.find(x=>x.name==='mobs').objects.length`));
    // 4f) 指定 grass 框整图：与「任意」一致（草地可站立 ¼ 格）→ 拆成多个无洞多边形
    await b.eval(`document.querySelector('button[data-add="smart"]').click()`);
    await b.waitFor(`!document.getElementById('smartOverlay').classList.contains('hidden')`, 5000);
    await b.eval(`(function(){ document.getElementById('smartMat').value='grass'; document.getElementById('smartGo').click(); })()`);
    await sleep(80);
    const cntBefore2 = await b.eval(`__editor.doc.stack.find(x=>x.name==='mobs').objects.length`);
    await b.mouse('mouseMoved', a0.x, a0.y, {});
    await b.mouse('mousePressed', a0.x, a0.y, { buttons: 1 });
    await b.mouse('mouseMoved', a1.x, a1.y, { buttons: 1 });
    await b.mouse('mouseReleased', a1.x, a1.y, { buttons: 0 });
    await sleep(250);
    log('4f) smart grass whole map:', await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.name==='mobs'); const arr=l.objects.slice(${cntBefore2}); let area=0; for(const o of arr){ let s=0; const p=o.polygon; for(let i=0;i<p.length;i++){ const a=p[i], c=p[(i+1)%p.length]; s += a.x*c.y - c.x*a.y; } area += Math.abs(s/2); } return JSON.stringify({polys: arr.length, pts: arr.map(o=>o.polygon.length), totalAreaTiles: +(area/(512*512)).toFixed(2), toast: document.getElementById('toast').textContent}); })()`));

    // 5) 保存到 assets 相对路径 + 再打开
    const SAVE = 'static/maps/_t11_tmp.tmj';
    await b.eval(`(async function(){ const app=__editor; app.doc.path=${JSON.stringify(SAVE)}; await app.saveDoc(); return JSON.stringify({path: app.doc.path, dirty: app.doc.dirty}); })()`).then((r) => log('5a) saved:', r));
    const fsPath = path.join(path.resolve(__dirname, '..', ASSETS), SAVE);
    log('5b) saved file exists in assets:', fs.existsSync(fsPath), fs.existsSync(fsPath) ? fs.statSync(fsPath).size + ' bytes' : '');
    await b.eval(`__editor.doc.dirty=false; __editor.openMap(${JSON.stringify(SAVE)}, '_t11_tmp')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='_t11_tmp') && document.getElementById('busy').classList.contains('hidden')`, 20000);
    log('5c) reopened from assets-relative path: objects=', await b.eval(`__editor.doc.stack.filter(l=>l.kind==='object').map(l=>l.name+'['+l.objects.length+']').join(', ')`));
    for (const f of [fsPath, fsPath + '.bak']) { try { fs.unlinkSync(f); } catch (e) { /* ignore */ } }

    const errs = b.consoleErrors();
    log('console errors:', errs.length ? errs.join('\n') : 'none');
  } catch (e) {
    console.error('TEST FAIL', e);
    try { await b.screenshot(path.join(OUT, 'err11.png')); } catch (e2) { /* ignore */ }
    console.log('console errors:', b.consoleErrors().join('\n'));
    process.exitCode = 1;
  } finally { await b.close(); }
})();
