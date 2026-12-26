// dev/_maptool/test10.js — 双表（整格表+¼格表）/ 低倍率黑线 / 密道树叶叠层 / 偏移格模式与互转 / 残缺瓦片检查
'use strict';
const path = require('path');
const { launch, sleep } = require('./cdp');
const OUT = path.join(__dirname, 'shots');
const BASE = process.env.ME_BASE || 'http://127.0.0.1:8099';
const ASSETS = process.env.ME_ASSETS || '../florr2/assets';

(async () => {
  const b = await launch({ width: 1600, height: 950, port: 9494 });
  const log = (...a) => console.log(...a);
  try {
    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)');
    await b.eval(`__editor.loadDb(${JSON.stringify(ASSETS)})`);
    await b.waitFor('!!window.__editor.db && window.__editor.meta', 30000);

    // ===== A) 低倍率黑线检查：garden fit zoom（合成画布），采样地图区域内是否有深色背景像素 =====
    await b.eval(`__editor.openMap('static/maps/garden.tmj','garden')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='garden') && document.getElementById('busy').classList.contains('hidden')`, 30000);
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; R.fit(d); __editor.state.showObjects=false; __editor.state.showLabels=false; __editor.state.showGrid=false; __editor.requestRender(); })()`);
    await sleep(500);
    const seam = await b.eval(`(function(){
      const R=ME.Render, cv=R.canvas, d=__editor.doc, v=R.view, z=v.zoom;
      const ctx=cv.getContext('2d'); const dpr=cv.width/cv.clientWidth;
      const mw=d.width*d.tilewidth, mh=d.height*d.tileheight;
      const x0=Math.ceil((0-v.x)*z*dpr)+2, y0=Math.ceil((0-v.y)*z*dpr)+2, x1=Math.floor((mw-v.x)*z*dpr)-2, y1=Math.floor((mh-v.y)*z*dpr)-2;
      const img=ctx.getImageData(x0,y0,x1-x0,y1-y0).data; let dark=0, tot=0;
      for(let i=0;i<img.length;i+=4){ tot++; const r=img[i],g=img[i+1],bl=img[i+2]; if((Math.abs(r-23)<=8&&Math.abs(g-27)<=8&&Math.abs(bl-34)<=8)||(Math.abs(r-12)<=6&&Math.abs(g-14)<=6&&Math.abs(bl-18)<=6)) dark++; }
      return JSON.stringify({zoom:+z.toFixed(4), tilePx:+(d.tilewidth*z).toFixed(2), region:[x1-x0,y1-y0], total:tot, darkPixels:dark, darkRatio:+(dark/tot).toFixed(5)});
    })()`);
    log('A) fit-zoom seam check (expect darkPixels 0):', seam);
    await b.screenshot(path.join(OUT, '51-garden-fit-noseam.png'));
    await b.eval(`(function(){ __editor.state.showObjects=true; __editor.state.showLabels=true; __editor.state.showGrid=true; __editor.requestRender(); })()`);

    // ===== B) 双表一致性 & 密道树叶 = 叠层（不挖掉下方墙体） =====
    const bres = await b.eval(`(function(){
      const app=__editor, d=app.doc, db=app.db, DOC=ME.DOC, W=d.width;
      const dirt=d.stack.find(l=>l.name==='dirt'), castle=d.stack.find(l=>l.name==='castle'), foliage=d.stack.find(l=>l.name==='shortcut');
      // 1) 未改动时：每个墙体层 pat == 原瓦片实际图案（抽查 2000 格）
      let patBad=0, checked=0;
      for (let i=0;i<dirt.grid.length;i+=7) { const og=dirt.origGid[i]; if(og===DOC.MOD||!og) continue; const t=db.tileFromGid(og, d.firstgid); if(!t) continue; checked++; if (dirt.pat[i]!==db.transformMask(t.tile.mask,t.flags)) patBad++; }
      // 2) 选密道树叶（shortcut 层）：role/erode
      const fm=db.materials.get('foliage');
      // 找一个 provider=castle 的格子，用树叶画笔点它 → 城堡不能被挖掉
      let spot=null; for(let ty=5;ty<d.height-5&&!spot;ty++) for(let tx=5;tx<d.width-5;tx++){ if(DOC.tileProvider(d,tx,ty).key==='castle'){ spot={tx,ty}; break; } }
      app.beginAction();
      const cells = DOC.paintMaterial(d, db, foliage, spot.tx, spot.ty, 0);
      app.commitAction();
      return JSON.stringify({patChecked:checked, patBad, foliageRole:fm.role, foliageErode:fm.erode, spot,
        castleGridStill: castle.grid[spot.ty*W+spot.tx], foliageGridNow: foliage.grid[spot.ty*W+spot.tx],
        provider: DOC.tileProvider(d, spot.tx, spot.ty).key, changedCells: cells?cells.length:0,
        shortcutAboveCastle: d.stack.indexOf(foliage) > d.stack.indexOf(castle)});
    })()`);
    log('B) two-table & foliage overlay:', bres);
    await b.eval(`__editor.undo()`);

    // ===== C) 新图：偏移格模式 =====
    await b.eval(`(function(){ __editor.doc.dirty=false; document.getElementById('btnOpen').click(); document.getElementById('newName').value='offset_test'; document.getElementById('newW').value='10'; document.getElementById('newH').value='8'; document.getElementById('btnCreate').click(); })()`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='offset_test') && document.getElementById('busy').classList.contains('hidden') && document.getElementById('startOverlay').classList.contains('hidden')`, 20000);
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; R.view.zoom=0.13; R.view.x=(d.width*d.tilewidth - R.cssSize().w/0.13)/2; R.view.y=(d.height*d.tileheight - R.cssSize().h/0.13)/2; __editor.requestRender(); })()`);
    await sleep(250);
    await b.eval(`window.__tp = function(tx,ty){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(), d=__editor.doc; const s=R.worldToScreen((tx+0.5)*d.tilewidth,(ty+0.5)*d.tileheight); return {x:r.left+s.x, y:r.top+s.y}; };`);
    await b.eval(`window.__op = function(cx,cy){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(), d=__editor.doc; const s=R.worldToScreen(cx*d.tilewidth, cy*d.tileheight); return {x:r.left+s.x, y:r.top+s.y}; };`);
    async function clickTile(tx, ty) { const p = await b.eval(`window.__tp(${tx},${ty})`); await b.mouse('mouseMoved', p.x, p.y, {}); await b.mouse('mousePressed', p.x, p.y, { buttons: 1 }); await b.mouse('mouseReleased', p.x, p.y, { buttons: 0 }); await sleep(35); }
    async function clickOffset(cx, cy, right) { const p = await b.eval(`window.__op(${cx},${cy})`); const btn = right ? 'right' : 'left'; await b.mouse('mouseMoved', p.x, p.y, {}); await b.mouse('mousePressed', p.x, p.y, { button: btn, buttons: right ? 2 : 1 }); await b.mouse('mouseReleased', p.x, p.y, { button: btn, buttons: 0 }); await sleep(40); }
    const patOf = (name, tx, ty) => b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name===${JSON.stringify(name)}); return l.pat[${ty}*d.width+${tx}]; })()`);
    const gridOf = (name, tx, ty) => b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name===${JSON.stringify(name)}); return l.grid[${ty}*d.width+${tx}]; })()`);
    const tileAt = (name, tx, ty) => b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name===${JSON.stringify(name)}); const t=ME.DOC.layerTileAt(d, __editor.db, l, ${tx}, ${ty}); return t ? __editor.db.tilesById.get(t.tileId).name + (t.flags?'#'+t.flags:'') : 'null'; })()`);

    // 1) 地面（草地）油漆桶点一下 → 整图草地；再选泥土（墙体），切到偏移格模式
    await b.eval(`__editor.selectMaterial('grass'); __editor.setTool('bucket');`);
    await clickTile(1, 1);
    await b.eval(`__editor.selectMaterial('dirt'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    // 真实点击「偏移格」chip
    const chip = await b.eval(`(function(){ const r=document.querySelector('#brushBar [data-edit="offset"]').getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2}; })()`);
    await b.mouse('mousePressed', chip.x, chip.y, { buttons: 1 }); await b.mouse('mouseReleased', chip.x, chip.y, { buttons: 0 });
    await sleep(120);
    log('C1) after offset chip: editMode=', await b.eval(`__editor.doc.editMode`), 'active=', await b.eval(`__editor.getActiveTileLayer().name`), 'tool=', await b.eval(`__editor.state.tool`));

    // 2) 画偏移格 (3,3)：四周 4 个瓦片各得 1 个象限
    await clickOffset(3, 3);
    log('C2) paint offset(3,3): dirt pats (2,2)=', await patOf('dirt', 2, 2), '(3,2)=', await patOf('dirt', 3, 2), '(2,3)=', await patOf('dirt', 2, 3), '(3,3)=', await patOf('dirt', 3, 3),
      '| grids:', await gridOf('dirt', 2, 2), await gridOf('dirt', 3, 2), await gridOf('dirt', 2, 3), await gridOf('dirt', 3, 3),
      '| tiles: (2,2)=', await tileAt('dirt', 2, 2), '(3,2)=', await tileAt('dirt', 3, 2), '(2,3)=', await tileAt('dirt', 2, 3), '(3,3)=', await tileAt('dirt', 3, 3));
    // 3) 对角拒绝（加）：画偏移格 (4,4) 会让瓦片 (3,3) 变成 TL+BR 对角（8|2=10）→ 整格跳过
    await clickOffset(4, 4);
    log('C3) diagonal add guard: pat(3,3)=', await patOf('dirt', 3, 3), '(expect 8) pat(4,3)=', await patOf('dirt', 4, 3), '(expect 0) pat(4,4)=', await patOf('dirt', 4, 4), '(expect 0) | toast=', await b.eval(`document.getElementById('toast').textContent`));
    // 4) 再画偏移格 (4,3)：与 (3,3) 共边 → (3,3) 变上半格 12
    await clickOffset(4, 3);
    log('C4) paint offset(4,3): dirt pats (3,3)=', await patOf('dirt', 3, 3), '(3,2)=', await patOf('dirt', 3, 2), '(4,2)=', await patOf('dirt', 4, 2), '(4,3)=', await patOf('dirt', 4, 3), '| tiles: (3,3)=', await tileAt('dirt', 3, 3), '(3,2)=', await tileAt('dirt', 3, 2));
    // 5) 画偏移格 (4,4)：给 (3,3) 加 BR → 14（三格，允许）；(4,3) 加 BL → 9
    await clickOffset(4, 4);
    log('C5) paint offset(4,4): dirt pats (3,3)=', await patOf('dirt', 3, 3), '(expect 14) (4,3)=', await patOf('dirt', 4, 3), '(expect 9) (3,4)=', await patOf('dirt', 3, 4), '(expect 4) (4,4)=', await patOf('dirt', 4, 4), '(expect 8)');
    // 6) 对角拒绝（擦）：擦偏移格 (4,3) 会让 (3,3) 变成 14&~4=10 对角 → 整格跳过
    await clickOffset(4, 3, true);
    log('C6) diagonal erase guard: pat(3,3)=', await patOf('dirt', 3, 3), '(expect 14) (4,3)=', await patOf('dirt', 4, 3), '(expect 9) | toast=', await b.eval(`document.getElementById('toast').textContent`));
    await sleep(100);
    await b.screenshot(path.join(OUT, '52-offset-painted.png'));
    // 7) 正常擦除：先擦 (4,4)，再擦 (4,3) → 只剩 (3,3) 的 TL 象限
    await clickOffset(4, 4, true);
    await clickOffset(4, 3, true);
    log('C7) erase (4,4)+(4,3): dirt pats (3,3)=', await patOf('dirt', 3, 3), '(expect 8) (3,2)=', await patOf('dirt', 3, 2), '(expect 1) (4,2)=', await patOf('dirt', 4, 2), '(expect 0) (4,3)=', await patOf('dirt', 4, 3), '(expect 0) (3,4)=', await patOf('dirt', 3, 4), '(expect 0)');

    // 8) 切回整格模式：整格表 = ¼ 表非空（2×2 的 4 个单角格）；改过的格按整格表重新侵蚀
    await b.eval(`__editor.setEditMode('tile')`);
    log('C8) back to tile: editMode=', await b.eval(`__editor.doc.editMode`), '| dirt grids (2,2)=', await gridOf('dirt', 2, 2), '(3,2)=', await gridOf('dirt', 3, 2), '(2,3)=', await gridOf('dirt', 2, 3), '(3,3)=', await gridOf('dirt', 3, 3), '(4,3)=', await gridOf('dirt', 4, 3),
      '| pats (2,2)=', await patOf('dirt', 2, 2), '(3,2)=', await patOf('dirt', 3, 2), '(2,3)=', await patOf('dirt', 2, 3), '(3,3)=', await patOf('dirt', 3, 3), '| tiles: (3,3)=', await tileAt('dirt', 3, 3), '(2,2)=', await tileAt('dirt', 2, 2));

    // ===== D) 整格 → 偏移 → 整格 往返（新图实心墙）=====
    const rt = await b.eval(`(async function(){
      const app=__editor, DOC=ME.DOC, db=app.db;
      const snap = async () => { const tmj = await app.buildTmj(); const out={}; for (const l of tmj.layers) { if (l.type!=='tilelayer') continue; const bytes=DOC.b64ToBytes(l.data); const raw=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); const v=new DataView(raw.buffer); const a=[]; for(let i=0;i<v.byteLength/4;i++) a.push(v.getUint32(i*4,true)); out[l.name]=a; } return out; };
      // 先切回整格并撤销到只有整图草地
      while (app.canUndo()) app.undo();
      app.setEditMode('tile');
      app.setTool('bucket'); app.selectMaterial('grass'); app.bucketAt({x:2.5*512,y:2.5*512});
      app.setTool('brush'); app.selectMaterial('dirt');
      // 整格画一块 3×3 泥土墙
      for (let ty=2;ty<=4;ty++) for (let tx=2;tx<=4;tx++) DOC.paintMaterial(app.doc, db, app.doc.stack.find(l=>l.name==='dirt'), tx, ty, 0);
      const a = await snap();
      app.setEditMode('offset');
      app.setEditMode('tile');
      const c = await snap();
      let diff=0; for (const k in a) for (let i=0;i<a[k].length;i++) if (a[k][i]!==c[k][i]) diff++;
      // 对角线检查：所有改过格的 pat 都不能是 5/10
      let diag=0; for (const l of app.doc.stack) { if (l.kind!=='tile') continue; for (let i=0;i<l.pat.length;i++) { if (l.origGid[i]===DOC.MOD && (l.pat[i]===5||l.pat[i]===10)) diag++; } }
      return JSON.stringify({roundTripDiff:diff, diagPatterns:diag, dirtGrid:Array.from(app.doc.stack.find(l=>l.name==='dirt').grid).reduce((x,y)=>x+y,0)});
    })()`);
    log('D) tile→offset→tile roundtrip (expect diff 0):', rt);

    // ===== E) 整格模式下编辑 garden（涂墙/抠地面/油漆桶）后：无残缺瓦片（无对角、导出 gid 全部有效）=====
    const eres = await b.eval(`(async function(){
      const app=__editor, DOC=ME.DOC, db=app.db;
      app.doc.dirty=false;
      await app.openMap('static/maps/garden.tmj','garden');
      while(!app.doc || app.doc.name!=='garden') await new Promise(r=>setTimeout(r,50));
      const d=app.doc; const grass=d.stack.find(l=>l.name==='grass'), castle=d.stack.find(l=>l.name==='castle'), water=d.stack.find(l=>l.name==='water');
      app.beginAction();
      // 抠一块地面（3×3）+ 补一块城堡墙 + 水桶替换一块
      for (let ty=10;ty<=12;ty++) for (let tx=10;tx<=12;tx++) DOC.paintMaterial(d, db, grass, tx, ty, 0);
      for (let ty=20;ty<=22;ty++) for (let tx=20;tx<=22;tx++) DOC.paintMaterial(d, db, castle, tx, ty, 0);
      DOC.bucketFill(d, db, water, 40, 40, {pickVariant:()=>0});
      app.commitAction();
      let diag=0, mod=0, badPick=0;
      for (const l of d.stack) { if (l.kind!=='tile') continue; const mat=db.materials.get(l.mat); for (let i=0;i<l.pat.length;i++) { if (l.origGid[i]!==DOC.MOD) continue; mod++; if (l.pat[i]===5||l.pat[i]===10) diag++; if (l.pat[i] && !db.resolve(l.mat, l.pat[i], l.varTile[i])) badPick++; } }
      const tmj = await app.buildTmj();
      let invalidGid=0;
      for (const l of tmj.layers) { if (l.type!=='tilelayer') continue; const bytes=DOC.b64ToBytes(l.data); const raw=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); const v=new DataView(raw.buffer); for(let i=0;i<v.byteLength/4;i++){ const g=v.getUint32(i*4,true)&0x0fffffff; if(g && !db.tileFromGid(g, d.firstgid)) invalidGid++; } }
      return JSON.stringify({modCells:mod, diagPatterns:diag, badPick, invalidGid});
    })()`);
    log('E) after garden edits (expect diag 0, invalidGid 0):', eres);

    const errs = b.consoleErrors();
    log('console errors:', errs.length ? errs.join('\n') : 'none');
  } catch (e) {
    console.error('TEST FAIL', e);
    try { await b.screenshot(path.join(OUT, 'err10.png')); } catch (e2) { /* ignore */ }
    console.log('console errors:', b.consoleErrors().join('\n'));
    process.exitCode = 1;
  } finally { await b.close(); }
})();
