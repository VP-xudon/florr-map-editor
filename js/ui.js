// ui.js — 编辑器 DOM 面板：顶栏 / 图层 / 材质 / 变体 / 属性检查器 / 启动页 / 状态栏
'use strict';
(function () {
  const ME = (window.ME = window.ME || {});
  const UI = {};
  const DOC = () => ME.DOC;
  let app = null;
  const $ = (id) => document.getElementById(id);
  let els = {};

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style') el.style.cssText = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'html') el.innerHTML = v;
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'value') el[k] = v;
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    const add = (kid) => {
      if (kid === undefined || kid === null || kid === false) return;
      if (Array.isArray(kid)) { kid.forEach(add); return; }
      el.appendChild(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    };
    kids.forEach(add);
    return el;
  }
  UI.h = h;

  const KIND_LABEL = { full: '地面（整格铺）', quad: '墙体（自动侵蚀）', partial: '部分图案' };

  // ---------------- toast / busy ----------------
  let toastTimer = 0;
  UI.toast = function (msg, kind) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'toast' + (kind ? ' ' + kind : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = 'toast hidden'; }, kind === 'err' ? 3600 : 2400);
  };
  UI.busy = function (text) { $('busyText').textContent = text || '载入中…'; $('busy').classList.remove('hidden'); };
  UI.hideBusy = function () { $('busy').classList.add('hidden'); };

  // ---------------- 初始化与事件绑定 ----------------
  UI.init = function (a) {
    app = a;
    UI.initAsk();
    els = {
      mapMeta: $('mapMeta'), modeSwitch: $('modeSwitch'), tgGrid: $('tgGrid'), tgObj: $('tgObj'), tgLabel: $('tgLabel'), tgSnap: $('tgSnap'),
      btnUndo: $('btnUndo'), btnRedo: $('btnRedo'), btnOpen: $('btnOpen'), btnSave: $('btnSave'), btnExport: $('btnExport'), btnHelp: $('btnHelp'),
      layerList: $('layerList'), matPalette: $('matPalette'), variantRow: $('variantRow'), inspector: $('inspector'),
      toolDock: $('toolDock'), brushBar: $('brushBar'),
      legend: $('legend'), stCoord: $('stCoord'), stTool: $('stTool'), stZoom: $('stZoom'), stInfo: $('stInfo'),
      startOverlay: $('startOverlay'), stepMap: $('stepMap'), dbPath: $('dbPath'), dbCands: $('dbCands'), dbStatus: $('dbStatus'),
      mapList: $('mapList'), mapsDirHint: $('mapsDirHint'), openPath: $('openPath'), newFloor: $('newFloor'), newWall: $('newWall'), newName: $('newName'),
      helpOverlay: $('helpOverlay'), startClose: $('startClose'), addGrid: document.querySelector('.add-grid'),
      browseOverlay: $('browseOverlay'), browsePath: $('browsePath'), browseList: $('browseList'),
      smartOverlay: $('smartOverlay'), smartMat: $('smartMat'), smartPreset: $('smartPreset'),
      decoOverlay: $('decoOverlay'), decoSearch: $('decoSearch'), decoAll: $('decoAll'), decoGrid: $('decoGrid'), decoCount: $('decoCount'),
      smartDecoOverlay: $('smartDecoOverlay'), smartDecoInfo: $('smartDecoInfo'), smartDecoList: $('smartDecoList'),
    };

    // 顶栏
    els.modeSwitch.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-mode]'); if (b) app.setMode(b.dataset.mode);
    });
    els.tgGrid.addEventListener('change', () => { app.state.showGrid = els.tgGrid.checked; app.requestRender(); });
    els.tgObj.addEventListener('change', () => { app.state.showObjects = els.tgObj.checked; app.requestRender(); });
    els.tgLabel.addEventListener('change', () => { app.state.showLabels = els.tgLabel.checked; app.requestRender(); });
    els.tgSnap.addEventListener('change', () => { app.state.snap = els.tgSnap.checked; });
    els.btnUndo.addEventListener('click', () => app.undo());
    els.btnRedo.addEventListener('click', () => app.redo());
    els.btnOpen.addEventListener('click', () => UI.showStart(true));
    els.btnSave.addEventListener('click', () => app.saveDoc());
    els.btnExport.addEventListener('click', () => app.exportDoc());
    els.btnHelp.addEventListener('click', () => UI.showHelp(true));
    $('helpClose').addEventListener('click', () => UI.showHelp(false));
    els.helpOverlay.addEventListener('click', (e) => { if (e.target === els.helpOverlay) UI.showHelp(false); });
    els.startClose.addEventListener('click', () => UI.showStart(false));

    // 工具坞
    els.toolDock.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tool]'); if (b) app.setTool(b.dataset.tool);
    });
    for (const b of document.querySelectorAll('#brushBar [data-size]')) b.addEventListener('click', () => app.setBrushSize(parseInt(b.dataset.size, 10)));
    for (const b of document.querySelectorAll('#brushBar [data-edit]')) b.addEventListener('click', () => app.setEditMode(b.dataset.edit));
    els.variantRow.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-var]'); if (!b) return;
      app.setVariant(b.dataset.var === 'rand' ? 'rand' : parseInt(b.dataset.var, 10));
    });

    // 添加对象
    els.addGrid.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-add]'); if (!b) return;
      if (app.state.pendingAdd === b.dataset.add) app.cancelCreate();
      else app.startCreate(b.dataset.add);
    });

    // 图层面板按钮
    $('btnAddShortcut').addEventListener('click', () => app.addShortcutLayer());
    $('btnAddObjectLayer').addEventListener('click', () => app.addObjectLayer());

    // 静态托管模式：用文件夹选择器直接读本地 assets 文件夹（不上传）
    $('btnPickAssetsDir').addEventListener('click', () => $('assetsDirInput').click());
    $('assetsDirInput').addEventListener('change', (e) => {
      const files = e.target.files;
      if (files && files.length) app.loadAssetsFromFiles(files);
      e.target.value = '';
    });
    // 在线素材库（florr 官方 CDN，只读）
    const bo = $('btnLoadOnline'); if (bo) bo.addEventListener('click', () => app.loadOnline());

    // assets 文件夹浏览（本地服务模式）
    $('btnBrowseAssets').addEventListener('click', () => UI.openBrowse(els.dbPath.value.trim()));
    $('browseUp').addEventListener('click', () => { if (browseState.parent) UI.browseGo(browseState.parent); });
    $('browseCancel').addEventListener('click', () => els.browseOverlay.classList.add('hidden'));
    $('browsePick').addEventListener('click', () => {
      if (!browseState.path) return;
      els.dbPath.value = browseState.path;
      els.browseOverlay.classList.add('hidden');
      app.loadDb(browseState.path);
    });
    els.browseList.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-path]'); if (b) UI.browseGo(b.dataset.path);
    });
    // 智能生成区弹窗
    $('smartCancel').addEventListener('click', () => els.smartOverlay.classList.add('hidden'));
    $('smartGo').addEventListener('click', () => {
      const mat = els.smartMat.value || '';
      const pv = els.smartPreset.value;
      const idx = pv === '' ? null : parseInt(pv, 10);
      els.smartOverlay.classList.add('hidden');
      app.confirmSmartZone(mat, isFinite(idx) ? idx : null);
    });

    // 花叶装饰选择器
    $('decoClose').addEventListener('click', () => els.decoOverlay.classList.add('hidden'));
    els.decoOverlay.addEventListener('mousedown', (e) => { if (e.target === els.decoOverlay) els.decoOverlay.classList.add('hidden'); });
    els.decoSearch.addEventListener('input', () => UI._renderDecoList());
    els.decoAll.addEventListener('change', () => UI._renderDecoList());
    els.decoGrid.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-uid]'); if (!b) return;
      const tile = app.db && app.db.tilesById.get(parseInt(b.dataset.uid, 10));
      if (tile) UI._pickDeco(tile);
    });

    // 智能添加花叶装饰
    $('smartDecoCancel').addEventListener('click', () => els.smartDecoOverlay.classList.add('hidden'));
    els.smartDecoOverlay.addEventListener('mousedown', (e) => { if (e.target === els.smartDecoOverlay) els.smartDecoOverlay.classList.add('hidden'); });
    $('smartDecoGo').addEventListener('click', () => {
      const factor = parseFloat($('smartDecoFactor').value) || 1;
      const skipExisting = $('smartDecoSkip').checked;
      const randomStyle = $('smartDecoStyle').checked;
      els.smartDecoOverlay.classList.add('hidden');
      app.smartAddDecorations({ factor, skipExisting, randomStyle });
    });

    // 启动页
    $('btnLoadDb').addEventListener('click', () => app.loadDb(els.dbPath.value.trim()));
    els.dbPath.addEventListener('keydown', (e) => { if (e.key === 'Enter') app.loadDb(els.dbPath.value.trim()); });
    els.dbCands.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-path]'); if (!b) return;
      els.dbPath.value = b.dataset.path;
      app.loadDb(b.dataset.path);
    });
    els.mapList.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-path]'); if (b) app.openMap(b.dataset.path, b.dataset.name);
    });
    $('btnOpenPath').addEventListener('click', () => {
      const p = els.openPath.value.trim(); if (p) app.openMap(p, p.split('/').pop().replace(/\.tmj$/i, ''));
    });
    els.openPath.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btnOpenPath').click(); });
    $('btnCreate').addEventListener('click', () => {
      app.newMap({
        name: els.newName.value.trim() || 'my_map',
        width: parseInt($('newW').value, 10) || 40,
        height: parseInt($('newH').value, 10) || 40,
        tilewidth: parseInt($('newTile').value, 10) || 512,
        floorMat: els.newFloor.value,
        wallMat: els.newWall.value,
      });
    });

    // 检查器里所有输入：聚焦时记快照，失焦时提交（保证一次编辑只产生一步撤销）
    els.inspector.addEventListener('focusin', (e) => {
      if (e.target.matches('input, textarea, select')) app.beginAction();
    });
    els.inspector.addEventListener('focusout', () => app.commitAction());

    UI.renderAll();
  };

  // ---------------- 通用询问 / 确认弹窗 ----------------
  let askResolve = null;
  UI.ask = function (opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      askResolve = resolve;
      $('askTitle').textContent = opts.title || '提示';
      $('askDesc').textContent = opts.desc || '';
      const inp = $('askInput');
      if (opts.input) { inp.classList.remove('hidden'); inp.value = opts.value || ''; inp.placeholder = opts.placeholder || ''; }
      else inp.classList.add('hidden');
      $('askOk').textContent = opts.okText || '确定';
      $('askOk').className = 'btn ' + (opts.danger ? 'danger' : 'primary');
      $('askOverlay').classList.remove('hidden');
      if (opts.input) setTimeout(() => { inp.focus(); inp.select(); }, 30);
    });
  };
  UI.confirmBox = function (desc, title) {
    return UI.ask({ title: title || '确认', desc, input: false, okText: '确定', danger: true }).then((v) => !!v);
  };
  function closeAsk(val) {
    $('askOverlay').classList.add('hidden');
    const r = askResolve; askResolve = null;
    if (r) r(val);
  }
  UI.initAsk = function () {
    $('askOk').addEventListener('click', () => {
      const inp = $('askInput');
      closeAsk(inp.classList.contains('hidden') ? true : inp.value.trim());
    });
    $('askCancel').addEventListener('click', () => closeAsk(null));
    $('askOverlay').addEventListener('mousedown', (e) => { if (e.target === $('askOverlay')) closeAsk(null); });
    $('askInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('askOk').click(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && askResolve) { e.stopPropagation(); closeAsk(null); } }, true);
  };

  // ---------------- 启动页 ----------------
  let browseState = { path: '', parent: null };
  // 保存按钮文案：在线素材库只读（下载 tmj） / 静态托管（下载 tmj） / 本地服务（写回磁盘）
  UI.applySaveButton = function () {
    const sb = $('btnSave'); if (!sb) return;
    if (app && app.db && app.db.online) { sb.textContent = '下载 tmj'; sb.title = '在线素材库为只读：保存 = 下载 tmj 到本地 (Ctrl+S)'; }
    else if (app && app.staticMode) { sb.textContent = '保存 tmj'; sb.title = '保存（静态模式：下载 tmj）'; }
    else { sb.textContent = '保存'; sb.title = '保存到 tmj 文件 (Ctrl+S)'; }
  };
  UI.setOnlineMode = function (on) {
    const badge = $('onlineBadge'); if (badge) badge.classList.toggle('hidden', !on);
    UI.applySaveButton();
  };
  // 静态托管模式（无本地服务）：第 1 步改成「选择本地 assets 文件夹」
  UI.setStaticMode = function (on) {
    const srv = $('dbRowServer'), st = $('dbRowStatic'), hint = $('staticHint');
    if (srv) srv.classList.toggle('hidden', !!on);
    if (st) st.classList.toggle('hidden', !on);
    if (hint) hint.classList.toggle('hidden', !on);
    UI.applySaveButton();
  };
  UI.fillStartInfo = function (info) {
    if (!info) return;
    els.dbPath.value = info.assets || '';
    els.dbCands.innerHTML = '';
    els.mapsDirHint.textContent = '';
    UI.renderMapList([], '先在上面选择 assets 文件夹（数据库父文件夹），或直接使用在线素材库');
  };
  UI.renderMapList = function (maps, emptyMsg) {
    els.mapList.innerHTML = '';
    if (!maps || !maps.length) { els.mapList.appendChild(h('div', { class: 'empty-tip' }, emptyMsg || '该 assets 文件夹里没有 .tmj 地图')); return; }
    for (const m of maps) {
      const sizeTxt = m.online ? '在线' : (((m.size || 0) / 1024).toFixed(0) + ' KB');
      els.mapList.appendChild(h('button', { class: 'map-item' + (m.online ? ' online' : ''), 'data-path': m.rel || m.path, 'data-name': m.name, title: (m.rel || m.path) + (m.online ? ' · 在线素材库（只读，编辑后下载 tmj）' : '') },
        h('span', { class: 'mi-name' }, m.name),
        h('span', { class: 'mi-size' }, sizeTxt),
        h('span', { class: 'mi-go' }, '打开 →')));
    }
  };
  UI.setDbStatus = function (text, cls) {
    els.dbStatus.textContent = text || '';
    els.dbStatus.className = 'db-status' + (cls ? ' ' + cls : '');
  };
  UI.dbSummary = function (db, meta) {
    const st = db.stats;
    const m = meta || {};
    const vis = db.materialList.filter((x) => !x.hidden);
    const analyzing = db.online && m.maps === 0 && (db.metaMaps && db.metaMaps.length);
    const head = db.online ? ('✓ 在线素材库就绪：florr 官方 CDN（只读）' + (db.official && db.official.hash ? ' · 版本 ' + db.official.hash.slice(0, 8) : ''))
      : ('✓ assets 就绪：' + db.dir);
    return head + ' · ' + st.tiles + ' 张瓦片' + (st.tilesets > 1 ? ' / ' + st.tilesets + ' 个瓦片库' : '') + ' / ' + st.materials + ' 种材质（地面 ' + vis.filter((x) => x.role === 'ground').length + ' · 墙体 ' + vis.filter((x) => x.role === 'wall').length + ' · 叠层 ' + vis.filter((x) => x.role === 'overlay').length + '）'
      + ' · 地图 ' + (db.maps ? db.maps.length : 0) + ' 张（已分析 ' + (m.maps || 0) + '）· 物种候选 ' + ((m.speciesList || []).length) + ' · 生成区预设 ' + ((m.spawnPresets || []).length)
      + (st.decor ? ' · 装饰瓦片 ' + st.decor : '') + (st.missingImages ? ' · ' + st.missingImages + ' 张图片缺失' : '')
      + (analyzing ? ' · 正在后台分析官方地图…' : '')
      + (db.online ? ' · 不能写回素材库，保存 = 下载 tmj' : '');
  };
  UI.onMetaUpdated = function (db, meta) {
    if (!app.db || app.db !== db) return;
    UI.setDbStatus(UI.dbSummary(db, meta), 'ok');
  };
  UI.onDbLoaded = function (db, meta) {
    const m = meta || {};
    UI.setOnlineMode(!!db.online);
    UI.setDbStatus(UI.dbSummary(db, m), 'ok');
    if (!db.online) els.dbPath.value = db.dir;
    els.stepMap.classList.remove('locked');
    els.mapsDirHint.textContent = (db.mapsDirDefault || '') + ' · ' + (db.maps ? db.maps.length : 0) + ' 张' + (db.online ? ' · 在线只读' : '');
    UI.renderMapList(db.maps || []);
    // 新图材质下拉
    const fullMats = db.materialList.filter((x) => !x.hidden && DOC().isGroundMat(x))
      .sort((a, b) => (b.variants.length > 1 ? 1 : 0) - (a.variants.length > 1 ? 1 : 0));
    const quadMats = db.materialList.filter((x) => !x.hidden && x.kind === 'quad');
    const opts = (list) => list.map((x) => h('option', { value: x.key }, x.label + '  (' + x.key + ')' + (x.kind === 'partial' ? ' · 边缘型' : '')));
    els.newFloor.innerHTML = '';
    for (const o of opts(fullMats)) els.newFloor.appendChild(o);
    els.newWall.innerHTML = '';
    els.newWall.appendChild(h('option', { value: '' }, '（暂不设置）'));
    for (const o of opts(quadMats)) els.newWall.appendChild(o);
    if (fullMats.some((x) => x.key === 'grass')) els.newFloor.value = 'grass';
    if (quadMats.some((x) => x.key === 'dirt')) els.newWall.value = 'dirt';
    else if (quadMats.length) els.newWall.value = quadMats[0].key;
  };

  // ---- 文件夹浏览器 ----
  UI.openBrowse = async function (startDir) {
    els.browseOverlay.classList.remove('hidden');
    UI.browseGo(startDir || '');
  };
  UI.browseGo = async function (dir) {
    els.browsePath.textContent = '读取中…';
    els.browseList.innerHTML = '';
    try {
      const r = await fetch('/api/editor/fs?dir=' + encodeURIComponent(dir || ''));
      const j = await r.json();
      if (!r.ok) { els.browsePath.textContent = j.error || '读取失败'; return; }
      browseState = { path: j.path, parent: j.parent };
      els.browsePath.textContent = (j.path || '') + (j.isAssets ? '   ✓ 这是一个 assets 文件夹' : '');
      $('browsePick').disabled = !j.isAssets;
      els.browseList.innerHTML = '';
      if (!j.dirs || !j.dirs.length) els.browseList.appendChild(h('div', { class: 'browse-empty' }, '（没有子文件夹）'));
      for (const d of j.dirs) {
        els.browseList.appendChild(h('button', { class: 'browse-item', 'data-path': d.path, title: d.path },
          h('span', null, '📁'), h('span', { class: 'bi-name' }, d.name), d.isAssets ? h('span', { class: 'bi-tag' }, 'assets') : null));
      }
    } catch (e) { els.browsePath.textContent = '读取失败：' + e.message; }
  };

  // ---- 花叶装饰选择器（添加 / 更换 gid 装饰瓦片） ----
  let decoModal = { replace: null };
  UI.showDecoModal = function (opts) {
    if (!app.db) { UI.toast('请先载入素材', 'err'); return; }
    decoModal.replace = (opts && opts.replaceObj) || null;
    els.decoSearch.value = '';
    els.decoAll.checked = false;
    els.decoOverlay.classList.remove('hidden');
    UI._renderDecoList();
    setTimeout(() => { try { els.decoSearch.focus(); } catch (e) { /* ignore */ } }, 30);
  };
  UI._decoTiles = function () {
    const db = app.db, out = [];
    if (!db) return out;
    const all = els.decoAll.checked;
    for (const set of db.tilesets.values()) {
      for (const t of set.tiles || []) {
        const mat = db.materials.get(t.material);
        const decor = !!(mat && mat.hidden);
        if (!all && !decor) continue;
        out.push(t);
      }
    }
    return out;
  };
  UI._renderDecoList = function () {
    const db = app.db; if (!db) return;
    const q = String(els.decoSearch.value || '').trim().toLowerCase();
    let list = UI._decoTiles();
    if (q) list = list.filter((t) => (t.name + ' ' + t.material + ' ' + String(t.tsjRel || '').split('/').pop()).toLowerCase().indexOf(q) >= 0);
    list.sort((a, b) => String(a.tsjRel).localeCompare(String(b.tsjRel)) || a.name.localeCompare(b.name));
    els.decoCount.textContent = list.length + ' 个瓦片' + (decoModal.replace ? ' · 点击后更换选中装饰的图块' : ' · 点击后在地图上放置');
    els.decoGrid.innerHTML = '';
    if (!list.length) { els.decoGrid.appendChild(h('div', { class: 'empty-tip' }, '没有匹配的装饰瓦片（可勾选「显示全部瓦片」）')); return; }
    const frag = document.createDocumentFragment();
    for (const t of list) {
      const cv = h('canvas', { width: 36, height: 36, class: 'deco-thumb' });
      const c = cv.getContext('2d');
      c.fillStyle = '#11141a'; c.fillRect(0, 0, 36, 36);
      if (t.img) { try { c.drawImage(t.img, 0, 0, 36, 36); } catch (e) { /* ignore */ } }
      const tsjName = String(t.tsjRel || '').split('/').pop().replace(/\.tsj$/i, '');
      frag.appendChild(h('button', { class: 'deco-item', 'data-uid': String(t.uid), title: t.name + ' · ' + t.material + ' · ' + tsjName },
        cv, h('span', { class: 'deco-name' }, t.name), h('span', { class: 'deco-tsj' }, tsjName)));
    }
    els.decoGrid.appendChild(frag);
  };
  UI._pickDeco = function (tile) {
    els.decoOverlay.classList.add('hidden');
    if (decoModal.replace) {
      const obj = decoModal.replace, doc = app.doc, db = app.db;
      if (!obj || !doc || !db) return;
      app.beginAction();
      const entry = db.ensureTilesetEntry ? db.ensureTilesetEntry(doc, tile.tsjRel) : { firstgid: doc.firstgid };
      obj.gid = ((entry.firstgid + tile.id) >>> 0);
      app._rev++; doc.dirty = true;
      app.commitAction(); UI.renderInspector(); UI.updateDirty(); app.requestRender();
      UI.toast('已更换为「' + tile.name + '」', 'ok');
      return;
    }
    app.startDecoPlace(tile);
  };

  // ---- 智能添加花叶装饰弹窗 ----
  UI.showSmartDecoModal = function () {
    if (!app.doc || !app.db) { UI.toast('先打开或新建一张地图', 'err'); return; }
    const pv = app.smartDecoPreview();
    els.smartDecoInfo.innerHTML = '';
    els.smartDecoList.innerHTML = '';
    const learned = pv && pv.learned;
    if (!learned || !learned.materials) {
      els.smartDecoInfo.appendChild(h('div', { class: 'info-line sd-warn' }, '还没有装饰对应数据：请先载入包含官方地图的素材（如本项目的 assets 文件夹），或等在线素材库后台分析完成。'));
      $('smartDecoGo').disabled = true;
    } else {
      els.smartDecoInfo.appendChild(h('div', { class: 'info-line' },
        '已从 ' + learned.maps + ' 张已有地图总结：', h('b', null, learned.materials + ' 种地形材质'),
        ' / ', h('b', null, learned.tiles + ' 个装饰瓦片'), ' · 当前地图：',
        h('b', null, pv.hasMap ? '同名地图专属对应' : '通用对应（按材质）')));
      const rows = pv.rows || [];
      if (!rows.length) {
        els.smartDecoInfo.appendChild(h('div', { class: 'info-line sd-warn' }, '当前地图没有可匹配的材质（已总结的材质与当前地图地形不重合）。'));
      } else {
        let totalCells = 0, expect = 0;
        for (const r of rows) { totalCells += r.cells; expect += r.cells * r.density; }
        els.smartDecoInfo.appendChild(h('div', { class: 'info-line' },
          '可添加格数 ', h('b', null, String(totalCells)), ' · 预计约 ', h('b', null, String(Math.round(expect))), ' 个装饰（密度 ×1 时）'));
        for (const r of rows) {
          els.smartDecoList.appendChild(h('div', { class: 'sd-row' },
            h('span', { class: 'sd-mat' }, r.label + ' (' + r.mat + ')'),
            h('span', { class: 'sd-meta' }, r.cells + ' 格 · ' + r.density.toFixed(2) + ' 个/格'),
            h('span', { class: 'sd-tiles' }, r.top.join('、') + (r.total > r.top.length ? ' …' : ''))));
        }
      }
      $('smartDecoGo').disabled = !rows.length;
    }
    els.smartDecoOverlay.classList.remove('hidden');
  };

  // ---- 智能生成区弹窗 ----
  UI.showSmartModal = function () {
    if (!app.doc || !app.db) return;
    const db = app.db, meta = app.meta || {};
    els.smartMat.innerHTML = '';
    els.smartMat.appendChild(h('option', { value: '' }, '任意可站立地面（有可见材质即可）'));
    for (const m of db.materialList.filter((x) => !x.hidden && DOC().isGroundMat(x))) {
      els.smartMat.appendChild(h('option', { value: m.key }, m.label + '  (' + m.key + ')'));
    }
    const al = app.getActiveTileLayer ? app.getActiveTileLayer() : null;
    const am = al && al.mat ? db.materials.get(al.mat) : null;
    els.smartMat.value = am && DOC().isGroundMat(am) ? am.key : '';
    els.smartPreset.innerHTML = '';
    els.smartPreset.appendChild(h('option', { value: '' }, '不使用预设（mobs: rock:1;）'));
    (meta.spawnPresets || []).forEach((p, i) => els.smartPreset.appendChild(h('option', { value: String(i) }, p.label + '  ×' + p.count)));
    els.smartPreset.value = (meta.spawnPresets && meta.spawnPresets.length) ? '0' : '';
    els.smartOverlay.classList.remove('hidden');
  };

  UI.showStart = function (show) {
    els.startOverlay.classList.toggle('hidden', !show);
    els.startClose.classList.toggle('hidden', !app.doc);
  };
  UI.hideStart = function () { els.startOverlay.classList.add('hidden'); };
  UI.showHelp = function (show) { els.helpOverlay.classList.toggle('hidden', !show); };

  // ---------------- 顶栏 / 工具状态 ----------------
  UI.updateDirty = function () {
    const doc = app.doc;
    if (!doc) { els.mapMeta.textContent = '未打开地图'; return; }
    const modeTxt = app.state.mode === 'collision' ? ' · 黑白碰撞' : ' · 实际效果';
    els.mapMeta.innerHTML = '';
    els.mapMeta.appendChild(document.createTextNode((doc.path || doc.name) + modeTxt + ' '));
    if (doc.dirty) els.mapMeta.appendChild(h('span', { class: 'dirty' }, '● 未保存'));
  };

  UI.renderChrome = function () {
    const st = app.state;
    for (const b of els.modeSwitch.querySelectorAll('button')) b.classList.toggle('on', b.dataset.mode === st.mode);
    for (const b of els.toolDock.querySelectorAll('button')) b.classList.toggle('on', b.dataset.tool === st.tool);
    for (const b of document.querySelectorAll('#brushBar [data-size]')) b.classList.toggle('on', parseInt(b.dataset.size, 10) === st.brushSize);
    const em = app.doc ? (app.doc.editMode || 'tile') : 'tile';
    for (const b of document.querySelectorAll('#brushBar [data-edit]')) b.classList.toggle('on', b.dataset.edit === em);
    els.tgGrid.checked = st.showGrid; els.tgObj.checked = st.showObjects; els.tgLabel.checked = st.showLabels; els.tgSnap.checked = st.snap;
    for (const b of els.addGrid.querySelectorAll('button[data-add]')) b.classList.toggle('on', st.pendingAdd === b.dataset.add);
    els.btnUndo.disabled = !app.canUndo();
    els.btnRedo.disabled = !app.canRedo();
    els.legend.classList.toggle('hidden', st.mode !== 'collision');
    els.btnSave.disabled = !app.doc; els.btnExport.disabled = !app.doc;
    const cv = ME.Render.canvas;
    if (cv) {
      cv.classList.toggle('tool-select', st.tool === 'select');
      cv.classList.toggle('tool-pan', st.tool === 'pan');
    }
    // 笔刷条：选择/吸管/平移时淡一点但仍可用
    const brushTool = st.tool === 'brush' || st.tool === 'eraser' || st.tool === 'rect';
    els.brushBar.style.opacity = brushTool ? '1' : '0.5';
  };

  // ---------------- 图层面板 ----------------
  function layerRow(layer, i) {
    const db = app.db;
    const active = layer.id === app.state.selLayerId;
    const kind = layer.kind;
    let ico = '▦', icoCls = 'tile', sub;
    if (kind === 'tile') {
      const mat = layer.mat ? db.materials.get(layer.mat) : null;
      sub = h('div', { class: 'layer-sub' },
        mat ? h('span', { class: 'dot', style: 'background:' + mat.color }) : null,
        mat ? mat.label : '（空 / 未指定材质）',
        DOC().getProp(layer, 'collisions') === false ? h('span', { class: 'nocol' }, ' · 无碰撞') : null);
    } else if (kind === 'object') {
      ico = '⬡'; icoCls = 'object';
      const counts = {};
      for (const o of layer.objects || []) { const t = o.type || (o.gid ? '图块' : '对象'); counts[t] = (counts[t] || 0) + 1; }
      const parts = Object.keys(counts).slice(0, 3).map((k) => k + '×' + counts[k]);
      sub = h('div', { class: 'layer-sub' }, (layer.objects || []).length + ' 个对象' + (parts.length ? ' · ' + parts.join(' ') : ''));
    } else {
      ico = '▤'; icoCls = 'other';
      sub = h('div', { class: 'layer-sub' }, (layer.raw && layer.raw.type) || '图层');
    }
    return h('div', {
      class: 'layer-row' + (active ? ' active' : '') + (layer.visible === false ? ' hidden-layer' : ''),
      title: kind === 'tile' ? '点击选中该材质图层（画笔会画在它上面）' : '点击选中该对象图层',
      onclick: () => app.selectLayer(layer.id),
    },
      h('div', { class: 'layer-ico ' + icoCls }, ico),
      h('div', { class: 'layer-info' }, h('div', { class: 'layer-name' }, layer.name), sub),
      h('button', {
        class: 'layer-eye', title: layer.visible === false ? '显示图层' : '隐藏图层（隐藏的瓦片层不参与渲染与碰撞）',
        onclick: (e) => { e.stopPropagation(); app.toggleLayerVisible(layer.id); },
      }, layer.visible === false ? '◌' : '👁'),
      h('div', { class: 'layer-btns' },
        h('button', { title: '上移（更晚绘制）', onclick: (e) => { e.stopPropagation(); app.moveLayer(layer.id, +1); } }, '▲'),
        h('button', { title: '下移（更早绘制）', onclick: (e) => { e.stopPropagation(); app.moveLayer(layer.id, -1); } }, '▼'),
        h('button', { class: 'del', title: '删除图层', onclick: (e) => { e.stopPropagation(); app.deleteLayer(layer.id); } }, '✕')));
  }
  UI.renderLayers = function () {
    const doc = app.doc, db = app.db;
    els.layerList.innerHTML = '';
    if (!doc) return;
    const tiles = [], others = [];
    for (let i = doc.stack.length - 1; i >= 0; i--) {
      const l = doc.stack[i];
      if (l.kind === 'tile') tiles.push({ l, i }); else others.push({ l, i });
    }
    if (tiles.length) {
      els.layerList.appendChild(h('div', { class: 'mat-group-title' }, '材质图层 · ' + tiles.length + '（上层先绘制在上面）'));
      for (const e of tiles) els.layerList.appendChild(layerRow(e.l, e.i));
    }
    if (others.length) {
      els.layerList.appendChild(h('div', { class: 'mat-group-title' }, '对象 / 其他图层 · ' + others.length));
      for (const e of others) els.layerList.appendChild(layerRow(e.l, e.i));
    }
  };

  // ---------------- 材质面板 ----------------
  let matCacheKey = '';
  UI.renderMaterials = function () {
    const db = app.db;
    if (!db) { els.matPalette.innerHTML = ''; return; }
    const activeLayer = app.getActiveTileLayer ? app.getActiveTileLayer() : null;
    const activeMat = activeLayer ? activeLayer.mat : null;
    els.matPalette.innerHTML = '';
    const groups = [
      ['地面材质 · 整格铺（涂抹 = 从墙体中抠出地面）', db.materialList.filter((m) => !m.hidden && DOC().matRole(m) === 'ground')],
      ['墙体材质 · 自动边缘侵蚀（整格绘制，替换同格其它墙体）', db.materialList.filter((m) => !m.hidden && DOC().matRole(m) === 'wall')],
      ['叠层材质 · 叠加在表面（桥 / 装饰无描边；树叶 / 藤蔓等自动侵蚀）', db.materialList.filter((m) => !m.hidden && DOC().matRole(m) === 'overlay')],
    ];
    for (const [title, list] of groups) {
      if (!list.length) continue;
      els.matPalette.appendChild(h('div', { class: 'mat-group-title' }, title + ' · ' + list.length));
      const grid = h('div', { class: 'mat-grid' });
      for (const m of list) {
        const sw = h('span', { class: 'mat-swatch' });
        sw.appendChild(db.swatchCanvas(m.key, 34));
        const tag = m.variants.length > 1 ? h('span', { class: 'tag' }, ' ×' + m.variants.length) : null;
        grid.appendChild(h('button', {
          class: 'mat-item' + (m.key === activeMat ? ' on' : ''), 'data-mat': m.key,
          title: m.label + '（' + m.key + '）· ' + (DOC().matRole(m) === 'ground' ? '地面材质（整格铺，涂抹清掉上方图层）' : DOC().matRole(m) === 'overlay' ? (DOC().isErodeMat(m) ? '叠层材质（叠加在表面，自动侵蚀描边，不清除下方——密道树叶等）' : '叠层材质（无描边，叠加在表面，不清除下方——桥 / 装饰）') : '墙体材质（整格绘制，边缘自动向内侵蚀）') + ' · ' + m.tiles.length + ' 张瓦片' + (m.hasCollision ? ' · 含碰撞体' : ''),
          onclick: () => app.selectMaterial(m.key),
        }, sw, h('span', { class: 'mat-info' }, h('span', { class: 'mat-name' }, m.label), h('span', { class: 'mat-key' }, m.key, tag))));
      }
      els.matPalette.appendChild(grid);
    }
  };

  // ---------------- 变体条 ----------------
  UI.renderVariants = function () {
    const db = app.db, layer = app.getActiveTileLayer ? app.getActiveTileLayer() : null;
    els.variantRow.innerHTML = '';
    if (!db || !layer || !layer.mat) { els.variantRow.appendChild(h('span', { class: 'hint' }, '—')); return; }
    const mat = db.materials.get(layer.mat);
    if (!mat) { els.variantRow.appendChild(h('span', { class: 'hint' }, '—')); return; }
    const cur = app.state.variantSel;
    if (mat.variants.length > 1) {
      els.variantRow.appendChild(h('button', { class: 'var-chip rand' + (cur === 'rand' ? ' on' : ''), 'data-var': 'rand', title: '每次落笔随机选变体' }, '随机'));
      for (const v of mat.variants) {
        const tile = mat.tiles.find((t) => t.variant === v && t.mask === 15) || mat.tiles.find((t) => t.variant === v);
        const cv = h('canvas', { width: 28, height: 28 });
        const c = cv.getContext('2d');
        c.fillStyle = '#11141a'; c.fillRect(0, 0, 28, 28);
        if (tile && tile.img) { try { c.drawImage(tile.img, 0, 0, 28, 28); } catch (e) { /* ignore */ } }
        els.variantRow.appendChild(h('button', { class: 'var-chip' + (cur === v ? ' on' : ''), 'data-var': String(v), title: '变体 ' + v + '（' + tile.name + '）' }, cv));
      }
    } else {
      els.variantRow.appendChild(h('span', { class: 'hint' }, '单一变体'));
    }
  };

  // ---------------- 属性编辑辅助 ----------------
  function getEntry(holder, name) {
    const list = holder.properties || [];
    for (const p of list) if (p.name === name) return p;
    return null;
  }
  function setNum(holder, name, raw, defType) {
    const cur = getEntry(holder, name);
    const s = String(raw).trim();
    if (s === '') { if (cur) holder.properties.splice(holder.properties.indexOf(cur), 1); return; }
    const n = Number(s);
    if (cur) {
      if (cur.type === 'string') { cur.value = s; return; }
      if (isFinite(n)) cur.value = cur.type === 'int' ? Math.round(n) : n;
      return;
    }
    if (!isFinite(n)) { DOC().setProp(holder, name, s, 'string'); return; }
    DOC().setProp(holder, name, n, defType || (Number.isInteger(n) ? 'int' : 'float'));
  }
  function setStr(holder, name, raw, removeEmpty) {
    const cur = getEntry(holder, name);
    const s = String(raw);
    if (s === '' && removeEmpty) { if (cur) holder.properties.splice(holder.properties.indexOf(cur), 1); return; }
    if (cur) cur.value = s; else DOC().setProp(holder, name, s, 'string');
  }
  function propVal(holder, name, def) {
    const p = getEntry(holder, name);
    return p ? p.value : def;
  }

  // 输入绑定：文本类用 input 即时生效；select/checkbox 用 change
  // 历史快照在「第一次真正改动前」拍：focus 或首个 input 事件里 beginAction，失焦 / change 时 commit
  function bind(el, apply, opts) {
    opts = opts || {};
    if (opts.select || opts.check) {
      el.addEventListener('change', () => {
        app.beginAction(); apply(el); app.touch({ rerender: !!opts.rerender, invalidate: opts.invalidate !== false });
        app.commitAction();
        if (opts.rerender) UI.renderAll();
      });
    } else {
      el.addEventListener('focus', () => app.beginAction());
      el.addEventListener('input', () => { app.beginAction(); apply(el); app.touch({ rerender: false, invalidate: opts.invalidate !== false }); });
      el.addEventListener('change', () => { apply(el); app.commitAction(); });
      el.addEventListener('blur', () => app.commitAction());
    }
    return el;
  }
  function field(label, input, hint) {
    return h('div', { class: 'field' }, h('label', null, label), input, hint ? h('div', { class: 'info-line' }, hint) : null);
  }
  let dlSeq = 0;
  // 往容器里挂一个 <datalist>，返回它的 id（用于输入联想：从 assets 内已有地图提取的取值）
  function addDatalist(container, values) {
    if (!values || !values.length) return null;
    const id = 'dl' + (++dlSeq);
    const dl = h('datalist', { id });
    for (const v of values.slice(0, 40)) dl.appendChild(h('option', { value: String(v) }));
    container.appendChild(dl);
    return id;
  }
  function numInput(value, apply, defType, listId) {
    const el = h('input', { class: 'input', type: 'text', value: value === undefined || value === null ? '' : String(value), spellcheck: 'false', list: listId || null });
    bind(el, (e) => apply(e.value));
    return el;
  }
  function strInput(value, apply, placeholder, listId) {
    const el = h('input', { class: 'input', type: 'text', value: value === undefined || value === null ? '' : String(value), placeholder: placeholder || '', spellcheck: 'false', list: listId || null });
    bind(el, (e) => apply(e.value));
    return el;
  }
  function checkInput(checked, apply) {
    const el = h('input', { type: 'checkbox', checked: !!checked });
    bind(el, (e) => apply(e.checked), { check: true });
    return el;
  }
  function selectInput(value, options, apply, rerender) {
    const el = h('select', { class: 'input' });
    for (const o of options) el.appendChild(h('option', { value: o.value, selected: o.value === value }, o.label));
    bind(el, (e) => apply(e.value), { select: true, rerender: !!rerender });
    return el;
  }

  // 通用属性表编辑器（对象 / 图层 / 地图属性共用）
  function propsEditor(holder, exclude) {
    const wrap = h('div', { class: 'props-editor' });
    const list = holder.properties || (holder.properties = []);
    const meta = app.meta;
    let suggestNames = [], suggestVals = null;
    if (meta) {
      if (holder === app.doc) { suggestNames = meta.mapPropNames || []; suggestVals = (n) => meta.mapPropValues(n); }
      else if (holder.kind === 'tile' || holder.kind === 'object') { suggestNames = meta.layerPropNames || []; suggestVals = (n) => meta.layerPropValues(n); }
      else { suggestNames = meta.objPropNames ? meta.objPropNames(holder.type || '') : []; suggestVals = (n) => meta.objPropValues(holder.type || '', n); }
    }
    const namesDl = addDatalist(wrap, suggestNames);
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (exclude && exclude.has(p.name)) continue;
      const nameEl = h('input', { class: 'input', value: p.name, title: '属性名（下拉可选已有地图里出现过的）', spellcheck: 'false', list: namesDl || null });
      const typeEl = h('select', { class: 'input', title: '类型' });
      for (const t of ['string', 'bool', 'int', 'float']) typeEl.appendChild(h('option', { value: t, selected: p.type === t }, t));
      let valEl;
      if (p.type === 'bool') valEl = h('input', { type: 'checkbox', checked: !!p.value, style: 'justify-self:start' });
      else {
        const valsDl = suggestVals ? addDatalist(wrap, suggestVals(p.name)) : null;
        valEl = h('input', { class: 'input', value: p.value === undefined || p.value === null ? '' : String(p.value), spellcheck: 'false', list: valsDl || null, title: '取值（下拉可选已有地图里出现过的）' });
      }
      nameEl.addEventListener('focus', () => app.beginAction());
      nameEl.addEventListener('input', () => { app.beginAction(); p.name = nameEl.value.trim() || p.name; app.touch({ invalidate: false }); });
      nameEl.addEventListener('change', () => app.commitAction());
      nameEl.addEventListener('blur', () => app.commitAction());
      typeEl.addEventListener('change', () => {
        app.beginAction();
        p.type = typeEl.value;
        if (p.type === 'bool') p.value = (p.value === true || p.value === 'true' || p.value === 1 || p.value === '1');
        else if (p.type === 'int') p.value = Math.round(Number(p.value) || 0);
        else if (p.type === 'float') p.value = Number(p.value) || 0;
        else p.value = String(p.value);
        app.touch({ invalidate: false }); app.commitAction(); UI.renderInspector();
      });
      if (p.type === 'bool') valEl.addEventListener('change', () => { app.beginAction(); p.value = valEl.checked; app.touch({ invalidate: false }); app.commitAction(); });
      else {
        valEl.addEventListener('focus', () => app.beginAction());
        valEl.addEventListener('input', () => {
          app.beginAction();
          if (p.type === 'int') { const n = parseInt(valEl.value, 10); p.value = isFinite(n) ? n : 0; }
          else if (p.type === 'float') { const n = parseFloat(valEl.value); p.value = isFinite(n) ? n : 0; }
          else p.value = valEl.value;
          app.touch({ invalidate: false });
        });
        valEl.addEventListener('change', () => app.commitAction());
        valEl.addEventListener('blur', () => app.commitAction());
      }
      const del = h('button', { class: 'prop-del', title: '删除该属性', onclick: () => { app.beginAction(); list.splice(list.indexOf(p), 1); app.touch({ invalidate: false }); app.commitAction(); UI.renderInspector(); } }, '✕');
      wrap.appendChild(h('div', { class: 'prop-row' }, nameEl, typeEl, valEl, del));
    }
    wrap.appendChild(h('div', { class: 'btn-row' }, h('button', {
      class: 'btn sm', onclick: () => { app.beginAction(); list.push({ name: 'prop' + (list.length + 1), type: 'string', value: '' }); app.touch({ invalidate: false }); app.commitAction(); UI.renderInspector(); },
    }, '＋ 添加属性')));
    return wrap;
  }

  // ---------------- 对象检查器 ----------------
  function typeTag(obj) {
    const t = obj.type || (obj.gid ? 'img' : 'object');
    let cls = 'obj-tag';
    if (t === 'warp') cls += ' warp'; else if (t === 'checkpoint' || t === 'respawn_area') cls += ' checkpoint'; else if (t === 'shortcut') cls += ' shortcut';
    else if (t !== 'spawn_mobs') cls += ' generic';
    return { t, el: h('span', { class: cls }, t) };
  }
  const TYPE_NAMES = { spawn_mobs: '生成区', checkpoint: '重生点', warp: '传送门', shortcut: '密道矩形', spawn_drops: '掉落区', img: '装饰图块', smart: '智能生成区' };

  function objectSection(sel) {
    const obj = sel.obj, layer = sel.layer, doc = app.doc, db = app.db;
    const tag = typeTag(obj);
    const sec = h('div', { class: 'insp-section' });
    sec.appendChild(h('div', { class: 'insp-title' },
      h('span', null, (TYPE_NAMES[obj.type] || (obj.gid ? '装饰图块' : '对象')), tag.el, h('span', { class: 'hint', style: 'font-weight:400;margin-left:6px' }, '#' + obj.id)),
      h('button', { class: 'btn sm danger', title: '删除选中对象 (Delete)', onclick: () => app.deleteSelectedObject() }, '删除')));
    sec.appendChild(h('div', { class: 'info-line' }, '所在图层：', h('b', null, layer.name), ' · 点击空白取消选择'));

    const isPoly = !!(obj.polygon && obj.polygon.length);
    const isPoint = !!obj.point || (!isPoly && !obj.width && !obj.height && ['warp', 'dev_flower', 'warp_destination', 'rift_location'].includes(obj.type));
    const isImg = !!obj.gid;
    const t = obj.type || '';

    // 名称 / 类型
    const meta = app.meta || {};
    if (t === 'spawn_mobs') {
      const presets = meta.spawnPresets || [];
      if (presets.length) {
        const sel = h('select', { class: 'input' });
        sel.appendChild(h('option', { value: '' }, '套用生成区预设（从已有地图提取，共 ' + presets.length + ' 个）…'));
        presets.forEach((p, i) => sel.appendChild(h('option', { value: String(i) }, p.label + '  ×' + p.count)));
        sel.addEventListener('change', () => {
          const i = parseInt(sel.value, 10);
          if (!isFinite(i) || !presets[i]) return;
          app.beginAction();
          obj.properties = app.spawnPropsFromValues(presets[i].values);
          app.touch({ invalidate: false }); app.commitAction(); UI.renderInspector();
          UI.toast('已套用预设：' + presets[i].label);
        });
        sec.appendChild(field('生成区预设（自动从 assets 内已有地图提取）', sel));
      }
      const ta = h('textarea', { class: 'input mono', spellcheck: 'false', placeholder: 'rock:0.25;\nant_soldier:1;\ngarden:1;' });
      ta.value = propVal(obj, 'mobs', '');
      bind(ta, (e) => setStr(obj, 'mobs', e.value, false));
      sec.appendChild(field('mobs · 物种权重串（每行/分号一项，格式 物种:权重;）', ta));
      // 物种候选（从已有地图 + registry.js 提取）：点一下追加 `物种:1;`
      const species = meta.speciesList || [];
      if (species.length) {
        const chips = h('div', { class: 'species-chips' });
        for (const sp of species.slice(0, 20)) {
          chips.appendChild(h('button', {
            class: 'sp-chip', type: 'button', title: sp.slug + (sp.name ? '（' + sp.name + '）' : '') + ' · 地图出现 ' + sp.count + ' 次' + (sp.weights.length ? ' · 权重 ' + sp.weights.slice(0, 4).join('/') : ''),
            onclick: () => {
              app.beginAction();
              const cur = ta.value;
              const sep = cur && !/[;\n]\s*$/.test(cur) ? '\n' : '';
              ta.value = cur + sep + sp.slug + ':1;';
              setStr(obj, 'mobs', ta.value, false);
              app.touch({ invalidate: false }); app.commitAction();
            },
          }, sp.slug));
        }
        sec.appendChild(chips);
      }
      const dl = (name) => addDatalist(sec, meta.propValues ? meta.propValues('spawn_mobs', name) : []);
      const dlDiff = dl('difficulty'), dlDen = dl('density'), dlDelay = dl('extra_spawn_delay'), dlTeam = dl('team'), dlForce = dl('force_rarity'), dlMax = dl('max_rarity');
      const row1 = h('div', { class: 'field-row' });
      row1.appendChild(field('difficulty 难度', numInput(propVal(obj, 'difficulty', ''), (v) => setNum(obj, 'difficulty', v, 'float'), 'float', dlDiff)));
      row1.appendChild(field('density 密度', numInput(propVal(obj, 'density', ''), (v) => setNum(obj, 'density', v, 'float'), 'float', dlDen)));
      sec.appendChild(row1);
      const row2 = h('div', { class: 'field-row' });
      row2.appendChild(field('extra_spawn_delay', numInput(propVal(obj, 'extra_spawn_delay', ''), (v) => setNum(obj, 'extra_spawn_delay', v, 'float'), 'float', dlDelay)));
      row2.appendChild(field('team 阵营', numInput(propVal(obj, 'team', ''), (v) => setNum(obj, 'team', v, 'int'), 'int', dlTeam)));
      sec.appendChild(row2);
      const row3 = h('div', { class: 'field-row' });
      row3.appendChild(field('force_rarity', numInput(propVal(obj, 'force_rarity', ''), (v) => setNum(obj, 'force_rarity', v, 'int'), 'int', dlForce)));
      row3.appendChild(field('max_rarity', numInput(propVal(obj, 'max_rarity', ''), (v) => setNum(obj, 'max_rarity', v, 'int'), 'int', dlMax)));
      sec.appendChild(row3);
    } else if (t === 'checkpoint' || t === 'respawn_area') {
      const dlLv = addDatalist(sec, meta.checkpointLevels ? [...meta.checkpointLevels.keys()].sort((a, b) => Number(a) - Number(b)) : []);
      const row = h('div', { class: 'field-row' });
      row.appendChild(field('level 复活等级', numInput(propVal(obj, 'level', ''), (v) => setNum(obj, 'level', v, 'int'), 'int', dlLv)));
      row.appendChild(h('div'));
      sec.appendChild(row);
    } else if (t === 'warp') {
      sec.appendChild(field('name 本图门名（别的图的 warp_point 指向它）', strInput(obj.name || '', (v) => { obj.name = v; })));
      const mapNames = [...(meta.warpMaps ? meta.warpMaps.keys() : [])];
      for (const m of (app.db && app.db.maps) || []) if (!mapNames.includes(m.name)) mapNames.push(m.name);
      const dlMap = addDatalist(sec, mapNames);
      const dlWp = addDatalist(sec, meta.warpPoints ? [...meta.warpPoints.keys()] : []);
      const row = h('div', { class: 'field-row' });
      row.appendChild(field('map 目标地图', strInput(propVal(obj, 'map', ''), (v) => setStr(obj, 'map', v, false), 'garden', dlMap)));
      row.appendChild(field('warp_point 目标门名', strInput(propVal(obj, 'warp_point', ''), (v) => setStr(obj, 'warp_point', v, false), 'to_garden', dlWp)));
      sec.appendChild(row);
      const en = getEntry(obj, 'enabled');
      if (en) {
        sec.appendChild(h('label', { class: 'check-field' }, checkInput(en.value === true || en.value === 'true', (v) => { en.value = v; }), 'enabled（门是否启用）'));
      }
    } else if (t === 'shortcut') {
      sec.appendChild(field('name（可空）', strInput(obj.name || '', (v) => { obj.name = v; })));
    } else if (!isImg) {
      const row0 = h('div', { class: 'field-row' });
      row0.appendChild(field('type 类型', strInput(obj.type || '', (v) => { obj.type = v.trim(); }, 'spawn_mobs / rect / …')));
      row0.appendChild(field('name 名称', strInput(obj.name || '', (v) => { obj.name = v; })));
      sec.appendChild(row0);
    }

    // 几何：坐标 / 尺寸 / 旋转
    if (isImg) {
      const tt = db.tileFromGid(obj.gid, doc);
      const line = h('div', { class: 'info-line' }, '图块：', h('b', null, tt ? tt.tile.name : '未知 gid ' + obj.gid),
        tt ? ' · ' + tt.tile.material + ' · ' + String(tt.tsjRel || '').split('/').pop() : '');
      line.appendChild(h('button', { class: 'btn sm', style: 'margin-left:6px', title: '从装饰瓦片选择器里换一个花 / 叶 / 装饰图块', onclick: () => UI.showDecoModal({ replaceObj: obj }) }, '更换装饰…'));
      sec.appendChild(line);
    }
    const geo = h('div', { class: 'field-row' });
    geo.appendChild(field('x', numInput(Math.round(obj.x * 100) / 100, (v) => { const n = parseFloat(v); if (isFinite(n)) obj.x = n; })));
    geo.appendChild(field('y', numInput(Math.round(obj.y * 100) / 100, (v) => { const n = parseFloat(v); if (isFinite(n)) obj.y = n; })));
    sec.appendChild(geo);
    if (!isPoly && !isPoint) {
      const geo2 = h('div', { class: 'field-row three' });
      geo2.appendChild(field('width', numInput(Math.round((obj.width || 0) * 100) / 100, (v) => { const n = parseFloat(v); if (isFinite(n) && n >= 0) obj.width = n; })));
      geo2.appendChild(field('height', numInput(Math.round((obj.height || 0) * 100) / 100, (v) => { const n = parseFloat(v); if (isFinite(n) && n >= 0) obj.height = n; })));
      geo2.appendChild(field('rotation°', numInput(obj.rotation || 0, (v) => { const n = parseFloat(v); if (isFinite(n)) obj.rotation = n; })));
      sec.appendChild(geo2);
    }
    if (isPoly) {
      sec.appendChild(h('div', { class: 'info-line' }, '多边形顶点：', h('b', null, obj.polygon.length + ' 个'), ' · 选择工具下拖动顶点；双击边加点，Alt+点顶点删点'));
    } else if (isPoint) {
      sec.appendChild(h('div', { class: 'info-line' }, '点对象：选择工具下直接拖动移动（开启吸附时落到瓦片中心）'));
    }

    // 其余自定义属性（上面专用表单已覆盖的字段不重复列出）
    const known = new Set();
    if (t === 'spawn_mobs') ['mobs', 'density', 'difficulty', 'extra_spawn_delay', 'team', 'force_rarity', 'max_rarity'].forEach((k) => known.add(k));
    else if (t === 'checkpoint' || t === 'respawn_area') known.add('level');
    else if (t === 'warp') ['map', 'warp_point', 'enabled'].forEach((k) => known.add(k));
    sec.appendChild(h('div', { class: 'field-label', style: 'margin:8px 0 4px' }, known.size ? '其它属性（properties）' : '对象属性（properties）'));
    sec.appendChild(propsEditor(obj, known));
    return sec;
  }

  // ---------------- 图层 / 地图检查器 ----------------
  function layerSection(layer) {
    const db = app.db, doc = app.doc;
    const sec = h('div', { class: 'insp-section' });
    sec.appendChild(h('div', { class: 'insp-title' }, h('span', null, '当前图层'), h('span', { class: 'hint', style: 'font-weight:400' }, layer.kind === 'tile' ? '材质图层' : layer.kind === 'object' ? '对象图层' : '其他图层')));
    const row = h('div', { class: 'field-row' });
    row.appendChild(field('图层名', strInput(layer.name || '', (v) => { layer.name = v; })));
    if (layer.kind === 'tile') {
      const mat = layer.mat ? db.materials.get(layer.mat) : null;
      const options = [{ value: '', label: '（空 / 未指定）' }].concat(db.materialList.filter((m) => !m.hidden || m.key === layer.mat).map((m) => ({ value: m.key, label: m.label + '  (' + m.key + ')' })));
      row.appendChild(field('材质', selectInput(layer.mat || '', options, (v) => { layer.mat = v || null; }, true)));
      sec.appendChild(row);
      if (mat) {
        const role = DOC().matRole(mat);
        sec.appendChild(h('div', { class: 'info-line' }, '绘制方式：', h('b', null, role === 'ground' ? '地面材质' : role === 'overlay' ? (DOC().isErodeMat(mat) ? '叠层材质（侵蚀描边）' : '叠层材质（无描边）') : '墙体材质'),
          role === 'ground' ? ' · 整格铺，变体 ' + mat.variants.length + ' 种 · 涂抹时清掉该格上方图层（从墙体中抠出地面）'
          : role === 'overlay' ? (DOC().isErodeMat(mat) ? ' · 叠加在表面，不清除下方墙体/水体；按整格自动侵蚀描边（密道树叶 / 藤蔓 / 海草 / 通风叶）' : ' · 整格叠加在最上面，无描边，不清除下方水体或墙体（桥 / 装饰图块）')
          : ' · 整格绘制 · 导出/渲染时边缘按相邻格自动向内侵蚀（半格 / 三格 / 单角）· 涂抹时替换同格其它墙体，地面层保留当底板'));
      }
      sec.appendChild(h('label', { class: 'check-field' }, checkInput(layer.visible !== false, (v) => { layer.visible = v; }), 'visible（隐藏后不渲染、不参与碰撞）'));
      sec.appendChild(h('label', { class: 'check-field' }, checkInput(DOC().getProp(layer, 'collisions') !== false, (v) => {
        if (v) { const p = getEntry(layer, 'collisions'); if (p) layer.properties.splice(layer.properties.indexOf(p), 1); }
        else DOC().setProp(layer, 'collisions', false, 'bool');
      }), 'collisions（取消勾选 = 贴图不参与碰撞，可做「密道」）'));
      sec.appendChild(h('label', { class: 'check-field' }, checkInput(DOC().getProp(layer, 'force_minimap_collisions') === true, (v) => {
        if (v) DOC().setProp(layer, 'force_minimap_collisions', true, 'bool');
        else { const p = getEntry(layer, 'force_minimap_collisions'); if (p) layer.properties.splice(layer.properties.indexOf(p), 1); }
      }), 'force_minimap_collisions'));
    } else {
      sec.appendChild(row);
      sec.appendChild(h('label', { class: 'check-field' }, checkInput(layer.visible !== false, (v) => { layer.visible = v; }), 'visible'));
      if (layer.kind === 'object') sec.appendChild(h('div', { class: 'info-line' }, '对象数量：', h('b', null, (layer.objects || []).length)));
    }
    if (layer.kind !== 'other') {
      sec.appendChild(h('div', { class: 'field-label', style: 'margin:8px 0 4px' }, '图层属性（properties）'));
      sec.appendChild(propsEditor(layer));
    }
    return sec;
  }

  function mapSection() {
    const doc = app.doc;
    const sec = h('div', { class: 'insp-section' });
    sec.appendChild(h('div', { class: 'insp-title' }, h('span', null, '地图属性'), h('span', { class: 'hint', style: 'font-weight:400' }, doc.width + ' × ' + doc.height + ' 瓦片 · ' + doc.tilewidth + 'px')));
    sec.appendChild(field('地图名（保存文件名）', strInput(doc.name || '', (v) => { doc.name = v.trim() || doc.name; })));
    sec.appendChild(field('tileset 引用（相对 tmj 文件）', strInput(doc.tilesetSource || '', (v) => {
      doc.tilesetSource = v.trim() || doc.tilesetSource;
      if (!doc.tilesetsRaw || !doc.tilesetsRaw.length) doc.tilesetsRaw = [{ firstgid: doc.firstgid || 1, source: doc.tilesetSource }];
      else doc.tilesetsRaw[0].source = doc.tilesetSource;
    })));
    const tsList = doc.tilesetsRaw || [];
    if (tsList.length > 1) {
      const info = h('div', { class: 'info-line multi-ts' });
      info.appendChild(document.createTextNode('该地图引用 ' + tsList.length + ' 个瓦片库：'));
      for (const e of tsList) {
        const rel = app.db.tilesetRelFor ? app.db.tilesetRelFor(doc, e.source) : '';
        const ok = app.db.tilesets && app.db.tilesets.has(rel);
        info.appendChild(h('span', { class: 'ts-chip' + (ok ? '' : ' missing'), title: e.source + ' → ' + rel + (ok ? '' : '（当前素材库没有）') }, (e.firstgid || 1) + ' · ' + String(e.source || '').split('/').pop() + (ok ? '' : ' ✗')));
      }
      sec.appendChild(info);
    }
    sec.appendChild(h('div', { class: 'info-line' }, '文件：', h('b', null, doc.path || '（尚未保存）'), ' · 瓦片尺寸 ' + doc.tilewidth + 'px'));
    const om = (doc.editMode || 'tile') === 'offset';
    sec.appendChild(h('div', { class: 'info-line' }, '编辑模式：', h('b', null, om ? '偏移格模式' : '整格模式'),
      om ? ' · 格点偏移半格，直接编辑 ¼ 格表（无自动侵蚀）' : ' · 操作整格表，¼ 格表自动派生（边缘向内侵蚀）', ' ',
      h('button', { class: 'btn sm', onclick: () => app.setEditMode(om ? 'tile' : 'offset') }, om ? '切回整格模式' : '切到偏移格模式')));
    sec.appendChild(h('div', { class: 'field-label', style: 'margin:8px 0 4px' }, '地图属性（properties）'));
    sec.appendChild(propsEditor(doc));
    return sec;
  }

  UI.renderInspector = function () {
    els.inspector.innerHTML = '';
    if (!app.doc || !app.db) { els.inspector.appendChild(h('div', { class: 'empty-tip' }, '打开或新建一张地图后，这里显示对象 / 图层 / 地图属性。')); return; }
    const sel = app.getSelObj();
    if (sel) els.inspector.appendChild(objectSection(sel));
    const layer = app.doc.stack.find((l) => l.id === app.state.selLayerId);
    if (layer) els.inspector.appendChild(layerSection(layer));
    els.inspector.appendChild(mapSection());
  };

  // ---------------- 状态栏 ----------------
  UI.updateStatus = function () {
    const appDoc = app.doc;
    if (!appDoc) { els.stCoord.textContent = '—'; els.stTool.textContent = '—'; els.stZoom.textContent = '—'; els.stInfo.textContent = '未打开地图'; return; }
    const cur = app.cursor;
    if (cur && cur.x != null) {
      const tx = Math.floor(cur.x / appDoc.tilewidth), ty = Math.floor(cur.y / appDoc.tileheight);
      const inMap = tx >= 0 && ty >= 0 && tx < appDoc.width && ty < appDoc.height;
      const om0 = (appDoc.editMode || 'tile') === 'offset';
      els.stCoord.innerHTML = '瓦片 <b>(' + tx + ', ' + ty + ')</b>' + (om0 ? ' · 偏移格 <b>(' + Math.round(cur.x / appDoc.tilewidth) + ', ' + Math.round(cur.y / appDoc.tileheight) + ')</b>' : '') + ' · 世界 <b>(' + Math.round(cur.x) + ', ' + Math.round(cur.y) + ')</b>' + (inMap ? '' : ' · 图外');
    } else els.stCoord.textContent = '把光标移到地图上查看坐标';
    const TOOL_NAMES = { select: '选择', brush: '画笔', eraser: '橡皮', rect: '矩形', bucket: '油漆桶', picker: '吸管', pan: '平移', 'create-rect': '拖拽创建', 'create-point': '点击创建', 'create-poly': '画生成区多边形' };
    const layer = app.getActiveTileLayer ? app.getActiveTileLayer() : null;
    const mat = layer && layer.mat && app.db ? app.db.materials.get(layer.mat) : null;
    const om = (appDoc.editMode || 'tile') === 'offset';
    let toolTxt = (om ? '【偏移格】' : '【整格】') + '工具：' + (TOOL_NAMES[app.state.tool] || app.state.tool);
    if (mat && ['brush', 'eraser', 'rect'].includes(app.state.tool)) {
      const role = DOC().matRole(mat);
      const offE = om && DOC().isErodeMat(mat);
      toolTxt += ' · 材质：' + mat.label + '（' + layer.name + '）· ' + (offE ? '直接编辑 ¼ 表（无侵蚀）' : role === 'ground' ? '地面 → 涂抹即抠出地面（清掉上方图层）' : role === 'overlay' ? (DOC().isErodeMat(mat) ? '叠层 → 叠加在表面（自动侵蚀描边，不清下方）' : '叠层 → 叠加在表面（无描边，不清下方）') : '墙体 → 添加墙体（边缘自动侵蚀，替换同格其它墙体）') + (app.state.brushSize > 1 ? ' · 笔刷 ' + app.state.brushSize + '×' + app.state.brushSize : '');
    } else if (mat && app.state.tool === 'bucket') toolTxt += ' · 填充为：' + mat.label + '（' + (DOC().matRole(mat) === 'ground' ? '地面' : DOC().matRole(mat) === 'overlay' ? '叠层' : '墙体') + '）';
    if (app.state.tool === 'create-poly') { const n = app.state.polyPts ? app.state.polyPts.length : 0; toolTxt += ' · 已画 ' + n + ' 个节点（点回第一个节点 / 双击 / Enter 闭合，Backspace 撤销上一点，Esc 取消）'; }
    else if (app.state.pendingAdd === 'smart') toolTxt += ' · 拖拽矩形框选可站立 ¼ 格（材质：' + (app.state.smart && app.state.smart.matKey ? ((app.db.materials.get(app.state.smart.matKey) || {}).label || app.state.smart.matKey) : '任意') + '，Esc 取消）';
    else if (app.state.pendingAdd === 'deco' && app.state.decoTile) toolTxt += ' · 放置装饰「' + app.state.decoTile.name + '」：点击地图放置（Alt 不吸附网格，Esc 结束）';
    else if (app.state.pendingAdd) toolTxt += ' · 正在创建：' + (TYPE_NAMES[app.state.pendingAdd] || app.state.pendingAdd) + '（Esc 取消）';
    els.stTool.textContent = toolTxt;
    els.stZoom.textContent = '缩放 ' + (app.view.zoom * 100).toFixed(app.view.zoom < 0.1 ? 1 : 0) + '%（一格 ' + Math.round(appDoc.tilewidth * app.view.zoom) + 'px）';
    els.stInfo.textContent = appDoc.width + '×' + appDoc.height + ' 瓦片 · ' + appDoc.stack.length + ' 图层 · ' + (om ? '偏移格模式' : '整格模式') + ' · ' + (app.state.mode === 'collision' ? '黑白碰撞' : '实际效果');
    UI.updateDirty();
  };

  UI.renderAll = function () {
    UI.renderChrome();
    if (!app.doc || !app.db) { els.layerList.innerHTML = ''; els.matPalette.innerHTML = ''; els.variantRow.innerHTML = ''; els.inspector.innerHTML = '<div class="empty-tip">打开或新建一张地图后，这里显示对象 / 图层 / 地图属性。</div>'; UI.updateStatus(); return; }
    UI.renderLayers();
    UI.renderMaterials();
    UI.renderVariants();
    UI.renderInspector();
    UI.updateStatus();
  };

  // 供 app 调用：切换当前图层后只刷新列表/材质/检查器
  UI.refreshPanels = function () { if (!app.doc) return; UI.renderLayers(); UI.renderMaterials(); UI.renderVariants(); UI.renderInspector(); UI.updateStatus(); };

  ME.UI = UI;
})();
