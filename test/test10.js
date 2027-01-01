// test/test10.js — 单一 ¼ 格编辑模型：¼ 格表为唯一数据源 / 墙-陆 ¼ 格接壤 / 不同墙体同格接壤 / 对角保护 / 导出
'use strict';
const path = require('path');
const { launch, sleep } = require('./cdp');
const OUT = path.join(__dirname, 'shots');
const BASE = process.env.ME_BASE || 'http://127.0.0.1:8099';
const ASSETS = process.env.ME_ASSETS || '../florr2/assets';

(async () => {
  const b = await launch({ width: 1500, height: 900, port: 9494 });
  const log = (...a) => console.log(...a);
  let fails = 0;
  const check = (name, ok, detail) => { log((ok ? '  ✓ ' : '  ✗ ') + name + (detail !== undefined ? '  [' + detail + ']' : '')); if (!ok) fails++; };
  try {
    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)');
    await b.eval(`__editor.loadDb(${JSON.stringify(ASSETS)})`);
    await b.waitFor('!!window.__editor.db && window.__editor.meta', 120000, 400);

    // ===== A) 低倍率黑线检查 =====
    await b.eval(`__editor.openMap('static/maps/garden.tmj','garden')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='garden') && document.getElementById('busy').classList.contains('hidden')`, 30000);
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; R.fit(d); __editor.state.showObjects=false; __editor.state.showLabels=false; __editor.state.showGrid=false; __editor.requestRender(); })()`);
    await sleep(400);
    const seam = await b.eval(`(function(){
      const R=ME.Render, cv=R.canvas, d=__editor.doc, v=R.view, z=v.zoom;
      const ctx=cv.getContext('2d'); const dpr=cv.width/cv.clientWidth;
      const mw=d.width*d.tilewidth, mh=d.height*d.tileheight;
      const x0=Math.ceil((0-v.x)*z*dpr)+2, y0=Math.ceil((0-v.y)*z*dpr)+2, x1=Math.floor((mw-v.x)*z*dpr)-2, y1=Math.floor((mh-v.y)*z*dpr)-2;
      const img=ctx.getImageData(x0,y0,x1-x0,y1-y0).data; let dark=0;
      for(let i=0;i<img.length;i+=4){ const r=img[i],g=img[i+1],bl=img[i+2]; if((Math.abs(r-23)<=8&&Math.abs(g-27)<=8&&Math.abs(bl-34)<=8)||(Math.abs(r-12)<=6&&Math.abs(g-14)<=6&&Math.abs(bl-18)<=6)) dark++; }
      return JSON.stringify({zoom:+z.toFixed(4), tilePx:+(d.tilewidth*z).toFixed(2), darkPixels:dark});
    })()`);
    const sj = JSON.parse(seam);
    log('A) fit-zoom seam check:', seam);
    check('no dark seam pixels at fit zoom', sj.darkPixels <= 8, sj.darkPixels);
    await b.eval(`(function(){ __editor.state.showObjects=true; __editor.state.showLabels=true; __editor.state.showGrid=true; __editor.requestRender(); })()`);

    // ===== B) 单一 ¼ 格表 & UI 不再有模式切换 / 偏移格说法 =====
    const bres = await b.eval(`(function(){
      const app=__editor, d=app.doc, db=app.db, DOC=ME.DOC;
      const dirt=d.stack.find(l=>l.name==='dirt');
      let patBad=0, checked=0;
      for (let i=0;i<dirt.pat.length;i+=11) { const og=dirt.origGid[i]; if(og===DOC.MOD||!og) continue; const t=db.tileFromGid(og, d); if(!t) continue; checked++; if (dirt.pat[i]!==db.transformMask(t.tile.mask,t.flags)) patBad++; }
      let gridBad=0;
      for (const l of d.stack) { if (l.kind!=='tile') continue; for (let i=0;i<l.pat.length;i++) if ((l.grid[i]?1:0)!==(l.pat[i]?1:0)) gridBad++; }
      return JSON.stringify({
        hasEditMode: 'editMode' in d,
        editChips: document.querySelectorAll('[data-edit]').length,
        offsetWordInPage: /偏移格/.test(document.body.innerText),
        patChecked: checked, patBad, gridBad,
        brushSizes: [...document.querySelectorAll('#brushBar [data-size]')].map(b=>b.dataset.size).join(','),
      });
    })()`);
    const bj = JSON.parse(bres);
    log('B) single ¼-table & UI:', bres);
    check('doc has no editMode', bj.hasEditMode === false);
    check('no edit-mode chips in UI', bj.editChips === 0);
    check('no “偏移格” wording in UI', bj.offsetWordInPage === false);
    check('imported pat matches actual tile mask', bj.patBad === 0, bj.patChecked + ' checked');
    check('grid derived from pat', bj.gridBad === 0);

    // ===== C) 新图：¼ 格编辑（真实鼠标点击） =====
    await b.eval(`(function(){ __editor.doc.dirty=false; document.getElementById('btnOpen').click(); document.getElementById('newName').value='quad_test'; document.getElementById('newW').value='10'; document.getElementById('newH').value='8'; document.getElementById('btnCreate').click(); })()`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='quad_test') && document.getElementById('busy').classList.contains('hidden') && document.getElementById('startOverlay').classList.contains('hidden')`, 20000);
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; R.fit(d); __editor.requestRender(); })()`);
    await sleep(250);
    await b.eval(`window.__qp = function(qx,qy){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(), d=__editor.doc; const s=R.worldToScreen((qx+0.5)*256,(qy+0.5)*256); return {x:r.left+s.x, y:r.top+s.y}; };`);
    async function clickQ(qx, qy, right) {
      const p = await b.eval(`window.__qp(${qx},${qy})`);
      const btn = right ? 'right' : 'left';
      await b.mouse('mouseMoved', p.x, p.y, {});
      await b.mouse('mousePressed', p.x, p.y, { button: btn, buttons: right ? 2 : 1 });
      await b.mouse('mouseReleased', p.x, p.y, { button: btn, buttons: 0 });
      await sleep(45);
    }
    const patOf = (name, tx, ty) => b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name===${JSON.stringify(name)}); return l.pat[${ty}*d.width+${tx}]; })()`);
    const tileAt = (name, tx, ty) => b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name===${JSON.stringify(name)}); const t=ME.DOC.layerTileAt(d, __editor.db, l, ${tx}, ${ty}); return t ? __editor.db.tilesById.get(t.tileId).name + (t.flags?'#'+t.flags:'') : 'null'; })()`);

    // 1) 草地油漆桶点一下 → 整图草地（清掉初始实心墙）
    await b.eval(`__editor.selectMaterial('grass'); __editor.setTool('bucket');`);
    await clickQ(2, 2);
    check('bucket grass clears initial wall', (await patOf('dirt', 3, 3)) === 0 && (await patOf('grass', 3, 3)) === 15, 'dirt=' + await patOf('dirt', 3, 3) + ' grass=' + await patOf('grass', 3, 3));

    // 2) 泥土（墙体）画笔：单 ¼ 格依次画满 tile(3,3)
    await b.eval(`__editor.selectMaterial('dirt'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    await clickQ(6, 6);   // TL
    check('paint ¼ TL → pat 8', (await patOf('dirt', 3, 3)) === 8 && /dirt_tl/.test(await tileAt('dirt', 3, 3)), await patOf('dirt', 3, 3) + ' ' + await tileAt('dirt', 3, 3));
    await clickQ(7, 6);   // TR
    check('paint ¼ TR → pat 12 (top half)', (await patOf('dirt', 3, 3)) === 12, await patOf('dirt', 3, 3));
    await clickQ(6, 7);   // BL
    check('paint ¼ BL → pat 13', (await patOf('dirt', 3, 3)) === 13, await patOf('dirt', 3, 3));
    await clickQ(7, 7);   // BR
    check('paint ¼ BR → pat 15 (full tile)', (await patOf('dirt', 3, 3)) === 15 && /dirt_c/.test(await tileAt('dirt', 3, 3)), await patOf('dirt', 3, 3) + ' ' + await tileAt('dirt', 3, 3));

    // 3) 地面草地抠掉 TL ¼ 格 → 墙-陆 ¼ 格接壤
    await b.eval(`__editor.selectMaterial('grass'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    await clickQ(6, 6);
    check('ground ¼ carve clears only TL of wall', (await patOf('dirt', 3, 3)) === 7 && (await patOf('grass', 3, 3)) === 15, 'dirt=' + await patOf('dirt', 3, 3));
    check('wall resolves to 3-quadrant tile', /dirt_tri/.test(await tileAt('dirt', 3, 3)), await tileAt('dirt', 3, 3));

    // 4) 同格不同种墙体接壤：castle 画 TR，water 画 BL，剩 dirt 在 BR → 四材质同格各占 ¼
    await b.eval(`__editor.selectMaterial('castle'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    await clickQ(7, 6);   // TR
    await b.eval(`__editor.selectMaterial('water'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    await clickQ(6, 7);   // BL
    const mix = await b.eval(`(function(){ const d=__editor.doc, W=d.width, ci=3*W+3; const out={}; for(const l of d.stack){ if(l.kind==='tile') out[l.name]=l.pat[ci]; } return JSON.stringify(out); })()`);
    log('C4) four-way junction pats:', mix);
    const mj = JSON.parse(mix);
    check('dirt keeps only BR (2)', mj.dirt === 2, mj.dirt);
    check('castle occupies TR (4)', mj.castle === 4, mj.castle);
    check('water occupies BL (1)', mj.water === 1, mj.water);
    check('grass base stays full (15)', mj.grass === 15, mj.grass);

    // 5) 对角保护：在只有 BR(2) 的 dirt 上直接画 TL → 会变成对角 10，应跳过并提示
    await b.eval(`__editor.selectMaterial('dirt'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    await clickQ(6, 6);
    check('diagonal add rejected (pat stays 2)', (await patOf('dirt', 3, 3)) === 2, await patOf('dirt', 3, 3));
    check('diagonal toast shown', /对角/.test(await b.eval(`document.getElementById('toast').textContent`)), await b.eval(`document.getElementById('toast').textContent`));

    // 6) 橡皮擦单 ¼ 格
    await b.eval(`__editor.selectMaterial('castle'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    await clickQ(7, 6, true);  // 右键擦 castle TR → 0
    check('eraser removes single ¼ quad', (await patOf('castle', 3, 3)) === 0, await patOf('castle', 3, 3));

    // 7) 油漆桶（¼ 格连通）：水层点草地 → 把连通草地换成水
    await b.eval(`__editor.selectMaterial('water'); __editor.setTool('bucket');`);
    await clickQ(12, 12);
    const bucketInfo = await b.eval(`(function(){ const d=__editor.doc; const l=d.stack.find(x=>x.name==='water'); let n=0; for(let i=0;i<l.pat.length;i++) if(l.pat[i]===15) n++; return JSON.stringify({waterFullCells:n, toast:document.getElementById('toast').textContent}); })()`);
    log('C7) bucket water:', bucketInfo);
    check('bucket fills connected ground quads with water', JSON.parse(bucketInfo).waterFullCells > 50, bucketInfo);

    // 8) 导出：无对角图案、gid 全部有效、往返一致
    const exp = await b.eval(`(async function(){
      const app=__editor, d=app.doc, db=app.db, DOC=ME.DOC;
      let diag=0;
      for (const l of d.stack) { if (l.kind!=='tile') continue; for (let i=0;i<l.pat.length;i++) if (l.origGid[i]===DOC.MOD && (l.pat[i]===5||l.pat[i]===10)) diag++; }
      const tmj = await app.buildTmj();
      let invalidGid=0;
      for (const l of tmj.layers) { if (l.type!=='tilelayer') continue; const gids = await DOC.decodeLayer(l); for (let i=0;i<gids.length;i++){ const g=gids[i]&0x0fffffff; if(g && !db.tileFromGid(g, d)) invalidGid++; } }
      const doc2 = await DOC.importTmj(tmj, {name:'quad_rt', path:null}, db);
      let patDiff=0;
      for (let li=0; li<d.stack.length; li++) {
        const a=d.stack[li], b2=doc2.stack[li];
        if (a.kind!=='tile' || !b2 || b2.kind!=='tile') continue;
        for (let i=0;i<a.pat.length;i++) { const gid = await DOC.exportCellGid(d, db, a, i); if (!gid) continue; const t = db.tileFromGid(gid, d); if (t) { const p = db.transformMask(t.tile.mask, t.flags); if (p !== b2.pat[i]) patDiff++; } }
      }
      return JSON.stringify({diag, invalidGid, patDiff});
    })()`);
    log('C8) export integrity:', exp);
    const ej = JSON.parse(exp);
    check('no diagonal patterns in modified cells', ej.diag === 0);
    check('all exported gids valid', ej.invalidGid === 0);
    check('export → import pat roundtrip exact', ej.patDiff === 0, ej.patDiff);

    await sleep(100);
    await b.screenshot(path.join(OUT, '52-quad-editor.png'));

    // 9) 撤销 / 重做
    const undoOk = await b.eval(`(function(){ const app=__editor, d=app.doc; const w=()=>d.stack.find(x=>x.name==='water'); const before=w().pat[0]; app.undo(); const mid=w().pat[0]; app.redo(); return before===w().pat[0] && mid!==before; })()`);
    check('undo / redo restores ¼ table', undoOk);

    const errs = b.consoleErrors();
    log('console errors:', errs.length ? errs.join('\n') : 'none');
    if (errs.length) fails++;
    log(fails ? 'FAILED: ' + fails : 'ALL PASS');
    if (fails) process.exitCode = 1;
  } catch (e) {
    console.error('TEST FAIL', e);
    try { await b.screenshot(path.join(OUT, 'err10.png')); } catch (e2) { /* ignore */ }
    console.log('console errors:', b.consoleErrors().join('\n'));
    process.exitCode = 1;
  } finally { await b.close(); }
})();
