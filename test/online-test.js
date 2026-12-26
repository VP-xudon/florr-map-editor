// test/online-test.js — 在线素材库（florr 官方 CDN）：即取即用、多瓦片库官方地图、只读（只能导出到本地）
'use strict';
const path = require('path');
const { launch, sleep } = require('./cdp');
const OUT = path.join(__dirname, 'shots');
const BASE = process.env.ME_BASE || 'http://127.0.0.1:8099';

(async () => {
  const b = await launch({ width: 1600, height: 950, port: 9497 });
  const log = (...a) => console.log(...a);
  let failed = 0;
  const check = (name, cond, extra) => { log((cond ? '  ✓ ' : '  ✗ ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) failed++; };
  try {
    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)', 15000);
    log('0) server official api:', await b.eval(`(async()=>{ const r=await fetch('/api/editor/official'); const j=await r.json(); return JSON.stringify({status:r.status, hash:j.hash&&j.hash.slice(0,8), maps:(j.maps||[]).length, tsjs:(j.tsjs||[]).length, source:j.source}); })()`));

    // 1) 启动页点击「使用在线素材库」
    log('1) click online library button…');
    await b.eval(`document.getElementById('btnLoadOnline').click()`);
    const ok = await b.waitFor(`!!(window.__editor.db && window.__editor.db.online === true && document.getElementById('dbStatus').textContent.indexOf('在线素材库就绪') >= 0)`, 120000, 400);
    check('online db loaded', ok);
    log('   status:', await b.eval(`document.getElementById('dbStatus').textContent`));
    log('   db:', await b.eval(`JSON.stringify({dir:__editor.db.dir, online:__editor.db.online, readOnly:__editor.db.readOnly, tsjRel:__editor.db.tsjRel, tilesets:__editor.db.stats.tilesets, tiles:__editor.db.stats.tiles, materials:__editor.db.stats.materials, decor:__editor.db.stats.decor, maps:__editor.db.maps.length, missing:__editor.db.stats.missingImages, registryMobs:__editor.db.registryMobs.length, official:__editor.db.official && __editor.db.official.hash.slice(0,8), metaMaps:__editor.db.metaMaps})`));
    const st = await b.eval(`__editor.db.stats`);
    check('multi-tileset loaded', st.tilesets >= 10, 'tilesets=' + st.tilesets + ' tiles=' + st.tiles + ' materials=' + st.materials + ' decor=' + st.decor);
    check('no missing tile images', st.missingImages === 0, 'missing=' + st.missingImages);
    check('29 official maps listed', (await b.eval(`__editor.db.maps.length`)) === 29);
    check('online badge visible', await b.eval(`!document.getElementById('onlineBadge').classList.contains('hidden')`));
    check('save button text = 下载 tmj', (await b.eval(`document.getElementById('btnSave').textContent`)) === '下载 tmj', await b.eval(`document.getElementById('btnSave').textContent`));
    check('dbPath not overwritten with online label', (await b.eval(`document.getElementById('dbPath').value`)) === '');
    check('map list shows 在线 label', await b.eval(`!!document.querySelector('#mapList .map-item.online .mi-size') && document.querySelector('#mapList .map-item.online .mi-size').textContent === '在线'`));
    await sleep(400);
    await b.screenshot(path.join(OUT, '80-online-start.png'));

    // 2) 后台元信息分析（挑几张官方地图）
    log('2) wait background meta…');
    const metaOk = await b.waitFor(`__editor.meta && __editor.meta.maps > 0 && document.getElementById('dbStatus').textContent.indexOf('正在后台分析') < 0`, 90000, 500);
    check('background meta finished', metaOk);
    log('   meta:', await b.eval(`JSON.stringify({maps:__editor.meta.maps, species:__editor.meta.speciesList.length, presets:__editor.meta.spawnPresets.length, topPreset:__editor.meta.spawnPresets[0] && __editor.meta.spawnPresets[0].label, warpMaps:[...__editor.meta.warpMaps.keys()].slice(0,5)})`));
    log('   status:', (await b.eval(`document.getElementById('dbStatus').textContent`)).slice(0, 220));

    // 3) 打开官方 garden.tmj（多瓦片库：6 个 tsj），检查解析与渲染
    log('3) open official garden.tmj…');
    const gi = await b.eval(`(function(){ const el=document.querySelector('#mapList button[data-name="garden"]'); el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2}; })()`);
    await b.mouse('mousePressed', gi.x, gi.y, { buttons: 1 }); await b.mouse('mouseReleased', gi.x, gi.y, { buttons: 0 });
    const openOk = await b.waitFor(`!!(__editor.doc && __editor.doc.name==='garden') && document.getElementById('startOverlay').classList.contains('hidden') && document.getElementById('busy').classList.contains('hidden')`, 60000, 300);
    check('garden opened', openOk);
    const docInfo = await b.eval(`JSON.stringify({w:__editor.doc.width, h:__editor.doc.height, layers:__editor.doc.stack.length, tilesets:__editor.doc.tilesetsRaw, mats:__editor.doc.stack.filter(l=>l.kind==='tile').map(l=>l.name+':'+l.mat+(l.extraTiles.size?'(+'+l.extraTiles.size+')':''))})`);
    log('   doc:', docInfo);
    const di = JSON.parse(docInfo);
    check('garden has 6 tilesets', di.tilesets.length === 6);
    check('grass layer material = grass', /grass:grass/.test(di.mats));
    check('water layer material = water', /water:water/.test(di.mats));
    check('sand layer material = desert (from desert.tsj)', /sand:desert/.test(di.mats));
    check('dirt layer material = dirt (from ant_hell.tsj)', /dirt:dirt/.test(di.mats));
    check('castle layer material = castle (from arena.tsj)', /castle:castle/.test(di.mats));
    await sleep(500);
    await b.screenshot(path.join(OUT, '81-online-garden.png'));
    // 黑白碰撞视图（官方新瓦片库的碰撞多边形）
    const colOk = await b.eval(`(function(){ __editor.setMode('collision'); const d=__editor.doc, db=__editor.db; let hit=0; for(let ty=0;ty<d.height&&hit<20;ty++) for(let tx=0;tx<d.width&&hit<20;tx++){ if(ME.COL.cellCanvas(d, db, tx, ty)) hit++; } __editor.requestRender(); return hit; })()`);
    await sleep(400);
    await b.screenshot(path.join(OUT, '81b-online-garden-collision.png'));
    await b.eval(`__editor.setMode('visual')`);
    check('collision view renders official tiles', colOk > 0, 'collision cells found=' + colOk);

    // 4) 往返：未修改直接导出，逐图层 gid 与官方原图完全一致
    const rt = await b.eval(`(async function(){
      const app=__editor, d=app.doc, DOC=ME.DOC;
      const tmj = await app.buildTmj();
      const orig = JSON.parse(await app.db.readText('static/maps/garden.tmj'));
      const out = { tilesetsEqual: JSON.stringify(tmj.tilesets) === JSON.stringify(orig.tilesets), layers: 0, diffs: 0, missing: 0, detail: [] };
      for (let i=0;i<orig.layers.length;i++){
        const a=orig.layers[i], b2=tmj.layers[i];
        if (a.type!=='tilelayer') continue;
        out.layers++;
        const ga=await DOC.decodeLayer(a), gb=await DOC.decodeLayer(b2);
        if (ga.length!==gb.length){ out.missing++; out.detail.push(a.name+':len'); continue; }
        let df=0; for(let k=0;k<ga.length;k++) if(ga[k]!==gb[k]) df++;
        if (df){ out.diffs+=df; out.detail.push(a.name+':'+df); }
      }
      return JSON.stringify(out);
    })()`);
    log('4) round-trip (unmodified):', rt);
    const rtj = JSON.parse(rt);
    check('round-trip tilesets identical', rtj.tilesetsEqual);
    check('round-trip all tile layer gids identical', rtj.diffs === 0 && rtj.missing === 0, rtj.layers + ' layers');

    // 5) 编辑：在 dirt 层（ant_hell.tsj）涂抹，再新建 pyramid_floor 层（garden 地图原本没有 pyramid.tsj → 导出应自动追加 tileset）
    const ed = await b.eval(`(async function(){
      const app=__editor, d=app.doc, db=app.db, DOC=ME.DOC;
      app.beginAction();
      const dirt = d.stack.find(l=>l.kind==='tile' && l.mat==='dirt');
      DOC.paintMaterial(d, db, dirt, 3, 3, 1);
      app._rev++; d.dirty=true; app.commitAction();
      // 新建材质图层 pyramid_floor 并涂抹（garden.tmj 的 tilesets 里没有 pyramid.tsj）
      app.selectMaterial('pyramid_floor');
      const fl = d.stack.find(l=>l.kind==='tile' && l.mat==='pyramid_floor');
      app.beginAction();
      DOC.paintMaterial(d, db, fl, 5, 5, 1);
      DOC.paintMaterial(d, db, fl, 6, 5, 1);
      app._rev++; d.dirty=true; app.commitAction();
      const tmj = await app.buildTmj();
      const ts = tmj.tilesets;
      const added = ts.length > 6 ? ts[ts.length - 1] : null;
      const layerDirt = tmj.layers.find(l=>l.name==='dirt');
      const layerPy = tmj.layers.find(l=>l.name==='pyramid_floor' || l.name==='金字塔地板');
      const gDirt = await DOC.decodeLayer(layerDirt);
      const gPy = layerPy ? await DOC.decodeLayer(layerPy) : null;
      const cellDirt = gDirt[3*d.width+3];
      const cellPy = gPy ? gPy[5*d.width+5] : 0;
      const tDirt = db.tileFromGid(cellDirt, d);
      const tPy = db.tileFromGid(cellPy, d);
      const addedRel = added ? db.tilesetRelFor(d, added.source) : '';
      return JSON.stringify({ tilesets: ts.map(e=>e.firstgid+':'+String(e.source).split('/').pop()), added: added||null, addedRel, cellDirt, dirtTile: tDirt ? tDirt.tile.name+'@'+tDirt.tsjRel : null, cellPy, pyTile: tPy ? tPy.tile.name+'@'+tPy.tsjRel : null, pyMat: tPy ? tPy.tile.material : null });
    })()`);
    log('5) edit + multi-tsj export:', ed);
    const ej = JSON.parse(ed);
    check('painted dirt exports to ant_hell.tsj tile (existing tileset preferred)', /dirt_/.test(ej.dirtTile || '') && /ant_hell\.tsj$/.test(ej.dirtTile || ''), ej.dirtTile);
    check('new material appends its tileset to map tilesets', !!ej.added && ej.added.firstgid >= 442, JSON.stringify(ej.added));
    check('painted pyramid_floor exports to appended tileset tile', ej.pyMat === 'pyramid_floor' && ej.pyTile && ej.pyTile.endsWith('@' + ej.addedRel), ej.pyTile + ' / added=' + ej.addedRel);
    await b.eval(`__editor.requestRender()`);
    await sleep(300);
    await b.screenshot(path.join(OUT, '82-online-garden-edited.png'));

    // 6) 保存 = 只读导出（不调用 /api/editor/save）
    const sv = await b.eval(`(async function(){
      const calls=[]; const of=window.fetch; window.fetch=function(u,o){ calls.push(String(u)); return of.apply(this, arguments); };
      await __editor.saveDoc(); await new Promise(r=>setTimeout(r,200));
      window.fetch=of;
      const toast=document.getElementById('toast').textContent;
      const dir=__editor.db.dir;
      const r=await of('/api/editor/save',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({dir,path:'static/maps/hack.tmj',content:'{}'})});
      return JSON.stringify({ toast, saveCalls: calls.filter(u=>u.indexOf('/api/editor/save')>=0), dir, postStatus: r.status, postBody: await r.text() });
    })()`);
    log('6) saveDoc in online mode:', sv);
    const svj = JSON.parse(sv);
    check('saveDoc exports to local (no /api/editor/save call)', svj.saveCalls.length === 0);
    check('saveDoc toast explains read-only', /在线素材库为只读/.test(svj.toast), svj.toast);
    check('server rejects save to online library (403)', svj.postStatus === 403, svj.postBody);

    // 7) 官方 br/main.tmj（9 个瓦片库、路径带子目录 ../../tiles/…）
    log('7) open br/main.tmj…');
    await b.eval(`(function(){ __editor.doc.dirty=false; document.getElementById('btnOpen').click(); })()`);
    await b.waitFor(`!document.getElementById('startOverlay').classList.contains('hidden')`, 5000);
    await b.eval(`(function(){ const el=document.querySelector('#mapList button[data-name="br/main"]'); el.scrollIntoView({block:'center'}); })()`);
    const bi = await b.eval(`(function(){ const el=document.querySelector('#mapList button[data-name="br/main"]'); const r=el.getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2}; })()`);
    await b.mouse('mousePressed', bi.x, bi.y, { buttons: 1 }); await b.mouse('mouseReleased', bi.x, bi.y, { buttons: 0 });
    const brOk = await b.waitFor(`!!(__editor.doc && __editor.doc.name==='br/main') && document.getElementById('startOverlay').classList.contains('hidden')`, 60000, 300);
    check('br/main opened', brOk);
    const brt = await b.eval(`(async function(){
      const app=__editor, d=app.doc, DOC=ME.DOC;
      const tmj=await app.buildTmj();
      const orig=JSON.parse(await app.db.readText('static/maps/br/main.tmj'));
      let diffs=0, layers=0;
      for(let i=0;i<orig.layers.length;i++){ const a=orig.layers[i]; if(a.type!=='tilelayer') continue; layers++; const ga=await DOC.decodeLayer(a), gb=await DOC.decodeLayer(tmj.layers[i]); for(let k=0;k<ga.length;k++) if(ga[k]!==gb[k]) diffs++; }
      return JSON.stringify({tilesets:d.tilesetsRaw.length, tilesetsEqual:JSON.stringify(tmj.tilesets)===JSON.stringify(orig.tilesets), layers, diffs});
    })()`);
    log('   br/main:', brt);
    const brj = JSON.parse(brt);
    check('br/main uses 9 tilesets', brj.tilesets === 9);
    check('br/main round-trip gids identical', brj.diffs === 0 && brj.tilesetsEqual);

    // 8) 在线素材库下新建地图（用主瓦片库 tileset.tsj）
    log('8) new map in online mode…');
    await b.eval(`(function(){ __editor.doc.dirty=false; __editor.newMap({name:'online_new', width:12, height:12, tilewidth:512, floorMat:'grass', wallMat:'dirt'}); })()`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='online_new')`, 15000);
    const nm = await b.eval(`(async function(){
      const app=__editor, d=app.doc, db=app.db, DOC=ME.DOC;
      const src=d.tilesetSource;
      app.beginAction();
      const fl=d.stack.find(l=>l.mat==='dirt');
      DOC.paintMaterial(d, db, fl, 2, 2, 0);
      app._rev++; d.dirty=true; app.commitAction();
      const tmj=await app.buildTmj();
      return JSON.stringify({src, tilesets:tmj.tilesets, layers:tmj.layers.length, dataLen:(tmj.layers[0].data||'').length});
    })()`);
    log('   new map:', nm);
    const nmj = JSON.parse(nm);
    check('new map tileset = ../tiles/tileset.tsj', nmj.src === '../tiles/tileset.tsj');
    check('new map exports valid tmj', nmj.layers >= 3 && nmj.dataLen > 0);

    const errs = b.consoleErrors().filter((e) => !/Failed to load resource|net::ERR|ERR_/.test(e));
    log('console errors (excluding network fallback noise):', errs.length ? errs.join('\n') : 'none');
    check('no unexpected console errors', errs.length === 0);
  } catch (e) {
    console.error('TEST FAIL', e);
    failed++;
    try { await b.screenshot(path.join(OUT, 'err-online.png')); } catch (e2) { /* ignore */ }
    console.log('console errors:', b.consoleErrors().join('\n'));
  } finally { await b.close(); }
  log(failed ? ('\nFAILED: ' + failed + ' check(s)') : '\nALL PASS');
  if (failed) process.exitCode = 1;
})();
