// dev/_maptool/test2.js — 新建地图（整格）/ 从墙体抠出地面 / 自动侵蚀 / 对象创建编辑 / 撤销 / 保存
'use strict';
const path = require('path');
const fs = require('fs');
const { launch, sleep } = require('./cdp');
const OUT = path.join(__dirname, 'shots');
const BASE = process.env.ME_BASE || 'http://127.0.0.1:8099';
const ASSETS = process.env.ME_ASSETS || '../florr2/assets';
const SAVE = path.join(__dirname, 'out_test.tmj');

(async () => {
  const b = await launch({ width: 1600, height: 950, port: 9480 });
  const log = (...a) => console.log(...a);
  try {
    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)');
    await b.eval(`__editor.loadDb(${JSON.stringify(ASSETS)})`);
    await b.waitFor('!!window.__editor.db && window.__editor.meta', 30000);

    // 新建 12x10 地图：草地 + 泥土（初始整张铺满泥土墙）
    await b.eval(`(function(){ document.getElementById('newName').value='editor_test'; document.getElementById('newW').value='12'; document.getElementById('newH').value='10'; document.getElementById('btnCreate').click(); })()`);
    const ok = await b.waitFor(`!!(window.__editor.doc && document.getElementById('busy').classList.contains('hidden'))`, 20000);
    log('new map:', ok, await b.eval(`window.__editor.doc.stack.map(l=>l.kind+':'+l.name+(l.mat?'('+l.mat+')':'')).join(' | ')`));
    log('default layer (ground):', await b.eval(`window.__editor.getActiveTileLayer().name + ' / mat=' + window.__editor.getActiveTileLayer().mat`));
    log('initial sums:', await b.eval(`(function(){ const d=__editor.doc; const sum=n=>Array.from(d.stack.find(l=>l.name===n).grid).reduce((a,b)=>a+b,0); return 'grass='+sum('grass')+' dirt='+sum('dirt'); })()`));

    // 缩放 0.12（一格 61px）并居中
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; R.view.zoom=0.12; R.view.x=(d.width*d.tilewidth - R.cssSize().w/0.12)/2; R.view.y=(d.height*d.tileheight - R.cssSize().h/0.12)/2; __editor.requestRender(); })()`);
    await sleep(250);
    await b.eval(`window.__tp = function(tx,ty){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(), d=__editor.doc; const s=R.worldToScreen((tx+0.5)*d.tilewidth,(ty+0.5)*d.tileheight); return {x:r.left+s.x, y:r.top+s.y}; };`);
    async function clickTile(tx, ty, right) {
      const p = await b.eval(`window.__tp(${tx},${ty})`);
      const btn = right ? 'right' : 'left';
      await b.mouse('mouseMoved', p.x, p.y, {});
      await b.mouse('mousePressed', p.x, p.y, { button: btn, buttons: right ? 2 : 1 });
      await b.mouse('mouseReleased', p.x, p.y, { button: btn, buttons: 0 });
      await sleep(40);
    }
    const gridSum = (name) => b.eval(`Array.from(__editor.doc.stack.find(l=>l.name===${JSON.stringify(name)}).grid).reduce((a,b)=>a+b,0)`);
    const tileAt = (name, tx, ty) => b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name===${JSON.stringify(name)}); const t=ME.DOC.layerTileAt(d, __editor.db, l, ${tx}, ${ty}); return t ? __editor.db.tilesById.get(t.tileId).name + (t.flags?'#'+t.flags:'') : 'null'; })()`);

    // 1) 地面画笔（默认草地）：把 (4..6, 3..5) 从墙体里抠出来
    for (let ty = 3; ty <= 5; ty++) for (let tx = 4; tx <= 6; tx++) await clickTile(tx, ty);
    log('carve 3x3 ground: dirt grid sum =', await gridSum('dirt'), '(expect 111)', '| (5,4) dirt tile=', await tileAt('dirt', 5, 4), 'grass tile=', await tileAt('grass', 5, 4));
    log('auto-eroded dirt around hole: (5,2)=', await tileAt('dirt', 5, 2), '(5,6)=', await tileAt('dirt', 5, 6), '(3,4)=', await tileAt('dirt', 3, 4), '(7,4)=', await tileAt('dirt', 7, 4), '(3,2)=', await tileAt('dirt', 3, 2));

    // 2) 右键擦除当前（地面）图层：擦掉 (4,3) 的草地 → 露出深色底（上方泥土已被抠掉）
    await clickTile(4, 3, true);
    log('right-erase ground at (4,3): grass tile=', await tileAt('grass', 4, 3), 'dirt tile=', await tileAt('dirt', 4, 3));
    await b.eval(`__editor.undo()`);

    // 3) 选墙体材质（泥土）→ 在 (5,4) 补一格墙；再撤销
    await b.eval(`__editor.selectMaterial('dirt');`);
    await clickTile(5, 4);
    log('repaint wall at (5,4): dirt tile=', await tileAt('dirt', 5, 4), 'grid sum=', await gridSum('dirt'));
    await b.eval(`__editor.undo()`);
    log('after undo: dirt tile (5,4)=', await tileAt('dirt', 5, 4), 'grid sum=', await gridSum('dirt'));

    // 4) 撤销 / 重做
    const s0 = await gridSum('dirt');
    await b.eval(`__editor.undo()`);
    const s1 = await gridSum('dirt');
    await b.eval(`__editor.redo()`);
    const s2 = await gridSum('dirt');
    log('undo/redo dirt grid sum:', s0, '→', s1, '→', s2);

    // 导出 gid 检查：抠出的 3×3 里，洞口周围应是侵蚀过的瓦片，洞口本身为 0
    const gidInfo = await b.eval(`(async()=>{ const app=__editor, DOC=ME.DOC; const tmj=await app.buildTmj(); const lay=tmj.layers.find(l=>l.name==='dirt'); const bytes=DOC.b64ToBytes(lay.data); const raw=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); const v=new DataView(raw.buffer); const out=[]; for (const [tx,ty] of [[5,4],[5,2],[5,6],[3,4],[3,2]]) { const g=v.getUint32((ty*12+tx)*4,true); if(!g){ out.push(tx+','+ty+'=0'); continue; } const t=app.db.tileFromGid(g,1); out.push(tx+','+ty+'='+t.tile.name+(t.flags?'#'+t.flags:'')); } return out.join(' | '); })()`);
    log('exported dirt gids:', gidInfo);
    await b.screenshot(path.join(OUT, '06-painted.png'));

    // 5) 添加对象：生成区（拖拽）、重生点、传送门（点击）、密道矩形
    async function dragWorld(x0, y0, x1, y1) {
      const pts = await b.eval(`(function(){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(); const a=R.worldToScreen(${x0},${y0}), c=R.worldToScreen(${x1},${y1}); return {x0:r.left+a.x,y0:r.top+a.y,x1:r.left+c.x,y1:r.top+c.y}; })()`);
      await b.mouse('mousePressed', pts.x0, pts.y0, { buttons: 1 });
      await b.mouse('mouseMoved', (pts.x0 + pts.x1) / 2, (pts.y0 + pts.y1) / 2, { buttons: 1 });
      await b.mouse('mouseMoved', pts.x1, pts.y1, { buttons: 1 });
      await b.mouse('mouseReleased', pts.x1, pts.y1, { buttons: 0 });
      await sleep(120);
    }
    await b.eval(`document.querySelector('button[data-add="spawn"]').click()`);
    // 生成区现在是逐点点击画多边形：点 4 个点，再点回第一个节点闭合
    await clickTile(3, 6); await clickTile(6, 6); await clickTile(6, 8); await clickTile(3, 8); await clickTile(3, 6);
    log('spawn zone created:', await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.kind==='object'&&x.name==='mobs'); const o=l.objects[0]; return JSON.stringify({type:o.type,x:o.x,y:o.y,w:o.polygon[2].x,h:o.polygon[2].y,props:o.properties.map(p=>p.name+'='+p.value)}); })()`));
    await b.eval(`document.querySelector('button[data-add="checkpoint"]').click()`);
    await dragWorld(512 * 0.2, 512 * 6, 512 * 2.2, 512 * 8);
    log('checkpoint created:', await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.kind==='object'&&x.name==='checkpoints'); const o=l.objects[0]; return JSON.stringify({x:o.x,y:o.y,w:o.width,h:o.height,props:o.properties}); })()`));
    await b.eval(`document.querySelector('button[data-add="warp"]').click()`);
    const wp = await b.eval(`(function(){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(); const s=R.worldToScreen(512*9.2,512*7.6); return {x:r.left+s.x,y:r.top+s.y}; })()`);
    await b.mouse('mousePressed', wp.x, wp.y, { buttons: 1 });
    await b.mouse('mouseReleased', wp.x, wp.y, { buttons: 0 });
    await sleep(150);
    log('warp created:', await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.kind==='object'&&x.name==='warps'); const o=l.objects[0]; return JSON.stringify({name:o.name,x:o.x,y:o.y,point:o.point,props:o.properties.map(p=>p.name+'='+p.value)}); })()`));
    await b.eval(`document.querySelector('button[data-add="shortcut"]').click()`);
    await dragWorld(512 * 8, 512 * 1, 512 * 10, 512 * 2);
    log('shortcut rect:', await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.kind==='object'&&x.name==='shortcut'); const o=l.objects[0]; return JSON.stringify({type:o.type,x:o.x,y:o.y,w:o.width,h:o.height}); })()`));
    await b.screenshot(path.join(OUT, '07-objects.png'));

    // 6) 选择工具拖动生成区
    await b.eval(`__editor.setTool('select')`);
    const beforeMove = await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.kind==='object'&&x.name==='mobs'); return l.objects[0].x+','+l.objects[0].y; })()`);
    const c0 = await b.eval(`(function(){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(); const s=R.worldToScreen(512*4.5,512*7.2); return {x:r.left+s.x,y:r.top+s.y}; })()`);
    await b.mouse('mousePressed', c0.x, c0.y, { buttons: 1 });
    await b.mouse('mouseMoved', c0.x + 153, c0.y + 76, { buttons: 1 });
    await b.mouse('mouseReleased', c0.x + 153, c0.y + 76, { buttons: 0 });
    await sleep(100);
    const afterMove = await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.kind==='object'&&x.name==='mobs'); return l.objects[0].x+','+l.objects[0].y; })()`);
    log('spawn move:', beforeMove, '→', afterMove);
    await b.screenshot(path.join(OUT, '08-object-selected.png'));

    // 7) 碰撞模式截图（侵蚀后的泥土碰撞应跟着变圆）
    await b.eval(`__editor.setMode('collision'); __editor.deselectObject();`);
    await sleep(250);
    await b.screenshot(path.join(OUT, '09-collision-new.png'));
    await b.eval(`__editor.setMode('visual')`);

    // 8) 保存 + 重新打开
    await b.eval(`(function(){ __editor.doc.path=${JSON.stringify(SAVE)}; __editor.saveDoc(); })()`);
    await b.waitFor(`document.getElementById('busy').classList.contains('hidden') && __editor.doc.dirty===false`, 15000);
    const saved = JSON.parse(fs.readFileSync(SAVE, 'utf8'));
    log('saved tmj:', 'layers=' + saved.layers.map((l) => l.name + ':' + l.type).join(','), 'props=' + JSON.stringify(saved.properties), 'size=' + JSON.stringify([saved.width, saved.height]));
    await b.eval(`__editor.openMap(${JSON.stringify(SAVE)}, 'out_test')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='out_test') && document.getElementById('busy').classList.contains('hidden')`, 20000);
    log('reopened:', await b.eval(`__editor.doc.stack.map(l=>l.kind+':'+l.name+(l.mat?'('+l.mat+')':'')+(l.kind==='object'?'['+l.objects.length+']':'')).join(' | ')`));
    log('reopened tile (5,2)=', await tileAt('dirt', 5, 2), '(5,4)=', await tileAt('dirt', 5, 4));

    const errs = b.consoleErrors();
    log('console errors:', errs.length ? errs.join('\n') : 'none');
  } catch (e) {
    console.error('TEST FAIL', e);
    try { await b.screenshot(path.join(OUT, 'err2.png')); } catch (e2) { /* ignore */ }
    console.log('console errors:', b.consoleErrors().join('\n'));
    process.exitCode = 1;
  } finally { await b.close(); }
})();
