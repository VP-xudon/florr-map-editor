// test/test8.js — ¼ 格编辑 / 墙-陆 ¼ 格接壤 / 油漆桶 / 撤销 / 保存重开
'use strict';
const path = require('path');
const fs = require('fs');
const { launch, sleep } = require('./cdp');
const OUT = path.join(__dirname, 'shots');
const BASE = process.env.ME_BASE || 'http://127.0.0.1:8099';
const ASSETS = process.env.ME_ASSETS || '../florr2/assets';
const SAVE = path.join(__dirname, 'out_test8.tmj');

(async () => {
  const b = await launch({ width: 1600, height: 950, port: 9489 });
  const log = (...a) => console.log(...a);
  let fails = 0;
  const check = (name, ok, detail) => { log((ok ? '  ✓ ' : '  ✗ ') + name + (detail !== undefined ? '  [' + detail + ']' : '')); if (!ok) fails++; };
  try {
    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)');
    await b.eval(`__editor.loadDb(${JSON.stringify(ASSETS)})`);
    await b.waitFor('!!window.__editor.db && window.__editor.meta', 120000, 400);
    // 新建 12×10：草地地板 + 泥土墙 → 初始整张铺满泥土墙，默认选中草地（地面）
    await b.eval(`(function(){ document.getElementById('newName').value='tile_test'; document.getElementById('newW').value='12'; document.getElementById('newH').value='10'; document.getElementById('btnCreate').click(); })()`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='tile_test') && document.getElementById('busy').classList.contains('hidden')`, 20000);
    log('stack:', await b.eval(`__editor.doc.stack.map(l=>l.kind+':'+l.name+(l.mat?'('+l.mat+')':'')).join(' | ')`));
    log('active layer:', await b.eval(`__editor.getActiveTileLayer().name + ' / tool=' + __editor.state.tool + ' / ground=' + ME.DOC.isGroundMat(__editor.db.materials.get(__editor.getActiveTileLayer().mat))`));
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; R.fit(d); __editor.requestRender(); })()`);
    await sleep(250);
    await b.screenshot(path.join(OUT, '31-newmap-solid-wall.png'));

    // 点击工具：点瓦片内第 (lx,ly) 个 ¼ 格（0/1 = 左/上 或 右/下）
    await b.eval(`window.__qp = function(tx,ty,lx,ly){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(), d=__editor.doc; const s=R.worldToScreen((tx*2+lx+0.5)*256,(ty*2+ly+0.5)*256); return {x:r.left+s.x, y:r.top+s.y}; };`);
    async function clickQ(tx, ty, lx, ly, right) {
      const p = await b.eval(`window.__qp(${tx},${ty},${lx},${ly})`);
      const btn = right ? 'right' : 'left';
      await b.mouse('mouseMoved', p.x, p.y, {});
      await b.mouse('mousePressed', p.x, p.y, { button: btn, buttons: right ? 2 : 1 });
      await b.mouse('mouseReleased', p.x, p.y, { button: btn, buttons: 0 });
      await sleep(35);
    }
    const tileAt = (layerName, tx, ty) => b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name===${JSON.stringify(layerName)}); const t=ME.DOC.layerTileAt(d, __editor.db, l, ${tx}, ${ty}); return t ? __editor.db.tilesById.get(t.tileId).name + (t.flags?'#'+t.flags:'') : 'null'; })()`);
    const patAt = (layerName, tx, ty) => b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name===${JSON.stringify(layerName)}); return l.pat[${ty}*d.width+${tx}]; })()`);

    // 1) 草地（默认选中）单 ¼ 格抠洞：在 (5,4) 抠掉 TL 一个 ¼ 格
    await b.eval(`__editor.setTool('brush'); __editor.setBrushSize(1);`);
    await clickQ(5, 4, 0, 0);
    check('carve single ¼ ground → dirt pat 7, tile 3-quad', (await patAt('dirt', 5, 4)) === 7 && /dirt_tri/.test(await tileAt('dirt', 5, 4)), await patAt('dirt', 5, 4) + ' ' + await tileAt('dirt', 5, 4));
    // 再把另外 3 个 ¼ 格也抠掉 → 整格变草地
    await clickQ(5, 4, 1, 0); await clickQ(5, 4, 0, 1); await clickQ(5, 4, 1, 1);
    check('carve all 4 ¼ → tile becomes grass', (await patAt('dirt', 5, 4)) === 0 && /grass/.test(await tileAt('grass', 5, 4)), await patAt('dirt', 5, 4));

    // 2) 2×2 ¼ 格笔刷（= 1 个瓦片）：在 (8,3) 点一下抠掉整格
    await b.eval(`__editor.setBrushSize(2); __editor.setTool('brush');`);
    await clickQ(8, 3, 1, 1);   // 光标落在瓦片中心，2×2 对齐整瓦片
    check('2×2 ¼ brush carves exactly one tile', (await patAt('dirt', 8, 3)) === 0, await patAt('dirt', 8, 3));

    // 3) 选泥土墙：在刚抠出的格 (5,4) 补回 TL 一个 ¼ 格
    await b.eval(`__editor.selectMaterial('dirt'); __editor.setBrushSize(1); __editor.setTool('brush');`);
    await clickQ(5, 4, 0, 0);
    check('repaint wall single ¼ → pat 8', (await patAt('dirt', 5, 4)) === 8 && /dirt_tl/.test(await tileAt('dirt', 5, 4)), await patAt('dirt', 5, 4) + ' ' + await tileAt('dirt', 5, 4));
    await b.eval(`__editor.undo()`);
    check('undo restores ¼ table', (await patAt('dirt', 5, 4)) === 0, await patAt('dirt', 5, 4));

    // 4) 油漆桶（¼ 格连通）：泥土桶点草地 (5,4) → 连通草地全填成泥土墙；再撤销
    await b.eval(`__editor.selectMaterial('dirt'); __editor.setTool('bucket');`);
    const before = await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.name==='dirt'); let n=0; for(const p of l.pat) if(p) n++; return n; })()`);
    await clickQ(5, 4, 0, 0);
    const after = await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.name==='dirt'); let n=0; for(const p of l.pat) if(p) n++; return n; })()`);
    check('dirt bucket refills connected ground', after > before, before + ' → ' + after);
    await b.eval(`__editor.undo()`);
    check('undo bucket', (await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.name==='dirt'); let n=0; for(const p of l.pat) if(p) n++; return n; })()`)) === before);

    // 5) 地面材质（草地）抠一圈环，再桶点环内只清环内
    await b.eval(`__editor.selectMaterial('grass'); __editor.setTool('brush'); __editor.setBrushSize(2);`);
    for (let tx = 1; tx <= 5; tx++) { await clickQ(tx, 1, 1, 1); await clickQ(tx, 5, 1, 1); }
    for (let ty = 2; ty <= 4; ty++) { await clickQ(1, ty, 1, 1); await clickQ(5, ty, 1, 1); }
    const ringBefore = await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.name==='dirt'); let n=0; for(const p of l.pat) if(p) n++; return n; })()`);
    await b.eval(`__editor.setTool('bucket');`);
    await clickQ(3, 3, 0, 0);
    const ringAfter = await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.name==='dirt'); let n=0; for(const p of l.pat) if(p) n++; return n; })()`);
    check('grass bucket inside ring only clears interior', ringAfter === ringBefore - 9, ringBefore + ' → ' + ringAfter);
    await b.eval(`__editor.undo()`);
    await sleep(120);
    await b.screenshot(path.join(OUT, '33-carved-with-bucket.png'));

    // 6) 保存 + 重新打开
    await b.eval(`(function(){ __editor.doc.path=${JSON.stringify(SAVE)}; __editor.saveDoc(); })()`);
    await b.waitFor(`document.getElementById('busy').classList.contains('hidden') && __editor.doc.dirty===false`, 15000);
    const saved = JSON.parse(fs.readFileSync(SAVE, 'utf8'));
    log('saved layers:', saved.layers.map((l) => l.name + ':' + l.type).join(','));
    await b.eval(`__editor.openMap(${JSON.stringify(SAVE)}, 'out_test8')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='out_test8') && document.getElementById('busy').classList.contains('hidden')`, 20000);
    check('reopened keeps ¼ edits', (await patAt('dirt', 8, 3)) === 0 && (await patAt('dirt', 5, 4)) === 0, await patAt('dirt', 8, 3) + ',' + await patAt('dirt', 5, 4));

    // 7) 打开 garden 看新默认层与显示
    await b.eval(`__editor.doc.dirty=false; __editor.openMap('static/maps/garden.tmj','garden')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='garden') && document.getElementById('busy').classList.contains('hidden')`, 30000);
    log('garden default active layer:', await b.eval(`__editor.getActiveTileLayer().name + ' / ' + __editor.getActiveTileLayer().mat`));
    await sleep(300);
    await b.screenshot(path.join(OUT, '34-garden-new-ui.png'));

    const errs = b.consoleErrors();
    log('console errors:', errs.length ? errs.join('\n') : 'none');
    if (errs.length) fails++;
    log(fails ? 'FAILED: ' + fails : 'ALL PASS');
    if (fails) process.exitCode = 1;
  } catch (e) {
    console.error('TEST FAIL', e);
    try { await b.screenshot(path.join(OUT, 'err8.png')); } catch (e2) { /* ignore */ }
    console.log('console errors:', b.consoleErrors().join('\n'));
    process.exitCode = 1;
  } finally { await b.close(); }
})();
