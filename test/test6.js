// dev/_maptool/test6.js — 高倍率矢量绘制 / 缩放上限 / 截图
'use strict';
const path = require('path');
const { launch, sleep } = require('./cdp');
const OUT = path.join(__dirname, 'shots');
const BASE = process.env.ME_BASE || 'http://127.0.0.1:8099';
const ASSETS = process.env.ME_ASSETS || '../florr2/assets';
(async () => {
  const b = await launch({ width: 1600, height: 950, port: 9485 });
  try {
    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)');
    await b.eval(`__editor.loadDb(${JSON.stringify(ASSETS)})`);
    await b.waitFor('!!window.__editor.db && window.__editor.meta', 30000);
    await b.eval(`__editor.openMap('static/maps/garden.tmj','garden')`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='garden') && document.getElementById('busy').classList.contains('hidden')`, 30000);
    // 找到一块 castle 区域放大到 0.8（一格 410px，走矢量分支）
    await b.eval(`(function(){ const R=ME.Render, d=__editor.doc; const l=d.stack.find(x=>x.name==='castle'); let best=null; for(let ty=2;ty<d.height-2;ty++){ for(let tx=2;tx<d.width-2;tx++){ let ok=true; for(let dy=-1;dy<=1&&ok;dy++) for(let dx=-1;dx<=1;dx++) if(!l.grid[(ty+dy)*d.width+tx+dx]) { ok=false; break; } if(ok){ best={tx,ty}; break; } } if(best) break; } R.view.zoom=0.8; R.centerOn((best.tx+0.2)*d.tilewidth, (best.ty+0.2)*d.tileheight); __editor.requestRender(); })()`);
    await sleep(400);
    // 把鼠标移到画布中间偏右（触发笔刷光标）
    await b.mouse('mouseMoved', 800, 500, {});
    await sleep(150);
    await b.screenshot(path.join(OUT, '19-garden-highzoom.png'));
    await b.eval(`__editor.setMode('collision')`);
    await sleep(300);
    await b.screenshot(path.join(OUT, '20-garden-highzoom-collision.png'));
    console.log('zoom:', await b.eval(`ME.Render.view.zoom`), 'errors:', b.consoleErrors().join(' | ') || 'none');
  } catch (e) { console.error(e); console.log(b.consoleErrors().join('\n')); process.exitCode = 1; } finally { await b.close(); }
})();
