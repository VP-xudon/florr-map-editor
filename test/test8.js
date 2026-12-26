// dev/_maptool/test8.js — 整格编辑 / 从墙体抠出地面 / 边缘自动向内侵蚀 / 油漆桶 / 撤销 / 保存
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
  try {
    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)');
    await b.eval(`__editor.loadDb(${JSON.stringify(ASSETS)})`);
    await b.waitFor('!!window.__editor.db && window.__editor.meta', 30000);
    // 新建 12×10：草地地板 + 泥土墙 → 初始应整张铺满泥土墙，默认选中草地（地面）
    await b.eval(`(function(){ document.getElementById('newName').value='tile_test'; document.getElementById('newW').value='12'; document.getElementById('newH').value='10'; document.getElementById('btnCreate').click(); })()`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='tile_test') && document.getElementById('busy').classList.contains('hidden')`, 20000);
    log('stack:', await b.eval(`__editor.doc.stack.map(l=>l.kind+':'+l.name+(l.mat?'('+l.mat+')':'')).join(' | ')`));
    log('active layer:', await b.eval(`__editor.getActiveTileLayer().name + ' / tool=' + __editor.state.tool + ' / ground=' + ME.DOC.isGroundMat(__editor.db.materials.get(__editor.getActiveTileLayer().mat))`));
    log('initial grid sums:', await b.eval(`(function(){ const d=__editor.doc; const sum=n=>Array.from(d.stack.find(l=>l.name===n).grid).reduce((a,b)=>a+b,0); return 'grass='+sum('grass')+' dirt='+sum('dirt'); })()`));
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; R.view.zoom=0.14; R.view.x=(d.width*d.tilewidth - R.cssSize().w/0.14)/2; R.view.y=(d.height*d.tileheight - R.cssSize().h/0.14)/2; __editor.requestRender(); })()`);
    await sleep(250);
    await b.screenshot(path.join(OUT, '31-newmap-solid-wall.png'));

    // 工具：页面内按瓦片中心取屏幕坐标
    await b.eval(`window.__tp = function(tx,ty){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(), d=__editor.doc; const s=R.worldToScreen((tx+0.5)*d.tilewidth,(ty+0.5)*d.tileheight); return {x:r.left+s.x, y:r.top+s.y}; };`);
    async function clickTile(tx, ty, opts) {
      const p = await b.eval(`window.__tp(${tx},${ty})`);
      await b.mouse('mouseMoved', p.x, p.y, {});
      await b.mouse('mousePressed', p.x, p.y, Object.assign({ buttons: 1 }, opts || {}));
      await b.mouse('mouseReleased', p.x, p.y, { buttons: 0 });
      await sleep(40);
    }
    // 当前图层在某格的导出瓦片名
    const tileAt = (layerName, tx, ty) => b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name===${JSON.stringify(layerName)}); const t=ME.DOC.layerTileAt(d, __editor.db, l, ${tx}, ${ty}); return t ? __editor.db.tilesById.get(t.tileId).name + (t.flags?'#'+t.flags:'') : 'null'; })()`);
    const patAt = (layerName, tx, ty) => b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name===${JSON.stringify(layerName)}); return (l.grid[${ty}*d.width+${tx}] ? ME.DOC.autoPattern(l.grid, d.width, d.height, ${tx}, ${ty}).toString(2).padStart(4,'0') : '----'); })()`);

    // 1) 用地面（草地，默认选中）在墙体上抠出一块 3×3 的地面 (4..6, 3..5)
    for (let ty = 3; ty <= 5; ty++) for (let tx = 4; tx <= 6; tx++) await clickTile(tx, ty);
    log('after carving 3x3 ground: dirt grid sum =', await b.eval(`Array.from(__editor.doc.stack.find(l=>l.name==='dirt').grid).reduce((a,b)=>a+b,0)`), '(expect 120-9=111)');
    log('ground tiles visible at (5,4):', await tileAt('dirt', 5, 4), '/ grass layer at (5,4):', await tileAt('grass', 5, 4));
    // 自动侵蚀检查：洞口上方 (5,2) 应是下半/上半？(5,2) 的 S 邻格 (5,3) 是地面 → 只剩上半? 不对：S=0 侵蚀下侧 → 保留上半 1100
    log('eroded patterns around hole: (5,2)=', await patAt('dirt', 5, 2), '(5,6)=', await patAt('dirt', 5, 6), '(3,4)=', await patAt('dirt', 3, 4), '(7,4)=', await patAt('dirt', 7, 4), '(3,2)=corner', await patAt('dirt', 3, 2), '(5,4)=hole', await patAt('dirt', 5, 4));
    log('tiles: (5,2)=', await tileAt('dirt', 5, 2), '(5,6)=', await tileAt('dirt', 5, 6), '(3,4)=', await tileAt('dirt', 3, 4), '(7,4)=', await tileAt('dirt', 7, 4), '(3,2)=', await tileAt('dirt', 3, 2));
    await b.eval(`(function(){ const p=window.__tp(8,4); })()`);
    const hp = await b.eval(`window.__tp(8,4)`);
    await b.mouse('mouseMoved', hp.x, hp.y, {});
    await sleep(120);
    await b.screenshot(path.join(OUT, '32-carved-room.png'));

    // 2) 画笔大小 3×3（整格）：一次抠出 3×3 的地面 (8..10, 2..4)
    await b.eval(`__editor.setBrushSize(3); __editor.setTool('brush');`);
    await clickTile(9, 3);
    log('after 3x3 brush carve at (9,3): dirt sum =', await b.eval(`Array.from(__editor.doc.stack.find(l=>l.name==='dirt').grid).reduce((a,b)=>a+b,0)`), '(expect 111-9=102)');
    await b.eval(`__editor.setBrushSize(1);`);

    // 3) 选墙体材质（泥土）→ 在地面上补一格墙 (5,4)，应恢复为墙并带动邻格重新侵蚀
    await b.eval(`__editor.selectMaterial('dirt');`);
    log('active after select dirt:', await b.eval(`__editor.getActiveTileLayer().name + ' / tool=' + __editor.state.tool`));
    await clickTile(5, 4);
    log('wall repainted at (5,4): dirt tile=', await tileAt('dirt', 5, 4), 'grid=', await b.eval(`__editor.doc.stack.find(l=>l.name==='dirt').grid[4*12+5]`));
    // 撤销这笔
    await b.eval(`__editor.undo()`);
    log('after undo: dirt tile at (5,4)=', await tileAt('dirt', 5, 4));

    // 4) 油漆桶（地面）：先把地图用泥土墙桶填满 → 用草地画一圈环 → 桶点环内只清环内
    await b.eval(`__editor.selectMaterial('dirt'); __editor.setTool('bucket');`);
    await clickTile(0, 0);   // 此时 (0,0) 是泥土墙，点它 noop；改点洞口草地 (5,4) → 把连通的 102 格草地全填成泥土墙
    await clickTile(5, 4);
    log('dirt bucket on carved grass: dirt grid=', await b.eval(`Array.from(__editor.doc.stack.find(l=>l.name==='dirt').grid).reduce((a,b)=>a+b,0)`), '(expect 120)');
    await b.eval(`__editor.undo()`);
    log('undo dirt bucket: dirt grid=', await b.eval(`Array.from(__editor.doc.stack.find(l=>l.name==='dirt').grid).reduce((a,b)=>a+b,0)`), '(expect 102)');
    await b.eval(`__editor.selectMaterial('grass'); __editor.setTool('brush'); __editor.setBrushSize(1);`);
    for (let ty = 1; ty <= 5; ty++) for (let tx = 1; tx <= 5; tx++) { if (tx === 1 || tx === 5 || ty === 1 || ty === 5) await clickTile(tx, ty); }
    const beforeB = await b.eval(`Array.from(__editor.doc.stack.find(l=>l.name==='dirt').grid).reduce((a,b)=>a+b,0)`);
    log('after carving ring (1..5,1..5 border 16 tiles): dirt grid=', beforeB);
    await b.eval(`__editor.selectMaterial('grass'); __editor.setTool('bucket');`);
    await clickTile(3, 3);
    log('grass bucket inside ring: dirt grid=', await b.eval(`Array.from(__editor.doc.stack.find(l=>l.name==='dirt').grid).reduce((a,b)=>a+b,0)`), '(expect before-9)');
    await b.eval(`__editor.undo()`);
    await sleep(120);
    await b.screenshot(path.join(OUT, '33-carved-with-bucket.png'));

    // 6) 自动描边单元测试（纯函数）
    const auto = await b.eval(`(function(){
      const mk=(W,H,cells)=>{ const g=new Uint8Array(W*H); for(const [x,y] of cells) g[y*W+x]=1; return g; };
      const P=(g,W,H,x,y)=>ME.DOC.autoPattern(g,W,H,x,y).toString(2).padStart(4,'0');
      const out={};
      // 单格
      out.single = P(mk(5,5,[[2,2]]),5,5,2,2);
      // 2x2 方块 → 四格各 1 个象限
      let g=mk(6,6,[[2,2],[3,2],[2,3],[3,3]]);
      out.b2x2=[P(g,6,6,2,2),P(g,6,6,3,2),P(g,6,6,2,3),P(g,6,6,3,3)].join(',');
      // 3x3 方块：中心整格 / 边半格 / 角单格
      g=mk(8,8,[[2,2],[3,2],[4,2],[2,3],[3,3],[4,3],[2,4],[3,4],[4,4]]);
      out.b3x3={center:P(g,8,8,3,3), top:P(g,8,8,3,2), left:P(g,8,8,2,3), tl:P(g,8,8,2,2), tr:P(g,8,8,4,2), bl:P(g,8,8,2,4), br:P(g,8,8,4,4)};
      // 1 格厚横线 / 竖线 → 半格
      g=mk(8,8,[[1,3],[2,3],[3,3],[4,3]]);
      out.hline=[P(g,8,8,1,3),P(g,8,8,2,3),P(g,8,8,4,3)].join(',');
      g=mk(8,8,[[3,1],[3,2],[3,3],[3,4]]);
      out.vline=[P(g,8,8,3,1),P(g,8,8,3,2),P(g,8,8,3,4)].join(',');
      // L 形拐角（细线）→ 三格
      g=mk(8,8,[[3,2],[3,3],[4,3]]);
      out.lcorner=P(g,8,8,3,3);
      // 贴地图边的墙：图外按墙算，不侵蚀
      g=mk(6,6,[[0,0],[1,0],[0,1],[1,1]]);
      out.edge=P(g,6,6,0,0);
      return JSON.stringify(out);
    })()`);
    log('autoPattern unit:', auto);

    // 7) 保存 + 重新打开
    await b.eval(`(function(){ __editor.doc.path=${JSON.stringify(SAVE)}; __editor.saveDoc(); })()`);
    await b.waitFor(`document.getElementById('busy').classList.contains('hidden') && __editor.doc.dirty===false`, 15000);
    const saved = JSON.parse(fs.readFileSync(SAVE, 'utf8'));
    log('saved layers:', saved.layers.map((l) => l.name + ':' + l.type).join(','));
    await b.eval(`__editor.openMap(${JSON.stringify(SAVE)}, 'out_test8')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='out_test8') && document.getElementById('busy').classList.contains('hidden')`, 20000);
    log('reopened: active=', await b.eval(`__editor.getActiveTileLayer().name`), 'dirt tile(3,6)=', await tileAt('dirt', 3, 6), '(5,2)=', await tileAt('dirt', 5, 2));

    // 8) 打开 garden 看新默认层与显示
    await b.eval(`__editor.doc.dirty=false; __editor.openMap('static/maps/garden.tmj','garden')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='garden') && document.getElementById('busy').classList.contains('hidden')`, 30000);
    log('garden default active layer:', await b.eval(`__editor.getActiveTileLayer().name + ' / ' + __editor.getActiveTileLayer().mat`));
    await sleep(300);
    await b.screenshot(path.join(OUT, '34-garden-new-ui.png'));

    const errs = b.consoleErrors();
    log('console errors:', errs.length ? errs.join('\n') : 'none');
  } catch (e) {
    console.error('TEST FAIL', e);
    try { await b.screenshot(path.join(OUT, 'err8.png')); } catch (e2) { /* ignore */ }
    console.log('console errors:', b.consoleErrors().join('\n'));
    process.exitCode = 1;
  } finally { await b.close(); }
})();
