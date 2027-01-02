// test/test10.js — 偏移格编辑模型（1 瓦片大小、偏移半格）/ 墙-陆与多墙体象限接壤 / 对角保护 / 对象自由坐标 / 导出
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
    await b.send('Network.enable');
    await b.send('Network.enable');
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

    // ===== B) 模型 / UI / 材质汉化 / 完整材质过滤 =====
    const bres = await b.eval(`(function(){
      const app=__editor, d=app.doc, db=app.db, DOC=ME.DOC;
      const dirt=d.stack.find(l=>l.name==='dirt');
      let patBad=0, checked=0;
      for (let i=0;i<dirt.pat.length;i+=11) { const og=dirt.origGid[i]; if(og===DOC.MOD||!og) continue; const t=db.tileFromGid(og, d); if(!t) continue; checked++; if (dirt.pat[i]!==db.transformMask(t.tile.mask,t.flags)) patBad++; }
      let gridBad=0;
      for (const l of d.stack) { if (l.kind!=='tile') continue; for (let i=0;i<l.pat.length;i++) if ((l.grid[i]?1:0)!==(l.pat[i]?1:0)) gridBad++; }
      const pal=[...document.querySelectorAll('#matPalette .mat-item')].map(b=>b.dataset.mat);
      const fragmentInPal = pal.filter(k => { const m=db.materials.get(k); return !m || m.fragment; });
      const needPal = ['desert','grass2','shipwreck_mahogany','shipwreck_weathered','foliage','vine','seaweed','vent','root','tumbleweed'];
      const missingPal = needPal.filter(k => !pal.includes(k));
      const fragFlags = ['shipwreck_rim_sweep','shipwreck_rim_bow','ant_hell_shelf','hel_welt','shipwreck_breach'].map(k => (db.materials.get(k)||{}).fragment);
      const labels = ['savana','savana_wall','gobi','gobi_wall','grass','shipwreck_rim_sweep'].map(k => k+'='+db.materials.get(k).label);
      const badLabel = ['savana','savana_wall','gobi','gobi_wall','grass'].filter(k => !/[\u4e00-\u9fff]/.test(db.materials.get(k).label));
      return JSON.stringify({
        hasEditMode: 'editMode' in d,
        editChips: document.querySelectorAll('[data-edit]').length,
        hasSnapBox: !!document.getElementById('tgSnap'),
        brushSizes: [...document.querySelectorAll('#brushBar [data-size]')].map(b=>b.dataset.size).join(','),
        patChecked: checked, patBad, gridBad,
        palCount: pal.length, fragmentInPal: fragmentInPal.join(','), missingPal: missingPal.join(','), fragFlags,
        labels, badLabel: badLabel.join(','),
        complete: { desert: db.materials.get('desert').complete, grass2: db.materials.get('grass2').complete, mahogany: db.materials.get('shipwreck_mahogany').complete, grass: db.materials.get('grass').complete, castle: db.materials.get('castle').complete },
      });
    })()`);
    const bj = JSON.parse(bres);
    log('B) model / UI / i18n / palette:', bres);
    check('doc has no editMode', bj.hasEditMode === false);
    check('no edit-mode chips in UI', bj.editChips === 0);
    check('snap checkbox removed', bj.hasSnapBox === false);
    check('brush sizes are offset cells 1,2,3,5', bj.brushSizes === '1,2,3,5', bj.brushSizes);
    check('imported pat matches actual tile mask', bj.patBad === 0, bj.patChecked + ' checked');
    check('grid derived from pat', bj.gridBad === 0);
    check('material palette hides fragments only', bj.palCount > 20 && bj.fragmentInPal === '', bj.palCount + ' / ' + bj.fragmentInPal);
    check('complete grounds & shortcut overlays are in palette', bj.missingPal === '', bj.missingPal);
    check('local materials translated from assets i18n', bj.badLabel === '', bj.labels.join(' '));
    check('complete grounds flagged complete', bj.complete.desert === true && bj.complete.grass2 === true && bj.complete.mahogany === true && bj.complete.grass === true && bj.complete.castle === true, JSON.stringify(bj.complete));
    check('rim/shelf/welt/breach fragments flagged', bj.fragFlags.every(Boolean), JSON.stringify(bj.fragFlags));

    // ===== C) 新图：偏移格编辑（真实鼠标点击） =====
    await b.eval(`(function(){ __editor.doc.dirty=false; document.getElementById('btnOpen').click(); document.getElementById('newName').value='offset_test'; document.getElementById('newW').value='10'; document.getElementById('newH').value='8'; document.getElementById('btnCreate').click(); })()`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='offset_test') && document.getElementById('busy').classList.contains('hidden') && document.getElementById('startOverlay').classList.contains('hidden')`, 20000);
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; R.fit(d); __editor.requestRender(); })()`);
    await sleep(250);
    await b.eval(`window.__cp = function(cx,cy){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(), d=__editor.doc; const s=R.worldToScreen(cx*d.tilewidth, cy*d.tileheight); return {x:r.left+s.x, y:r.top+s.y}; };`);
    async function clickCell(cx, cy, right) {
      const p = await b.eval(`window.__cp(${cx},${cy})`);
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
    await clickCell(3, 3);
    check('bucket grass clears initial wall', (await patOf('dirt', 3, 3)) === 0 && (await patOf('grass', 3, 3)) === 15, 'dirt=' + await patOf('dirt', 3, 3));

    // 2) 泥土墙：偏移格 (3,3) → 覆盖 (3,3)TL/(2,3)TR/(2,2)BR/(3,2)BL 各一个象限
    await b.eval(`__editor.selectMaterial('dirt'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    await clickCell(3, 3);
    const q1 = await b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name==='dirt'); return [l.pat[3*10+3], l.pat[3*10+2], l.pat[2*10+2], l.pat[2*10+3]].join(','); })()`);
    check('offset cell paints 4 surrounding quadrants (TL/TR/BR/BL)', q1 === '8,4,2,1', q1);
    // 相邻偏移格 (4,3) → (3,3) 变上半格 12
    await clickCell(4, 3);
    check('adjacent offset cell → half tile (12)', (await patOf('dirt', 3, 3)) === 12, await patOf('dirt', 3, 3));
    await clickCell(4, 4);  // (3,3) 加 BR → 14
    check('offset cell adds BR → 14', (await patOf('dirt', 3, 3)) === 14, await patOf('dirt', 3, 3));
    await clickCell(3, 4);  // (3,3) 加 BL → 15
    check('four offset cells complete tile → 15', (await patOf('dirt', 3, 3)) === 15, await patOf('dirt', 3, 3));

    // 3) 地面草地抠掉偏移格 (3,3) → 墙-陆 偏移格接壤（4 个象限被清）
    await b.eval(`__editor.selectMaterial('grass'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    await clickCell(3, 3);
    check('ground offset cell carves only its 4 quadrants', (await patOf('dirt', 3, 3)) === 7 && (await patOf('dirt', 2, 2)) === 0, (await patOf('dirt', 3, 3)) + ',' + (await patOf('dirt', 2, 2)));
    check('wall resolves to 3-quadrant tile', /dirt_tri/.test(await tileAt('dirt', 3, 3)), await tileAt('dirt', 3, 3));

    // 4) 同格不同种墙体接壤：castle 偏移格 (4,3) 占 (3,3) TR，water 偏移格 (3,4) 占 (3,3) BL，dirt 剩 BR → 四材质同格
    await b.eval(`__editor.selectMaterial('castle'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    await clickCell(4, 3);
    await b.eval(`__editor.selectMaterial('water'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    await clickCell(3, 4);
    const mix = await b.eval(`(function(){ const d=__editor.doc, W=d.width, ci=3*W+3; const out={}; for(const l of d.stack){ if(l.kind==='tile') out[l.name]=l.pat[ci]; } return JSON.stringify(out); })()`);
    log('C4) four-way junction pats:', mix);
    const mj = JSON.parse(mix);
    check('dirt keeps only BR (2)', mj.dirt === 2, mj.dirt);
    check('castle occupies TR (4)', mj.castle === 4, mj.castle);
    check('water occupies BL (1)', mj.water === 1, mj.water);
    check('grass base stays full (15)', mj.grass === 15, mj.grass);

    // 5) 对角保护：dirt 在 (3,3) 只有 BR(2)，画偏移格 (3,3) 会给 (3,3) 加 TL → 10 对角，整格跳过并提示
    await b.eval(`__editor.selectMaterial('dirt'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    const beforeDiag = await b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name==='dirt'); return l.pat[3*d.width+3]+','+l.pat[2*d.width+2]; })()`);
    await clickCell(3, 3);
    const afterDiag = await b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name==='dirt'); return l.pat[3*d.width+3]+','+l.pat[2*d.width+2]; })()`);
    check('diagonal offset paint rejected atomically', beforeDiag === afterDiag && (await patOf('dirt', 3, 3)) === 2, afterDiag);
    check('diagonal toast shown', /对角/.test(await b.eval(`document.getElementById('toast').textContent`)), await b.eval(`document.getElementById('toast').textContent`));

    // 6) 橡皮擦偏移格：擦 castle (4,3) → (3,3) TR 清零
    await b.eval(`__editor.selectMaterial('castle'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    await clickCell(4, 3, true);
    check('eraser removes offset cell quadrants', (await patOf('castle', 3, 3)) === 0, await patOf('castle', 3, 3));

    // 7) 地图边界偏移格（不足一格）：(0,0) 只有 (0,0) 的 TL 象限
    const corner = await b.eval(`(function(){ const app=__editor, d=app.doc, db=app.db, DOC=ME.DOC; app.selectMaterial('castle'); const c=d.stack.find(l=>l.mat==='castle'); const r=DOC.paintOffsetCell(d, db, c, 0, 0, 1, 0, null, {tx:0,ty:0}); return r+'|'+c.pat[0]+','+c.pat[1]+','+c.pat[d.width]+','+c.pat[d.width+1]; })()`);
    check('border offset cell edits partial (only in-map quadrant)', corner === 'ok|8,0,0,0', corner);

    // 8) 油漆桶（¼ 格连通）：水层点草地 → 连通草地换成水
    await b.eval(`__editor.selectMaterial('water'); __editor.setTool('bucket');`);
    await clickCell(6, 6);
    const bucketInfo = await b.eval(`(function(){ const d=__editor.doc; const l=d.stack.find(x=>x.name==='water'); let n=0; for(let i=0;i<l.pat.length;i++) if(l.pat[i]===15) n++; return JSON.stringify({waterFullCells:n, toast:document.getElementById('toast').textContent}); })()`);
    log('C8) bucket water:', bucketInfo);
    check('bucket fills connected ground quads with water', JSON.parse(bucketInfo).waterFullCells > 50, bucketInfo);

    // 9) 对象不再自动对齐格点：矩形对象 / 传送门点 / 装饰放置都是自由 1px 坐标
    const free = await b.eval(`(function(){
      const app=__editor, d=app.doc;
      app.finishCreateRect('checkpoint', { x0: 333.2, y0: 471.6, x1: 777.8, y1: 905.1 }, { x: 500, y: 600 });
      const cp = d.stack.find(l=>l.name==='checkpoints').objects.slice(-1)[0];
      app.finishCreatePoint('warp', { x: 1234.6, y: 876.4 }, {});
      const wp = d.stack.find(l=>l.name==='warps').objects.slice(-1)[0];
      return JSON.stringify({ cp: [cp.x, cp.y, cp.width, cp.height], wp: [wp.x, wp.y] });
    })()`);
    log('C9) free object coords:', free);
    const fj = JSON.parse(free);
    check('checkpoint rect uses free pixel coords (no grid snap)', fj.cp[0] === 333 && fj.cp[1] === 472 && fj.cp[2] === 445 && fj.cp[3] === 433, fj.cp.join(','));
    check('warp point uses free pixel coords (no tile-center snap)', fj.wp[0] === 1235 && fj.wp[1] === 876, fj.wp.join(','));

    // 10) 导出：无对角图案、gid 全部有效、往返一致
    const exp = await b.eval(`(async function(){
      const app=__editor, d=app.doc, db=app.db, DOC=ME.DOC;
      let diag=0;
      for (const l of d.stack) { if (l.kind!=='tile') continue; for (let i=0;i<l.pat.length;i++) if (l.origGid[i]===DOC.MOD && (l.pat[i]===5||l.pat[i]===10)) diag++; }
      const tmj = await app.buildTmj();
      let invalidGid=0;
      for (const l of tmj.layers) { if (l.type!=='tilelayer') continue; const gids = await DOC.decodeLayer(l); for (let i=0;i<gids.length;i++){ const g=gids[i]&0x0fffffff; if(g && !db.tileFromGid(g, d)) invalidGid++; } }
      const doc2 = await DOC.importTmj(tmj, {name:'offset_rt', path:null}, db);
      let patDiff=0;
      for (let li=0; li<d.stack.length; li++) {
        const a=d.stack[li], b2=doc2.stack[li];
        if (a.kind!=='tile' || !b2 || b2.kind!=='tile') continue;
        for (let i=0;i<a.pat.length;i++) { const gid = await DOC.exportCellGid(d, db, a, i); if (!gid) continue; const t = db.tileFromGid(gid, d); if (t) { const p = db.transformMask(t.tile.mask, t.flags); if (p !== b2.pat[i]) patDiff++; } }
      }
      return JSON.stringify({diag, invalidGid, patDiff});
    })()`);
    log('C10) export integrity:', exp);
    const ej = JSON.parse(exp);
    check('no diagonal patterns in modified cells', ej.diag === 0);
    check('all exported gids valid', ej.invalidGid === 0);
    check('export → import pat roundtrip exact', ej.patDiff === 0, ej.patDiff);

    await sleep(100);
    await b.screenshot(path.join(OUT, '52-offset-editor.png'));

    // 11) 撤销 / 重做
    const undoOk = await b.eval(`(function(){ const app=__editor, d=app.doc; const w=()=>d.stack.find(x=>x.name==='water'); const sum=()=>{ const l=w(); let n=0; for(let i=0;i<l.pat.length;i++) if(l.pat[i]) n++; return n; }; const before=sum(); app.undo(); app.undo(); app.undo(); const mid=sum(); app.redo(); app.redo(); app.redo(); return before===sum() && mid<before && before>50; })()`);
    check('undo / redo restores ¼ table', undoOk);

    const errs = b.consoleErrors();
    const nf = b.events.filter(e => e.method === 'Network.responseReceived' && e.params.response.status >= 400).map(e => e.params.response.status + ' ' + e.params.response.url);
    if (nf.length) log('404s:', nf.join('\n'));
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
