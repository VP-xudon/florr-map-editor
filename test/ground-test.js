// test/ground-test.js — 不同种地面接壤：沙地(desert)/苔草(grass2) 等半格图案地面与整格地面（草地/海地）衔接
// 覆盖：单点/笔刷 2×2/拖拽批量的半格锯齿吸附、草地盖回沙地出现偏移格形状缺口、海洋与沙地互盖、导出往返
'use strict';
const path = require('path');
const { launch, sleep } = require('./cdp');
const OUT = path.join(__dirname, 'shots');
const BASE = process.env.ME_BASE || 'http://127.0.0.1:8099';
const ASSETS = process.env.ME_ASSETS || '../florr2/assets';

(async () => {
  const b = await launch({ width: 1400, height: 900, port: 9570 });
  const log = (...a) => console.log(...a);
  let fails = 0;
  const check = (name, ok, detail) => { log((ok ? '  ✓ ' : '  ✗ ') + name + (detail !== undefined ? '  [' + detail + ']' : '')); if (!ok) fails++; };
  try {
    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)');
    await b.eval(`__editor.loadDb(${JSON.stringify(ASSETS)})`);
    await b.waitFor('!!window.__editor.db && window.__editor.meta', 120000, 400);

    // ===== A) garden：沙地(desert, 半格图案 3/6/9/12/15) 画在草地(grass, 只有整格 15) 上 =====
    await b.eval(`__editor.openMap('static/maps/garden.tmj','garden')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='garden') && document.getElementById('busy').classList.contains('hidden')`, 60000);
    const g = await b.eval(`(function(){
      const app=__editor, db=app.db, d=app.doc, DOC=ME.DOC;
      const sand=d.stack.find(l=>l.mat==='desert'), grass=d.stack.find(l=>l.mat==='grass');
      const P=(l,x,y)=>l.pat[y*d.width+x];
      const tileAt=(l,x,y)=>{ const t=DOC.layerTileAt(d,db,l,x,y); return t?db.tilesById.get(t.tileId).name:null; };
      const out={};
      // 1) 单点偏移格 (41,31)：覆盖 (41,31)TL/(40,31)TR/(40,30)BR/(41,30)BL → 单角补成上下半格
      DOC.paintOffsetCells(d, db, sand, [[41,31]], 1, 0, null, {tx:41,ty:31});
      out.one = [P(sand,40,30),P(sand,41,30),P(sand,40,31),P(sand,41,31)].join(',');
      out.oneTiles = [tileAt(sand,40,30),tileAt(sand,40,31)].join('|');
      // 2) 相邻偏移格 (42,31) → 连成 3 格宽的半格带（上排 12 上半格 / 下排 3 下半格）
      DOC.paintOffsetCells(d, db, sand, [[42,31]], 1, 0, null, {tx:42,ty:31});
      out.band = [40,41,42].map(x=>P(sand,x,30)+'/'+P(sand,x,31)).join(' ');
      // 3) 2×2 偏移格笔刷（4 个偏移格一批）：中间格填满 15，四周半格
      DOC.paintOffsetCells(d, db, sand, [[46,31],[47,31],[46,32],[47,32]], 1, 0, null, {tx:46,ty:31});
      out.brush2 = [45,46,47].map(x=>P(sand,x,30)+'/'+P(sand,x,31)+'/'+P(sand,x,32)).join(' ');
      // 4) 草地(整格材质) 盖回沙地 (41,31)：沙地被修成半格，草地在偏移格 4 个象限露出
      DOC.paintOffsetCells(d, db, grass, [[41,31]], 1, 0, null, {tx:41,ty:31});
      out.afterGrass = [P(sand,40,30),P(sand,41,30),P(sand,40,31),P(sand,41,31)].join(',');
      out.visTL = DOC.quadVisibleMat(d, db, 41*2, 31*2);      // (41,31) 的 TL 象限 → 草
      out.visTR = DOC.quadVisibleMat(d, db, 41*2+1, 31*2);    // (41,31) 的 TR 象限 → 沙
      // 5) 导出完整性
      out.diag = 0;
      for (const l of d.stack) { if (l.kind!=='tile') continue; for (let i=0;i<l.pat.length;i++) if (l.origGid[i]===DOC.MOD && (l.pat[i]===5||l.pat[i]===10)) out.diag++; }
      return JSON.stringify(out);
    })()`);
    const gj = JSON.parse(g);
    log('A) garden ground transitions:', g);
    check('single offset cell → half tiles (top/bottom halves)', gj.one === '3,3,12,12', gj.one);
    check('half patterns resolve to real half tiles', /desert_b/.test(gj.oneTiles || '') && /desert_t/.test(gj.oneTiles || ''), gj.oneTiles);
    check('adjacent cells form half-tile band', gj.band === '3/12 3/12 3/12', gj.band);
    check('2×2 brush: interior tile 15, edges half tiles', gj.brush2 === '3/6/12 3/15/12 3/9/12', gj.brush2);
    check('grass over sand leaves offset-cell hole with half-tile sand', gj.afterGrass === '9,6,9,6', gj.afterGrass);
    check('visible material: TL of hole is grass, TR stays sand', gj.visTL === 'grass' && gj.visTR === 'desert', gj.visTL + ',' + gj.visTR);
    check('no diagonal patterns after ground edits', gj.diag === 0, gj.diag);

    // ===== A2) 竖向 / 横向边界适配（方向感知吸附：竖着画落左右半格 9/6，横着画落上下半格 12/3） =====
    const vres = await b.eval(`(function(){
      const app=__editor, db=app.db, d=app.doc, DOC=ME.DOC;
      const sand=d.stack.find(l=>l.mat==='desert'), grass=d.stack.find(l=>l.mat==='grass');
      const P=(x,y)=>sand.pat[y*d.width+x];
      // 找 7×7 纯草地区域
      let spot=null;
      for(let ty=5;ty<d.height-12&&!spot;ty++) for(let tx=5;tx<d.width-12;tx++){
        let ok=true;
        for(let y=ty;y<ty+7&&ok;y++) for(let x=tx;x<tx+7;x++){ if (grass.pat[y*d.width+x]!==15) { ok=false; break; } for (const l of d.stack){ if (l.kind!=='tile'||l.mat==='grass') continue; if (l.pat[y*d.width+x]) { ok=false; break; } } }
        if(ok) { spot={tx,ty}; break; }
      }
      if(!spot) return JSON.stringify({spot:null});
      const sx=spot.tx+1, sy=spot.ty+1;
      app.selectMaterial('desert');
      const sandLayer=app.getActiveTileLayer();
      app.setBrushSize(1);
      // 竖向拖拽（paintAt + strokeTo，等同鼠标按住往下拖）
      app._lastClick=null;
      app.paintAt({x:(sx+1)*512, y:sy*512}, false, sandLayer);
      const dd={layer:sandLayer, erase:false, lastU:{x:sx+1,y:sy}};
      for (let k=1;k<=3;k++) app.strokeTo({x:(sx+1)*512, y:(sy+k)*512}, dd);
      const vcol=[sy-1,sy,sy+1,sy+2,sy+3].map(y=>P(sx,y)+'/'+P(sx+1,y)).join(' ');
      // 竖向连续点击（paintAt ×3）
      app._lastClick=null;
      const cx2=sx+4;
      app.paintAt({x:cx2*512, y:(sy+1)*512}, false, sandLayer);
      app.paintAt({x:cx2*512, y:(sy+2)*512}, false, sandLayer);
      app.paintAt({x:cx2*512, y:(sy+3)*512}, false, sandLayer);
      const vclick=[sy,sy+1,sy+2,sy+3].map(y=>P(cx2-1,y)+'/'+P(cx2,y)).join(' ');
      // 横向拖拽
      app._lastClick=null;
      app.paintAt({x:(sx+1)*512, y:(sy+6)*512}, false, sandLayer);
      const dh={layer:sandLayer, erase:false, lastU:{x:sx+1,y:sy+6}};
      for (let k=1;k<=3;k++) app.strokeTo({x:(sx+1+k)*512, y:(sy+6)*512}, dh);
      const hrow=[sx,sx+1,sx+2,sx+3,sx+4].map(x=>P(x,sy+5)+'/'+P(x,sy+6)).join(' ');
      return JSON.stringify({spot, vcol, vclick, hrow});
    })()`);
    const vj = JSON.parse(vres);
    log('A2) vertical / horizontal strokes:', vres);
    check('vertical drag → 6/9 half-tile strip (vertical edges)', vj.vcol === '6/9 6/9 6/9 6/9 6/9', vj.vcol);
    check('vertical clicks → 6/9 half-tile strip', vj.vclick === '6/9 6/9 6/9 6/9', vj.vclick);
    check('horizontal drag → 3/12 half-tile band (horizontal edges)', vj.hrow === '3/12 3/12 3/12 3/12 3/12', vj.hrow);

    // 截图：把视图放到刚画的区域
    await b.eval(`__editor.doc.dirty = false`);   // A2 用 app 落笔会置 dirty，切图前清掉避免弹保存确认
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; const r=R.canvas.getBoundingClientRect(); R.view.zoom=0.55; R.view.x=43.5*512-(r.width/2)/R.view.zoom; R.view.y=31*512-(r.height/2)/R.view.zoom; __editor.state.showObjects=false; __editor.state.showLabels=false; __editor.state.showGrid=true; __editor.requestRender(); })()`);
    await sleep(350);
    await b.screenshot(path.join(OUT, '98-ground-transition.png'));

    // ===== B) ocean：沙地(desert) 与 海地(ocean, 只有整格 15) 互盖 =====
    await b.eval(`__editor.openMap('static/maps/ocean.tmj','ocean')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='ocean') && document.getElementById('busy').classList.contains('hidden')`, 60000);
    const o = await b.eval(`(function(){
      const app=__editor, db=app.db, d=app.doc, DOC=ME.DOC;
      const sand=d.stack.find(l=>l.mat==='desert'), ocean=d.stack.find(l=>l.mat==='ocean');
      let spot=null;
      for(let ty=20;ty<100&&!spot;ty++) for(let tx=20;tx<100;tx++){ const ci=ty*d.width+tx; let ok=true; for(const l of d.stack){ if(l.kind!=='tile'||l.mat==='ocean') continue; if(l.pat[ci]){ ok=false; break; } } if(ok && ocean.pat[ci]===15){ spot={tx,ty}; break; } }
      const sp=spot; const P=(l,x,y)=>l.pat[y*d.width+x];
      DOC.paintOffsetCells(d, db, sand, [[sp.tx+1,sp.ty+1]], 1, 0, null, {tx:sp.tx+1,ty:sp.ty+1});
      const one=[P(sand,sp.tx,sp.ty),P(sand,sp.tx+1,sp.ty),P(sand,sp.tx,sp.ty+1),P(sand,sp.tx+1,sp.ty+1)].join(',');
      DOC.paintOffsetCells(d, db, ocean, [[sp.tx+1,sp.ty+1]], 1, 0, null, {tx:sp.tx+1,ty:sp.ty+1});
      const back=[P(sand,sp.tx,sp.ty),P(sand,sp.tx+1,sp.ty),P(sand,sp.tx,sp.ty+1),P(sand,sp.tx+1,sp.ty+1)].join(',');
      const visTL = DOC.quadVisibleMat(d, db, (sp.tx+1)*2, (sp.ty+1)*2);
      return JSON.stringify({spot, one, back, visTL});
    })()`);
    const oj = JSON.parse(o);
    log('B) ocean ground transitions:', o);
    check('ocean: sand over ocean → half-tile band', oj.one === '3,3,12,12', oj.one);
    check('ocean: ocean over sand → half-tile sand around offset hole', oj.back === '9,6,9,6', oj.back);
    check('ocean: painted quadrant shows ocean', oj.visTL === 'ocean', oj.visTL);

    // ===== C) jungle：苔草(grass2) / 沙地(desert) 过渡层（官方 transitionTop/Bot 结构） =====
    await b.eval(`__editor.openMap('static/maps/jungle.tmj','jungle')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='jungle') && document.getElementById('busy').classList.contains('hidden')`, 60000);
    const jn = await b.eval(`(function(){
      const app=__editor, db=app.db, d=app.doc, DOC=ME.DOC;
      const tb=d.stack.find(l=>l.name==='transitionBot'), bg=d.stack.find(l=>l.name==='bg');
      const P=(l,x,y)=>l.pat[y*d.width+x];
      // 找 transitionBot(沙地) 里一格整格沙地（且上方没有别的图层占位），用 bg 的苔草(grass2) 盖它左上偏移格
      let spot=null;
      for(let ty=0;ty<d.height&&!spot;ty++) for(let tx=0;tx<d.width;tx++){
        if (tb.mat!=='desert' || P(tb,tx,ty)!==15) continue;
        let aboveClean=true;
        let seen=false;
        for (const l of d.stack) { if (l===tb) { seen=true; continue; } if (!seen || l.kind!=='tile') continue; if (l.pat[ty*d.width+tx]) { aboveClean=false; break; } }
        if (aboveClean) { spot={tx,ty}; break; }
      }
      if(!spot) return JSON.stringify({spot:null});
      const grass2=bg;
      const before = P(tb, spot.tx, spot.ty);
      DOC.paintOffsetCells(d, db, grass2, [[spot.tx,spot.ty]], 1, 0, null, {tx:spot.tx,ty:spot.ty});
      const after = P(tb, spot.tx, spot.ty);
      const visTL = DOC.quadVisibleMat(d, db, spot.tx*2, spot.ty*2);
      return JSON.stringify({spot, bgMat:bg.mat, tbMat:tb.mat, before, after, visTL});
    })()`);
    const jj = JSON.parse(jn);
    log('C) jungle transition:', jn);
    check('jungle: bg is grass2 over transitionBot desert', jj.bgMat === 'grass2' && jj.tbMat === 'desert', jj.bgMat + '/' + jj.tbMat);
    if (jj.spot) {
      check('jungle: grass2 offset paint carves desert full tile into half tile', jj.before === 15 && ['3', '6', '9', '12'].includes(String(jj.after)), jj.before + '→' + jj.after);
      check('jungle: painted quadrant shows grass2', jj.visTL === 'grass2', jj.visTL);
    }

    // ===== D) 导出往返（garden 的改动）=====
    await b.eval(`__editor.openMap('static/maps/garden.tmj','garden')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='garden') && document.getElementById('busy').classList.contains('hidden')`, 60000);
    // garden 已重新打开（未保存改动丢弃），这里重新画一笔再验证导出往返
    const rt = await b.eval(`(async function(){
      const app=__editor, db=app.db, d=app.doc, DOC=ME.DOC;
      const sand=d.stack.find(l=>l.mat==='desert'), grass=d.stack.find(l=>l.mat==='grass');
      DOC.paintOffsetCells(d, db, sand, [[41,31],[42,31]], 1, 0, null, {tx:41,ty:31});
      DOC.paintOffsetCells(d, db, grass, [[41,31]], 1, 0, null, {tx:41,ty:31});
      const tmj = await app.buildTmj();
      let invalidGid=0, diag=0;
      for (const l of tmj.layers) { if (l.type!=='tilelayer') continue; const gids=await DOC.decodeLayer(l); for (let i=0;i<gids.length;i++){ const g=gids[i]&0x0fffffff; if(g && !db.tileFromGid(g, d)) invalidGid++; } }
      for (const l of d.stack) { if (l.kind!=='tile') continue; for (let i=0;i<l.pat.length;i++) if (l.origGid[i]===DOC.MOD && (l.pat[i]===5||l.pat[i]===10)) diag++; }
      const doc2 = await DOC.importTmj(tmj, {name:'ground_rt', path:null}, db);
      let patDiff=0;
      for (let li=0; li<d.stack.length; li++) {
        const a=d.stack[li], b2=doc2.stack[li];
        if (a.kind!=='tile' || !b2 || b2.kind!=='tile') continue;
        for (let i=0;i<a.pat.length;i++) {
          if (a.origGid[i] !== DOC.MOD || a.extraTiles.has(i)) continue;   // 只比改过的格子（原样格 / 例外瓦片按原 gid 写回）
          const gid = DOC.exportCellGid(d, db, a, i); if (!gid) continue;
          const t = db.tileFromGid(gid, d);
          if (t) { const p = db.transformMask(t.tile.mask, t.flags); if (p !== b2.pat[i]) patDiff++; }
        }
      }
      return JSON.stringify({invalidGid, diag, patDiff});
    })()`);
    const rj = JSON.parse(rt);
    log('D) export integrity:', rt);
    check('exported gids valid', rj.invalidGid === 0, rj.invalidGid);
    check('no diagonal patterns', rj.diag === 0, rj.diag);
    check('export → import pat roundtrip exact', rj.patDiff === 0, rj.patDiff);

    const errs = b.consoleErrors();
    log('console errors:', errs.length ? errs.join('\n') : 'none');
    if (errs.length) fails++;
    log(fails ? 'FAILED: ' + fails : 'ALL PASS');
    if (fails) process.exitCode = 1;
  } catch (e) {
    console.error('TEST FAIL', e);
    try { await b.screenshot(path.join(OUT, 'err-ground.png')); } catch (e2) { /* ignore */ }
    console.log('console errors:', b.consoleErrors().join('\n'));
    process.exitCode = 1;
  } finally { await b.close(); }
})();
