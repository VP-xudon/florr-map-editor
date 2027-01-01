// dev/_maptool/test7.js — 整格粗笔刷（1×1 / 2×2 / 3×3 / 5×5 瓦片）与油漆桶（地面 / 墙体）
'use strict';
const path = require('path');
const { launch, sleep } = require('./cdp');
const OUT = path.join(__dirname, 'shots');
const BASE = process.env.ME_BASE || 'http://127.0.0.1:8099';
const ASSETS = process.env.ME_ASSETS || '../florr2/assets';

(async () => {
  const b = await launch({ width: 1600, height: 950, port: 9486 });
  const log = (...a) => console.log(...a);
  try {
    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)');
    await b.eval(`__editor.loadDb(${JSON.stringify(ASSETS)})`);
    await b.waitFor('!!window.__editor.db && window.__editor.meta', 30000);
    await b.eval(`(function(){ document.getElementById('newName').value='brush_test'; document.getElementById('newW').value='12'; document.getElementById('newH').value='10'; document.getElementById('btnCreate').click(); })()`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='brush_test') && document.getElementById('busy').classList.contains('hidden')`, 20000);
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; R.view.zoom=0.12; R.view.x=(d.width*d.tilewidth - R.cssSize().w/0.12)/2; R.view.y=(d.height*d.tileheight - R.cssSize().h/0.12)/2; __editor.requestRender(); })()`);
    await sleep(250);
    await b.eval(`window.__tp = function(tx,ty){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(), d=__editor.doc; const s=R.worldToScreen((tx+0.75)*d.tilewidth,(ty+0.75)*d.tileheight); return {x:r.left+s.x, y:r.top+s.y}; };`);
    async function clickTile(tx, ty, opts) {
      const p = await b.eval(`window.__tp(${tx},${ty})`);
      await b.mouse('mouseMoved', p.x, p.y, {});
      await b.mouse('mousePressed', p.x, p.y, Object.assign({ buttons: 1 }, opts || {}));
      await b.mouse('mouseReleased', p.x, p.y, { buttons: 0 });
      await sleep(50);
    }
    const gsum = (name) => b.eval(`Array.from(__editor.doc.stack.find(l=>l.name===${JSON.stringify(name)}).grid).reduce((a,b)=>a+b,0)`);
    const provider = (tx, ty) => b.eval(`ME.DOC.tileProvider(__editor.doc, ${tx}, ${ty}).key`);
    // 当前默认：草地（地面）在实心泥土墙上抠洞
    log('initial:', 'grass=' + await gsum('grass'), 'dirt=' + await gsum('dirt'), 'active=' + await b.eval(`__editor.getActiveTileLayer().name`));

    // 1) 大小 4×4（¼ 格 = 2×2 瓦片）：在 (2,2) 抠出 2×2 的地面 → 以 (2,2) 为左上
    await b.eval(`__editor.setBrushSize(4)`);
    await clickTile(2, 2);
    log('size2 carve at (2,2): dirt grid=', await gsum('dirt'), '(expect 120-4=116)');
    // 2) 大小 6×6（¼ 格 = 3×3 瓦片）：在 (6,3) 为中心抠出 3×3 → 覆盖 (5..7, 2..4)
    await b.eval(`__editor.setBrushSize(6)`);
    await clickTile(6, 3);
    log('size3 carve at (6,3): dirt grid=', await gsum('dirt'), '(expect 116-9=107)');
    // 3) 拖动 3×3 笔刷：从 (2,6) 拖到 (8,6)
    const p0 = await b.eval(`window.__tp(2,6)`);
    await b.mouse('mouseMoved', p0.x, p0.y, {});
    await b.mouse('mousePressed', p0.x, p0.y, { buttons: 1 });
    for (let i = 1; i <= 6; i++) { await b.mouse('mouseMoved', p0.x + i * 61, p0.y, { buttons: 1 }); await sleep(12); }
    await b.mouse('mouseReleased', p0.x + 366, p0.y, { buttons: 0 });
    await sleep(60);
    log('size3 drag row: dirt grid=', await gsum('dirt'), '(expect 107-27=80)');
    await sleep(100);
    await b.screenshot(path.join(OUT, '21-brush-size3.png'));
    await b.eval(`__editor.undo()`);

    // 4) 撤销回实心墙，重做油漆桶测试：先用地面油漆桶点一下 → 整张墙被抠成草地
    const undoN = await b.eval(`(function(){ let n=0; while(__editor.canUndo() && n<20){ __editor.undo(); n++; } return n; })()`);
    log('undo all steps:', undoN, 'dirt grid=', await gsum('dirt'));
    await b.eval(`__editor.setBrushSize(2); __editor.selectMaterial('grass'); __editor.setTool('bucket');`);
    await clickTile(0, 0);
    log('grass bucket on solid wall: dirt grid=', await gsum('dirt'), '(expect 0)', 'provider(5,5)=', await provider(5, 5));
    await b.eval(`__editor.undo()`);
    log('undo grass bucket: dirt grid=', await gsum('dirt'));

    // 5) 用地面画笔（草地）画一圈围住 (4..6,3..5) 的「草地环」，让里面 3×3 的泥土与外面断开
    await b.eval(`__editor.selectMaterial('grass'); __editor.setTool('brush'); __editor.setBrushSize(2);`);
    for (let ty = 2; ty <= 6; ty++) for (let tx = 3; tx <= 7; tx++) {
      if (tx === 3 || tx === 7 || ty === 2 || ty === 6) await clickTile(tx, ty);
    }
    log('ring carved: dirt grid=', await gsum('dirt'), '(expect 120-16=104)', 'provider(5,4)=', await provider(5, 4), 'provider(0,0)=', await provider(0, 0));
    // 油漆桶（草地）点环内 (5,4)：只清掉环内 3×3 的泥土
    await b.eval(`__editor.setTool('bucket');`);
    await clickTile(5, 4);
    log('grass bucket inside ring: dirt grid=', await gsum('dirt'), '(expect 104-9=95)', 'provider(5,4)=', await provider(5, 4), 'provider(4,2)=', await provider(4, 2));
    await sleep(120);
    await b.screenshot(path.join(OUT, '23-bucket-room.png'));

    // 6) 墙体油漆桶（泥土）点草地（环 + 环内是连通的 25 格草地）：整块填成泥土墙
    await b.eval(`__editor.selectMaterial('dirt'); __editor.setTool('bucket');`);
    await clickTile(3, 4);
    log('dirt bucket on grass ring+room: dirt grid=', await gsum('dirt'), '(expect 95+25=120)', 'provider(5,4)=', await provider(5, 4), 'provider(0,0)=', await provider(0, 0));
    await sleep(100);
    await b.screenshot(path.join(OUT, '25-bucket-dirt-all.png'));

    // 7) no-op（已经是泥土）与撤销
    const undoBefore = await b.eval(`__editor.undoStack.length`);
    await clickTile(0, 0);
    log('bucket noop undo stack:', undoBefore, '→', await b.eval(`__editor.undoStack.length`), '| toast:', await b.eval(`document.getElementById('toast').textContent`));
    await b.eval(`__editor.undo()`);
    log('after undo dirt bucket: provider(0,0)=', await provider(0, 0), 'dirt grid=', await gsum('dirt'), '(expect 95)');
    await b.eval(`__editor.undo()`);
    log('after undo grass bucket: provider(5,4)=', await provider(5, 4), 'dirt grid=', await gsum('dirt'), '(expect 104)');

    // 8) 在 garden 上看新光标/材质面板（选中城堡墙）
    await b.eval(`__editor.doc.dirty=false; __editor.openMap('static/maps/garden.tmj','garden')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='garden') && document.getElementById('busy').classList.contains('hidden')`, 30000);
    await b.eval(`__editor.selectMaterial('castle'); __editor.setTool('brush'); __editor.setBrushSize(6);`);
    const gp = await b.eval(`(function(){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(); return {x:r.left+r.width*0.5, y:r.top+r.height*0.5}; })()`);
    await b.mouse('mouseMoved', gp.x, gp.y, {});
    await sleep(150);
    await b.screenshot(path.join(OUT, '26-garden-bucket-cursor.png'));

    const errs = b.consoleErrors();
    log('console errors:', errs.length ? errs.join('\n') : 'none');
  } catch (e) {
    console.error('TEST FAIL', e);
    try { await b.screenshot(path.join(OUT, 'err7.png')); } catch (e2) { /* ignore */ }
    console.log('console errors:', b.consoleErrors().join('\n'));
    process.exitCode = 1;
  } finally { await b.close(); }
})();
