// dev/_maptool/test9.js — 材质三类角色（地面/墙体/叠层无描边）、油漆桶替换旧墙体、桥叠加不挖水、隐藏底衬不残边
'use strict';
const path = require('path');
const { launch, sleep } = require('./cdp');
const OUT = path.join(__dirname, 'shots');
const BASE = process.env.ME_BASE || 'http://127.0.0.1:8099';
const ASSETS = process.env.ME_ASSETS || '../florr2/assets';

(async () => {
  const b = await launch({ width: 1600, height: 950, port: 9491 });
  const log = (...a) => console.log(...a);
  try {
    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)');
    await b.eval(`__editor.loadDb(${JSON.stringify(ASSETS)})`);
    await b.waitFor('!!window.__editor.db && window.__editor.meta', 30000);
    log('roles:', await b.eval(`(function(){ const out={ground:[],wall:[],overlay:[]}; for(const m of __editor.db.materialList) out[m.role].push(m.key); return 'ground('+out.ground.length+'): '+out.ground.join(',')+' | wall('+out.wall.length+'): '+out.wall.join(',')+' | overlay('+out.overlay.length+'): '+out.overlay.join(','); })()`));

    await b.eval(`(function(){ document.getElementById('newName').value='role_test'; document.getElementById('newW').value='14'; document.getElementById('newH').value='10'; document.getElementById('btnCreate').click(); })()`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='role_test') && document.getElementById('busy').classList.contains('hidden')`, 20000);
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; R.view.zoom=0.12; R.view.x=(d.width*d.tilewidth - R.cssSize().w/0.12)/2; R.view.y=(d.height*d.tileheight - R.cssSize().h/0.12)/2; __editor.requestRender(); })()`);
    await sleep(250);
    await b.eval(`window.__tp = function(tx,ty){ const R=ME.Render, cv=R.canvas, r=cv.getBoundingClientRect(), d=__editor.doc; const s=R.worldToScreen((tx+0.75)*d.tilewidth,(ty+0.75)*d.tileheight); return {x:r.left+s.x, y:r.top+s.y}; };`);
    async function clickTile(tx, ty) { const p = await b.eval(`window.__tp(${tx},${ty})`); await b.mouse('mouseMoved', p.x, p.y, {}); await b.mouse('mousePressed', p.x, p.y, { buttons: 1 }); await b.mouse('mouseReleased', p.x, p.y, { buttons: 0 }); await sleep(40); }
    const gsum = (name) => b.eval(`Array.from(__editor.doc.stack.find(l=>l.name===${JSON.stringify(name)}).grid).reduce((a,b)=>a+b,0)`);
    const tileAt = (name, tx, ty) => b.eval(`(function(){ const d=__editor.doc, l=d.stack.find(x=>x.name===${JSON.stringify(name)}); if(!l) return 'nolayer'; const t=ME.DOC.layerTileAt(d, __editor.db, l, ${tx}, ${ty}); return t ? __editor.db.tilesById.get(t.tileId).name + (t.flags?'#'+t.flags:'') : 'null'; })()`);

    // 1) 草地（地面）油漆桶点实心泥土墙 → 整图草地
    await b.eval(`__editor.selectMaterial('grass'); __editor.setTool('bucket');`);
    await clickTile(1, 1);
    log('1) grass bucket on solid dirt: dirt=', await gsum('dirt'), '(expect 0)');

    // 2) 泥土墙画 5x5 方块 (4..8,3..7)；选水（墙体）油漆桶点方块中心 → 泥土必须被清掉（不能残留在水底下）
    await b.eval(`__editor.selectMaterial('dirt'); __editor.setTool('brush'); __editor.setBrushSize(2);`);
    for (let ty = 3; ty <= 7; ty++) for (let tx = 4; tx <= 8; tx++) await clickTile(tx, ty);
    log('2a) dirt block painted: dirt=', await gsum('dirt'), '(expect 25)');
    await b.eval(`__editor.selectMaterial('water'); __editor.setTool('bucket');`);
    await clickTile(6, 5);
    log('2b) water bucket on dirt block: water=', await gsum('water'), '(expect 25) dirt=', await gsum('dirt'), '(expect 0!)', '| tile(6,5) water=', await tileAt('water', 6, 5), 'dirt=', await tileAt('dirt', 6, 5), 'grass=', await tileAt('grass', 6, 5));
    log('2c) water edge tiles: (4,3)=', await tileAt('water', 4, 3), '(6,3)=', await tileAt('water', 6, 3), '(6,5)=', await tileAt('water', 6, 5));
    await sleep(150);
    await b.screenshot(path.join(OUT, '41-water-on-dirt.png'));

    // 3) 桥（叠层）画在水面上：不能挖掉水，不能出现草地环；桥图层应在最上面
    await b.eval(`__editor.selectMaterial('bridge');`);
    log('3a) bridge layer order:', await b.eval(`__editor.doc.stack.map(l=>l.name).join(',')`), '| role=', await b.eval(`ME.DOC.matRole(__editor.db.materials.get('bridge'))`));
    await b.eval(`__editor.setTool('brush'); __editor.setBrushSize(2);`);
    await clickTile(5, 5); await clickTile(6, 5); await clickTile(7, 5);
    log('3b) bridge painted on water: water=', await gsum('water'), '(expect 25, unchanged) bridge=', await gsum('bridge'), '(expect 3) | tile(6,5) bridge=', await tileAt('bridge', 6, 5), 'water=', await tileAt('water', 6, 5));
    await sleep(150);
    await b.screenshot(path.join(OUT, '42-bridge-on-water.png'));

    // 4) 油漆桶桥（叠层）点水面：整片水面上叠桥，水保留
    await b.eval(`__editor.setTool('bucket');`);
    await clickTile(6, 6);
    log('4) bridge bucket on water: bridge=', await gsum('bridge'), '(expect 25) water=', await gsum('water'), '(expect 25, kept)');
    await b.eval(`__editor.undo()`);

    // 5) 油漆桶水（墙体）点被泥土围住的草地：草地→水，同格泥土/其它非地面全清
    await b.eval(`__editor.selectMaterial('grass'); __editor.setTool('brush'); __editor.setBrushSize(2);`);
    // 画一圈 1 格厚泥土环 (1..6,1..5) 围住 (2..5,2..4)
    await b.eval(`__editor.selectMaterial('dirt');`);
    for (let ty = 1; ty <= 5; ty++) for (let tx = 1; tx <= 6; tx++) if (tx === 1 || tx === 6 || ty === 1 || ty === 5) await clickTile(tx, ty);
    const dirtRing = await gsum('dirt');
    await b.eval(`__editor.selectMaterial('water'); __editor.setTool('bucket');`);
    await clickTile(3, 3);
    log('5) water bucket inside dirt ring: dirt=', await gsum('dirt'), '(ring', dirtRing, '→ expect', dirtRing, ') water=', await gsum('water'), '(expect 25+12=37) | provider(3,3)=', await b.eval(`ME.DOC.tileProvider(__editor.doc,3,3).key`), 'provider(2,2)=', await b.eval(`ME.DOC.tileProvider(__editor.doc,2,2).key`), 'provider(1,1)=', await b.eval(`ME.DOC.tileProvider(__editor.doc,1,1).key`));
    await sleep(150);
    await b.screenshot(path.join(OUT, '43-water-in-ring.png'));

    // 6) 撤销 + garden 场景：草地桶清泥土区域后，城堡底下的隐藏泥土不能被重算（不能露出棕色残边）
    await b.eval(`__editor.doc.dirty=false; __editor.openMap('static/maps/garden.tmj','garden')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='garden') && document.getElementById('busy').classList.contains('hidden')`, 30000);
    const gres = await b.eval(`(function(){
      const app=__editor, d=app.doc, db=app.db, DOC=ME.DOC;
      const dirt=d.stack.find(l=>l.name==='dirt'), castle=d.stack.find(l=>l.name==='castle'), grass=d.stack.find(l=>l.name==='grass');
      let before=0; for(let i=0;i<dirt.grid.length;i++) if(dirt.grid[i]&&castle.grid[i]&&dirt.origGid[i]===DOC.MOD) before++;
      app.beginAction();
      const r = DOC.bucketFill(d, db, grass, 56, 36, {pickVariant:()=>0});
      app.commitAction(); ME.Render.invalidateAll(); app.requestRender();
      let after=0, hiddenTotal=0; for(let i=0;i<dirt.grid.length;i++) if(dirt.grid[i]&&castle.grid[i]) { hiddenTotal++; if(dirt.origGid[i]===DOC.MOD) after++; }
      return JSON.stringify({region:r.region, hiddenTotal, hiddenMOD_before:before, hiddenMOD_after:after});
    })()`);
    log('6) garden grass bucket on dirt region (hidden dirt under castle must stay original):', gres);
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; R.view.zoom=0.16; R.centerOn(57*d.tilewidth, 38*d.tileheight); __editor.requestRender(); })()`);
    await sleep(300);
    await b.screenshot(path.join(OUT, '44-garden-no-residue.png'));

    const errs = b.consoleErrors();
    log('console errors:', errs.length ? errs.join('\n') : 'none');
  } catch (e) {
    console.error('TEST FAIL', e);
    try { await b.screenshot(path.join(OUT, 'err9.png')); } catch (e2) { /* ignore */ }
    console.log('console errors:', b.consoleErrors().join('\n'));
    process.exitCode = 1;
  } finally { await b.close(); }
})();
