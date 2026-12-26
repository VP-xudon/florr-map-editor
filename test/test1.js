// dev/_maptool/test1.js — 启动页 / 载入数据库 / 打开 garden / 双模式截图 / 往返一致性
'use strict';
const path = require('path');
const fs = require('fs');
const { launch, sleep } = require('./cdp');
const OUT = path.join(__dirname, 'shots');
const BASE = process.env.ME_BASE || 'http://127.0.0.1:8099';
const ASSETS = process.env.ME_ASSETS || '../florr2/assets';

(async () => {
  const b = await launch({ width: 1600, height: 950, port: 9479 });
  try {
    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)');
    console.log('info ok');
    await b.screenshot(path.join(OUT, '01-start.png'));

    // 载入数据库
    await b.eval(`__editor.loadDb(${JSON.stringify(ASSETS)})`);
    const dbOk = await b.waitFor('!!(window.__editor && window.__editor.db && window.__editor.meta)', 30000);
    console.log('db loaded:', dbOk, await b.eval(`window.__editor.db ? JSON.stringify(window.__editor.db.stats) : 'null'`));
    console.log('materials:', await b.eval(`window.__editor.db.materialList.map(m=>m.key+':'+m.kind+(m.variants.length>1?'x'+m.variants.length:'')).join(', ')`));
    await sleep(400);
    await b.screenshot(path.join(OUT, '02-start-db.png'));

    // 打开 garden
    await b.eval(`window.__editor.openMap('static/maps/garden.tmj','garden')`);
    const openOk = await b.waitFor(`!!(window.__editor.doc && document.getElementById('busy').classList.contains('hidden'))`, 30000);
    console.log('garden opened:', openOk, await b.eval(`window.__editor.doc ? window.__editor.doc.stack.map(l=>l.kind+':'+l.name+(l.mat?'('+l.mat+')':'')+(l.extraTiles?(' extra='+l.extraTiles.size):'')).join(' | ') : 'null'`));
    await sleep(500);
    await b.screenshot(path.join(OUT, '03-garden-visual.png'));

    // 碰撞模式
    await b.eval(`window.__editor.setMode('collision')`);
    await sleep(500);
    await b.screenshot(path.join(OUT, '04-garden-collision.png'));
    await b.eval(`window.__editor.setMode('visual')`);

    // 往返一致性：导出后逐层解码对比原始 gid
    const rt = await b.eval(`(async () => {
      const app = window.__editor, DOC = window.ME.DOC;
      const tmj = await app.buildTmj();
      const orig = JSON.parse(await (await fetch('/api/editor/file?dir=' + encodeURIComponent(${JSON.stringify(ASSETS)}) + '&path=static/maps/garden.tmj')).text());
      const dec = async (l) => {
        const bytes = DOC.b64ToBytes(l.data);
        let raw = bytes;
        if (l.compression === 'gzip') raw = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
        const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        const out = new Uint32Array(l.width*l.height);
        for (let i=0;i<out.length;i++) out[i] = v.getUint32(i*4, true);
        return out;
      };
      const report = { layers: tmj.layers.length, origLayers: orig.layers.length, diffs: [], objDiffs: [], keys: Object.keys(tmj).sort().join(',') };
      for (let i=0;i<orig.layers.length;i++) {
        const a = orig.layers[i], c = tmj.layers[i];
        if (a.type === 'tilelayer' && c && c.type === 'tilelayer') {
          const da = await dec(a), dc = await dec(c);
          let n = 0, first = -1;
          for (let k=0;k<da.length;k++) if (da[k] !== dc[k]) { n++; if (first<0) first = k; }
          if (n) report.diffs.push(a.name + ': ' + n + ' cells differ, first@' + first);
        } else if (a.type === 'objectgroup' && c) {
          const sa = JSON.stringify(a.objects), sc = JSON.stringify(c.objects);
          if (sa !== sc) report.objDiffs.push(a.name + ' differs (len ' + a.objects.length + ' vs ' + c.objects.length + ')');
        }
      }
      report.ok = report.diffs.length === 0 && report.objDiffs.length === 0 && report.layers === report.origLayers;
      return report;
    })()`);
    console.log('roundtrip:', JSON.stringify(rt));

    const errs = b.consoleErrors();
    console.log('console errors:', errs.length ? errs.join('\n') : 'none');
  } catch (e) {
    console.error('TEST FAIL', e);
    try { await b.screenshot(path.join(OUT, 'err.png')); } catch (e2) {}
    console.log('console errors:', b.consoleErrors().join('\n'));
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
