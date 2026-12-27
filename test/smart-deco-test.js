// test/smart-deco-test.js — 智能添加花叶装饰：从已有地图总结材质→装饰映射，全图按地形随机撒装饰
'use strict';
const path = require('path');
const fs = require('fs');
const { launch, sleep } = require('./cdp');
const OUT = path.join(__dirname, 'shots');
const BASE = process.env.ME_BASE || 'http://127.0.0.1:8099';
const ASSETS = process.env.ME_ASSETS || '../florr2/assets';

(async () => {
  const b = await launch({ width: 1600, height: 950, port: 9560 + Math.floor(Math.random() * 100) });
  const log = (...a) => console.log(...a);
  let failed = 0;
  const check = (name, cond, extra) => { log((cond ? '  ✓ ' : '  ✗ ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) failed++; };
  try {
    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)', 15000);
    console.log('  loading assets...');
    await b.eval(`__editor.loadDb(${JSON.stringify(ASSETS)}); 1`);
    const loaded = await b.waitFor(`!!(__editor.db && __editor.meta && document.getElementById('busy').classList.contains('hidden'))`, 90000, 500);
    check('assets loaded', loaded);

    // 1) 自动总结的「材质 → 装饰」映射
    const meta = await b.eval(`(function(){ const d=__editor.meta.deco; if(!d) return null;
      const grass=d.byMat.grass, dirt=d.byMat.dirt, water=d.byMat.water;
      const gd=d.byMap.garden;
      const st=d.styles[(grass&&grass.tiles[0]||{}).uid];
      return JSON.stringify({ materials:d.materials, tiles:d.tileCount, maps:d.maps,
        grass: grass && grass.tiles.slice(0,5).map(t=>t.name), grassDensity: grass && grass.density,
        dirt: dirt && dirt.tiles.slice(0,5).map(t=>t.name), water: water && water.tiles.slice(0,5).map(t=>t.name),
        gardenMap: gd && Object.keys(gd.mats).length, gardenDirt: gd && gd.mats.dirt && gd.mats.dirt.tiles.slice(0,4).map(t=>t.name),
        style: st && { rots: st.rots.length, scales: st.scales.length } });
    })()`);
    log('1) learned deco meta:', meta);
    const mj = JSON.parse(meta);
    check('learned mapping covers many materials/tiles/maps', mj && mj.materials >= 10 && mj.tiles >= 300 && mj.maps >= 10, mj && (mj.materials + ' mats / ' + mj.tiles + ' tiles / ' + mj.maps + ' maps'));
    check('grass maps to garden_* grass decorations', mj.grass && mj.grass.some((n) => /^garden_/.test(n)), (mj.grass || []).join(','));
    check('garden map has map-specific dirt decorations', mj.gardenDirt && mj.gardenDirt.every((n) => /^garden_/.test(n)), (mj.gardenDirt || []).join(','));
    check('water maps to pond decorations', mj.water && mj.water.some((n) => /pond/.test(n)), (mj.water || []).join(','));
    check('rotation/scale style samples recorded', mj.style && mj.style.rots > 0 && mj.style.scales > 0);

    // 2) 新建 16×16 草地地图（全图 grass）
    await b.eval(`__editor.newMap({name:'smart_grass', width:16, height:16, tilewidth:512, floorMat:'grass'})`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name === 'smart_grass') && document.getElementById('startOverlay').classList.contains('hidden')`, 15000, 200);
    // 手动在 (2,2) 放一个装饰，用于验证「跳过已有装饰的格子」
    const pre = await b.eval(`(function(){
      const app=__editor, db=app.db; let tile=null;
      for (const m of db.materials.values()) { if (m.hidden && m.tiles.some(t=>/^garden_clover$/.test(t.name))) { tile=m.tiles.find(t=>/^garden_clover$/.test(t.name)); break; } }
      app.state.decoTile = { uid: tile.uid, name: tile.name, tsjRel: tile.tsjRel };
      app.placeDecoAt({ x: 2.5*512, y: 2.5*512 }, { altKey: true });
      const l = app.doc.stack.find(x=>x.kind==='object' && x.name==='decorations');
      return JSON.stringify({ tile: tile.name, n: l ? l.objects.length : -1 });
    })()`);
    log('2) pre-placed one deco:', pre);
    check('pre-placed decoration in cell (2,2)', JSON.parse(pre).n === 1);

    // 3) 点击「智能花叶」按钮 → 弹窗显示总结信息 → 开始全图添加
    await b.eval(`document.querySelector('.add-grid [data-add="smartDeco"]').click()`);
    const modal = await b.waitFor(`!document.getElementById('smartDecoOverlay').classList.contains('hidden')`, 5000);
    check('smart deco modal opens', modal);
    const info = await b.eval(`JSON.stringify({ info: document.getElementById('smartDecoInfo').textContent, rows: document.querySelectorAll('#smartDecoList .sd-row').length, goDisabled: document.getElementById('smartDecoGo').disabled })`);
    log('   modal info:', info);
    const ij = JSON.parse(info);
    check('modal shows learned mapping & preview rows', /已从 \d+ 张已有地图总结/.test(ij.info) && ij.rows >= 1 && !ij.goDisabled, ij.info.slice(0, 120));
    await b.eval(`(function(){ document.getElementById('smartDecoFactor').value='1'; document.getElementById('smartDecoSkip').checked=true; document.getElementById('smartDecoStyle').checked=true; document.getElementById('smartDecoGo').click(); })()`);
    await sleep(400);
    const after = await b.eval(`(function(){
      const app=__editor, d=app.doc, db=app.db;
      const l=d.stack.find(x=>x.kind==='object' && x.name==='decorations');
      const objs=l ? l.objects : [];
      const grassMeta=app.meta.deco.byMat.grass;
      const allowed=new Set(grassMeta.tiles.map(t=>t.name));
      let badTile=0, badMat=0, sameStyle=0, offCell=0;
      const cells=new Map();
      for (const o of objs) {
        const tt=db.tileFromGid(o.gid, d);
        if (!tt || !db.materials.get(tt.tile.material) || !db.materials.get(tt.tile.material).hidden) badTile++;
        else if (!allowed.has(tt.tile.name)) badMat++;
        if (o.rotation === 0 && o.width === 512 && o.height === 512) sameStyle++;
        const rot=(o.rotation||0)*Math.PI/180, c=Math.cos(rot), s=Math.sin(rot), w=o.width||512, h=o.height||512;
        const cx=o.x+(w/2)*c-(-h/2)*s, cy=o.y+(w/2)*s+(-h/2)*c;
        const tx=Math.floor(cx/512), ty=Math.floor(cy/512);
        if (tx<0||ty<0||tx>=d.width||ty>=d.height) offCell++;
        const k=ty*d.width+tx; cells.set(k,(cells.get(k)||0)+1);
      }
      return JSON.stringify({ n: objs.length, badTile, badMat, sameStyle, offCell, cell22: cells.get(2*d.width+2)||0,
        tilesets: d.tilesetsRaw.map(e=>String(e.source).split('/').pop()), layerCount: d.stack.length });
    })()`);
    log('3) after smart add:', after);
    const aj = JSON.parse(after);
    check('smart add placed decorations across the map', aj.n > 10, 'added total=' + aj.n);
    check('all placed gids resolve to hidden decoration tiles from grass mapping', aj.badTile === 0 && aj.badMat === 0, 'badTile=' + aj.badTile + ' badMat=' + aj.badMat);
    check('cell (2,2) with existing decoration was skipped', aj.cell22 === 1, 'cell22=' + aj.cell22);
    check('style randomized (not all default 0°/1×)', aj.sameStyle < aj.n, 'defaultStyle=' + aj.sameStyle + '/' + aj.n);
    check('decoration centers stay inside cells', aj.offCell === 0);
    check('tilesets appended for used decoration tsj', aj.tilesets.length > 1, aj.tilesets.join(','));
    await sleep(300);
    await b.screenshot(path.join(OUT, '91-smart-deco.png'));

    // 4) 一次 Ctrl+Z 整体撤销
    const undo = await b.eval(`(function(){
      const app=__editor;
      app.undo();
      const l=app.doc.stack.find(x=>x.kind==='object' && x.name==='decorations');
      const objs=l ? l.objects : [];
      return JSON.stringify({ n: objs.length, layerCount: app.doc.stack.length, tilesets: app.doc.tilesetsRaw.length });
    })()`);
    log('4) after undo:', undo);
    const uj = JSON.parse(undo);
    check('single undo reverts the whole smart add', uj.n === 1, 'remaining objects=' + uj.n);

    // 5) 再次添加并导出 tmj：装饰对象进入 decorations 对象层
    await b.eval(`__editor.smartAddDecorations({ factor: 0.5, skipExisting: true, randomStyle: true })`);
    await sleep(200);
    const exp = await b.eval(`(async function(){
      const app=__editor, d=app.doc;
      const tmj=await ME.DOC.exportTmj(d, app.db);
      const og=tmj.layers.find(x=>x.type==='objectgroup' && x.name==='decorations');
      const l=d.stack.find(x=>x.kind==='object' && x.name==='decorations');
      return JSON.stringify({ total: l ? l.objects.length : 0, exported: og ? og.objects.length : 0, gid: og && og.objects[0] && og.objects[0].gid, tilesets: tmj.tilesets.length });
    })()`);
    log('5) export:', exp);
    const ej = JSON.parse(exp);
    check('exported tmj contains decorations objectgroup with gid objects', ej.exported === ej.total && ej.total > 1 && ej.gid > 0);

    const errs = b.consoleErrors().filter((e) => !/Failed to load resource/.test(e));
    log('console errors:', errs.length ? errs.join('\n') : 'none');
    check('no unexpected console errors', errs.length === 0);
  } catch (e) {
    console.error('TEST FAIL', e);
    failed++;
    try { await b.screenshot(path.join(OUT, 'err-smart-deco.png')); } catch (e2) { /* ignore */ }
  } finally { await b.close(); }
  log(failed ? ('\nFAILED: ' + failed + ' check(s)') : '\nALL PASS');
  if (failed) process.exitCode = 1;
})();
