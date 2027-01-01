// test/test8.js — 偏移格编辑（1 瓦片大小、偏移半格）/ 墙-陆偏移格接壤 / 油漆桶 / 撤销 / 保存重开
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

    // 点击工具：偏移格 (cx,cy) 中心 = 瓦片角点 (cx*tw, cy*th)
    await b.eval(`window.__cp = function(cx,cy){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(), d=__editor.doc; const s=R.worldToScreen(cx*d.tilewidth, cy*d.tileheight); return {x:r.left+s.x, y:r.top+s.y}; };`);
    async function clickCell(cx, cy, right) {
      const p = await b.eval(`window.__cp(${cx},${cy})`);
      const btn = right ? 'right' : 'left';
      await b.mouse('mouseMoved', p.x, p.y, {});
      await b.mouse('mousePressed', p.x, p.y, { button: btn, buttons: right ? 2 : 1 });
      await b.mouse('mouseReleased', p.x, p.y, { button: btn, buttons: 0 });
      await sleep(40);
    }
    const tileAt = (layerName, tx, ty) => b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name===${JSON.stringify(layerName)}); const t=ME.DOC.layerTileAt(d, __editor.db, l, ${tx}, ${ty}); return t ? __editor.db.tilesById.get(t.tileId).name + (t.flags?'#'+t.flags:'') : 'null'; })()`);
    const patAt = (layerName, tx, ty) => b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name===${JSON.stringify(layerName)}); return l.pat[${ty}*d.width+${tx}]; })()`);

    // 1) 草地（默认选中）偏移格 (5,4)：清掉四周 4 个瓦片各 1 个象限 → (5,4)=TL 缺 → 7
    await b.eval(`__editor.setTool('brush'); __editor.setBrushSize(1);`);
    await clickCell(5, 4);
    const q1 = await b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name==='dirt'); return [l.pat[4*d.width+5], l.pat[4*d.width+4], l.pat[3*d.width+4], l.pat[3*d.width+5]].join(','); })()`);
    check('offset cell carves 4 quadrants (TL/TR/BR/BL → 7,11,13,14)', q1 === '7,11,13,14', q1);
    check('wall resolves to 3-quadrant tile', /dirt_tri/.test(await tileAt('dirt', 5, 4)), await tileAt('dirt', 5, 4));

    // 2) 围住瓦片 (5,4) 的 4 个偏移格都抠掉 → 整格变草地
    await clickCell(6, 4); await clickCell(6, 5); await clickCell(5, 5);
    check('4 offset cells around tile → tile fully grass', (await patAt('dirt', 5, 4)) === 0 && /grass/.test(await tileAt('grass', 5, 4)), await patAt('dirt', 5, 4));

    // 3) 2×2 偏移格笔刷：在 (8,3) 点一下覆盖 4 个偏移格 = 正好围住瓦片 (8,3)
    await b.eval(`__editor.setBrushSize(2); __editor.setTool('brush');`);
    await clickCell(8, 3);
    check('2×2 offset brush carves tile (8,3) fully', (await patAt('dirt', 8, 3)) === 0, await patAt('dirt', 8, 3));
    await b.eval(`__editor.setBrushSize(1);`);

    // 4) 选泥土墙：在刚抠出的偏移格 (5,4) 补回一个偏移格（4 个象限）
    await b.eval(`__editor.selectMaterial('dirt'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    await clickCell(5, 4);
    const q2 = await b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name==='dirt'); const p=(x,y)=>l.pat[y*d.width+x]; return [(p(5,4)&8)?8:0,(p(4,4)&4)?4:0,(p(4,3)&2)?2:0,(p(5,3)&1)?1:0].join(','); })()`);
    check('repaint wall offset cell sets 4 quadrants (8,4,2,1)', q2 === '8,4,2,1', q2);
    await b.eval(`__editor.undo()`);
    check('undo restores ¼ table', (await patAt('dirt', 5, 4)) === 0, await patAt('dirt', 5, 4));

    // 5) 油漆桶（¼ 格连通）：泥土桶点草地 → 连通草地全填成泥土墙；再撤销
    await b.eval(`__editor.selectMaterial('dirt'); __editor.setTool('bucket');`);
    const before = await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.name==='dirt'); let n=0; for(const p of l.pat) if(p) n++; return n; })()`);
    await clickCell(5, 4);
    const after = await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.name==='dirt'); let n=0; for(const p of l.pat) if(p) n++; return n; })()`);
    check('dirt bucket refills connected ground', after > before, before + ' → ' + after);
    await b.eval(`__editor.undo()`);
    check('undo bucket', (await b.eval(`(function(){ const l=__editor.doc.stack.find(x=>x.name==='dirt'); let n=0; for(const p of l.pat) if(p) n++; return n; })()`)) === before);

    // 6) 保存 + 重新打开
    await b.eval(`(function(){ __editor.doc.path=${JSON.stringify(SAVE)}; __editor.saveDoc(); })()`);
    await b.waitFor(`document.getElementById('busy').classList.contains('hidden') && __editor.doc.dirty===false`, 15000);
    const saved = JSON.parse(fs.readFileSync(SAVE, 'utf8'));
    log('saved layers:', saved.layers.map((l) => l.name + ':' + l.type).join(','));
    await b.eval(`__editor.openMap(${JSON.stringify(SAVE)}, 'out_test8')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='out_test8') && document.getElementById('busy').classList.contains('hidden')`, 20000);
    check('reopened keeps offset-cell edits', (await patAt('dirt', 8, 3)) === 0 && (await patAt('dirt', 5, 4)) === 0, await patAt('dirt', 8, 3) + ',' + await patAt('dirt', 5, 4));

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
