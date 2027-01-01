// dev/_maptool/test5.js — 启动页交互（真实点击）/ 保存弹窗 / 沙地新图 / 图层与属性控件
'use strict';
const path = require('path');
const { launch, sleep } = require('./cdp');
const OUT = path.join(__dirname, 'shots');
const BASE = process.env.ME_BASE || 'http://127.0.0.1:8099';
const ASSETS = process.env.ME_ASSETS || '../florr2/assets';

(async () => {
  const b = await launch({ width: 1600, height: 950, port: 9484 });
  const log = (...a) => console.log(...a);
  try {
    await b.goto(BASE + '/');
    await b.waitFor('!!(window.__editor && window.__editor.info)');
    // 真实点击「载入 assets」（先在输入框里填 assets 路径）
    await b.eval(`document.getElementById('dbPath').value = ${JSON.stringify(ASSETS)}`);
    const btn = await b.eval(`(function(){ const r=document.getElementById('btnLoadDb').getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2}; })()`);
    await b.mouse('mousePressed', btn.x, btn.y, { buttons: 1 });
    await b.mouse('mouseReleased', btn.x, btn.y, { buttons: 0 });
    await b.waitFor('!!window.__editor.db && window.__editor.meta', 30000);
    log('db loaded by real click:', await b.eval(`!!__editor.db`));
    // 选草地作为地板（完整地面材质；非完整材质不再出现在下拉里）
    const floorOpts = await b.eval(`Array.from(document.getElementById('newFloor').options).map(o=>o.value).join(',')`);
    log('floor options:', floorOpts);
    await b.eval(`(function(){ document.getElementById('newName').value='floor_test'; document.getElementById('newW').value='8'; document.getElementById('newH').value='6'; document.getElementById('newFloor').value='grass'; document.getElementById('newWall').value=''; document.getElementById('btnCreate').click(); })()`);
    await b.waitFor(`!!(__editor.doc && __editor.doc.name==='floor_test') && document.getElementById('busy').classList.contains('hidden')`, 20000);
    const exp = await b.eval(`(async function(){ const tmj=await __editor.buildTmj(); const l=tmj.layers.find(x=>x.name==='grass'); const DOC=ME.DOC; const bytes=DOC.b64ToBytes(l.data); const raw=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); const v=new DataView(raw.buffer); const names={}; for(let i=0;i<v.byteLength/4;i++){ const t=__editor.db.tileFromGid(v.getUint32(i*4,true),1); if(t) names[t.tile.name]=(names[t.tile.name]||0)+1; } return JSON.stringify(names); })()`);
    log('grass floor exported tiles:', exp);
    log('doc stack:', await b.eval(`__editor.doc.stack.map(l=>l.kind+':'+l.name).join(' | ')`));
    await sleep(200);
    await b.screenshot(path.join(OUT, '16-desert-new.png'));

    // 点击保存（无 path → 弹自定义保存弹窗）
    const sb = await b.eval(`(function(){ const r=document.getElementById('btnSave').getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2}; })()`);
    await b.mouse('mousePressed', sb.x, sb.y, { buttons: 1 });
    await b.mouse('mouseReleased', sb.x, sb.y, { buttons: 0 });
    await sleep(250);
    log('ask modal visible:', await b.eval(`!document.getElementById('askOverlay').classList.contains('hidden')`), 'default value:', await b.eval(`document.getElementById('askInput').value`));
    await b.screenshot(path.join(OUT, '17-save-dialog.png'));
    // 取消
    await b.eval(`document.getElementById('askCancel').click()`);
    await sleep(100);

    // 点击「打开」→ 启动页带关闭按钮
    await b.eval(`document.getElementById('btnOpen').click()`);
    await sleep(200);
    log('start overlay reopened, close visible:', await b.eval(`!document.getElementById('startOverlay').classList.contains('hidden') && !document.getElementById('startClose').classList.contains('hidden')`));
    await b.screenshot(path.join(OUT, '18-open-overlay.png'));
    // 点击地图列表里的 garden（真实点击）
    const gi = await b.eval(`(function(){ const el=document.querySelector('#mapList button[data-name="garden"]'); if(!el) return null; el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2}; })()`);
    if (gi) {
      // 当前 doc 有修改 → 先会弹确认框
      await b.mouse('mousePressed', gi.x, gi.y, { buttons: 1 });
      await b.mouse('mouseReleased', gi.x, gi.y, { buttons: 0 });
      await sleep(250);
      const ask = await b.eval(`!document.getElementById('askOverlay').classList.contains('hidden') ? document.getElementById('askTitle').textContent : 'no-ask'`);
      log('dirty confirm shown:', ask);
      if (ask !== 'no-ask') await b.eval(`document.getElementById('askOk').click()`);
      const ok = await b.waitFor(`__editor.doc && __editor.doc.name==='garden' && document.getElementById('busy').classList.contains('hidden') && document.getElementById('startOverlay').classList.contains('hidden')`, 30000);
      log('garden opened via real click:', ok);
    } else log('garden button not found');
    const errs = b.consoleErrors();
    log('console errors:', errs.length ? errs.join('\n') : 'none');
  } catch (e) {
    console.error('TEST FAIL', e);
    try { await b.screenshot(path.join(OUT, 'err5.png')); } catch (e2) { /* ignore */ }
    console.log('console errors:', b.consoleErrors().join('\n'));
    process.exitCode = 1;
  } finally { await b.close(); }
})();
