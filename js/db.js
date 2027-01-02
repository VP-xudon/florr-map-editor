// db.js — 瓦片数据库（tileset database folder）解析
//
// 「数据库文件夹」= 一个包含瓦片库（*.tsj）与瓦片图片（SVG）的目录，例如 assets/static/tiles。
// 编辑器完全由它驱动，不写死任何材质清单：
//   · 每张瓦片按文件名解析材质与变体：<材质>[_<形状>][_<变体>].svg（如 castle_tri_0、organic_wall_l_0）
//   · 每个瓦片的「四象限覆盖」优先取 corner wangset 的 wangid；没有 wangset 的瓦片把 SVG 画到
//     小画布上按 alpha 采样（覆盖 > 32% 即算该象限被占据）。
//   · 于是「一个瓦片 = 4 个四分之一格」的模型对任何同格式 tileset 都成立：
//       - 整格材质：所有瓦片都覆盖 4 个象限（草地、沙地、各种地板…），按变体整格铺
//       - 四分之一格材质：拥有全部 13 种非对角图案（墙体类：城堡/泥土/水/小屋…）
//       - 部分材质：只有一部分图案（树叶/海草/藤蔓/沙地边缘…），缺的图案按「最接近」回退
//   · 碰撞多边形直接取 tileset 每个 tile 的 objectgroup（与 js/map.js 的 loadGardenData 同口径）。
//
// 多瓦片库：官方新版地图一张图会引用多个 tsj（garden.tsj / ant_hell.tsj / desert.tsj …），
// 所以这里加载 assets 里（或在线素材库里）全部 *.tsj：
//   · 每张瓦片有全局 uid（db.tilesById 以 uid 索引，渲染 / 碰撞 / 翻转缓存都用它）；
//   · 材质按名字跨 tsj 合并（同名材质在任意 tsj 里的瓦片都并进来）；
//   · 地图里的 gid → 用 doc.tilesetsRaw（firstgid + source）定位到具体 tsj 的本地 tile id；
//   · 导出时按 doc 里已有的 tsj 优先解析，缺的 tsj 由 db.ensureTilesetEntry 追加。
// 在线素材库：直接从 florr 官方 CDN（static.florr.io/<versionHash>/…，带 CORS）拉取，
//   只读（db.online = true），保存只能导出到本地。
'use strict';
(function () {
  const ME = (window.ME = window.ME || {});

  const SHAPE_TOKENS = new Set(['c', 'l', 'r', 't', 'b', 'tl', 'tr', 'bl', 'br', 'tri', 'tli', 'bri', 'bli']);
  const ALL_PATTERNS = [];
  for (let i = 1; i < 16; i++) if (i !== 5 && i !== 10) ALL_PATTERNS.push(i); // 5=TR+BL, 10=TL+BR 是对角图案，任何瓦片都表达不了

  // 图案位：TL=8 TR=4 BR=2 BL=1
  const QUAD_BITS = [[8, 0, 0], [4, 1, 0], [2, 1, 1], [1, 0, 1]];

  const MATERIAL_LABELS = {
    grass: '草地', grass2: '苔草', desert: '沙地', ocean: '海地', pvp: '竞技场地面', hel: '地狱地面',
    dirt: '泥土', dirt2: '碎土', castle: '城堡墙', water: '水', cobblestone: '石板路',
    wood: '木板', worm: '虫巢地面', factory_floor: '工厂地板', pyramid_floor: '金字塔地板',
    sewage: '下水道墙', pyramid_wall: '金字塔墙', grate: '铁格栅', hut: '茅屋墙', organic_wall: '有机墙',
    factory_wall: '工厂墙', bush: '灌木', coral: '珊瑚', scliff: '沙崖', foliage: '树叶', vent: '通风叶',
    seaweed: '海草', vine: '藤蔓', bridge: '桥', anthole: '蚁穴', fire_anthole: '火蚁穴',
    termite_mound: '白蚁丘', sewer_entrance: '下水道入口', sewer_entrance2: '下水道入口2',
    factory_entrance: '工厂入口', factory_exit: '工厂出口', cellar_door: '地窖门', pyramid: '金字塔',
    root: '树根', tumbleweed: '风滚草',
  };
  const LABEL_KEYS = Object.keys(MATERIAL_LABELS).sort((a, b) => b.length - a.length);
  function materialLabel(key) {
    if (MATERIAL_LABELS[key]) return MATERIAL_LABELS[key];
    for (const k of LABEL_KEYS) if (key.indexOf(k) === 0) return MATERIAL_LABELS[k] + key.slice(k.length);
    return key;
  }

  function parseTileName(name) {
    const p = String(name).split('_');
    let variant = 0;
    if (p.length > 1 && /^\d+$/.test(p[p.length - 1])) variant = parseInt(p.pop(), 10);
    let shape = null;
    if (p.length > 1 && SHAPE_TOKENS.has(p[p.length - 1])) shape = p.pop();
    return { material: p.join('_'), shape, variant };
  }

  // 与 js/map.js 的 transformTiledPoint 完全一致（Tiled 翻转位：1=H 2=V 4=D）
  function transformPoint(x, y, flags) {
    if (flags & 4) { const t = x; x = y; y = t; }
    if (flags & 1) x = 1 - x;
    if (flags & 2) y = 1 - y;
    return [x, y];
  }
  // 把「基础四象限图案」按翻转位映射成实际屏幕上的图案
  function transformMask(mask, flags) {
    if (!mask) return 0;
    let out = 0;
    for (const [bit, x0, y0] of QUAD_BITS) {
      if (!(mask & bit)) continue;
      const [x, y] = transformPoint(x0, y0, flags);
      out |= y === 0 ? (x === 0 ? 8 : 4) : (x === 0 ? 1 : 2);
    }
    return out;
  }
  function flipRawBits(flags) {
    let b = 0;
    if (flags & 1) b |= 0x80000000;
    if (flags & 2) b |= 0x40000000;
    if (flags & 4) b |= 0x20000000;
    return b >>> 0;
  }
  function flagsFromRaw(raw) {
    return ((raw & 0x80000000) ? 1 : 0) | ((raw & 0x40000000) ? 2 : 0) | ((raw & 0x20000000) ? 4 : 0);
  }
  function popcount(n) { let c = 0; while (n) { n &= n - 1; c++; } return c; }

  function pointInPolygon(x, y, polygon) {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const xi = polygon[i][0], yi = polygon[i][1], xj = polygon[j][0], yj = polygon[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  // 取一个瓦片在 tileset 里的碰撞多边形（归一化到 0..1 的瓦片局部坐标）
  function parseCollisionShapes(tile, tsj) {
    const objects = tile.objectgroup && tile.objectgroup.objects;
    if (!objects || !objects.length) return null;
    const tw = tsj.tilewidth || 256, th = tsj.tileheight || 256;
    return objects.map((object) => {
      const rotation = (object.rotation || 0) * Math.PI / 180;
      const points = object.polygon
        ? object.polygon.map((pt) => [pt.x, pt.y])
        : [[0, 0], [object.width, 0], [object.width, object.height], [0, object.height]];
      const cos = Math.cos(rotation), sin = Math.sin(rotation);
      return points.map(([x, y]) => {
        const px = (object.x || 0) + x, py = (object.y || 0) + y;
        return [(px * cos - py * sin) / tw, (px * sin + py * cos) / th];
      });
    });
  }

  function loadImage(url, cors) {
    return new Promise((resolve) => {
      if (!url) { resolve(null); return; }
      const img = new Image();
      if (cors) img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  // 把一个瓦片画到 48×48 小画布上：算四象限 alpha 覆盖率 + 平均色
  function sampleTile(img) {
    const N = 48, Q = 24;
    const cv = document.createElement('canvas');
    cv.width = cv.height = N;
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.clearRect(0, 0, N, N);
    try { c.drawImage(img, 0, 0, N, N); } catch (e) { /* ignore */ }
    let data;
    try { data = c.getImageData(0, 0, N, N).data; } catch (e) { return { cov: [0, 0, 0, 0], color: '#555' }; }
    const cov = [0, 0, 0, 0]; // TL TR BL BR
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = (y * N + x) * 4;
        if (data[i + 3] > 40) {
          cov[(y < Q ? 0 : 2) + (x < Q ? 0 : 1)]++;
          r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
        }
      }
    }
    const per = Q * Q;
    return {
      cov: cov.map((v) => v / per),
      color: n ? 'rgb(' + Math.round(r / n) + ',' + Math.round(g / n) + ',' + Math.round(b / n) + ')' : '#555',
    };
  }

  const joinRel = (a, b) => (a ? a + '/' + b : b);
  function normRel(base, p) {
    const out = String(base || '').split('/').filter(Boolean);
    for (const seg of String(p || '').replace(/\\/g, '/').split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') out.pop(); else out.push(seg);
    }
    return out.join('/');
  }
  function dirOf(rel) {
    const s = String(rel || '').replace(/\\/g, '/');
    const i = s.lastIndexOf('/');
    return i < 0 ? '' : s.slice(0, i);
  }
  function baseName(rel) {
    const s = String(rel || '').replace(/\\/g, '/');
    return s.slice(s.lastIndexOf('/') + 1);
  }
  function extractRegistryFromText(code) {
    try {
      const fn = new Function('window', String(code) + '\n;return (typeof window !== "undefined" && window.REGISTRY) || null;');
      const reg = fn({});
      if (!reg || !Array.isArray(reg.mobs)) return [];
      const out = [], seen = new Set();
      for (const m of reg.mobs) {
        const name = m && m.name ? String(m.name) : '';
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
        if (!slug || seen.has(slug)) continue;
        seen.add(slug);
        out.push({ slug, name });
      }
      return out;
    } catch (e) { return []; }
  }
  // 官方 i18n 生物名（Mobs/<slug>/Name=...）→ 与 registryMobs 相同格式
  function parseI18nMobs(text) {
    const out = [], seen = new Set();
    for (const line of String(text || '').split(/\r?\n/)) {
      const m = /^Mobs\/([A-Za-z0-9_]+)\/Name\s*=\s*(.+)$/.exec(line.trim());
      if (!m) continue;
      const slug = m[1].toLowerCase();
      if (seen.has(slug)) continue;
      seen.add(slug);
      out.push({ slug, name: m[2].trim() });
    }
    return out;
  }

  // 材质名汉化包（assets 里的 static/i18n/zh_CN/materials.txt）：
  //   Materials/<材质键>/Name=<中文名>   （也接受 Materials/<材质键>=<中文名>）
  function parseI18nMaterials(text) {
    const out = {};
    for (const line of String(text || '').split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t[0] === '#') continue;
      const m = /^(?:Materials?|Tiles?)\/([^/=\s]+)(?:\/Name)?\s*=\s*(.+)$/.exec(t);
      if (m) out[m[1]] = m[2].trim();
    }
    return out;
  }

  // ---------------- 在线素材库（florr 官方 CDN） ----------------
  // 官方站点 florr.io 首页里带 versionHash，静态资源在 https://static.florr.io/<hash>/…（CORS: *）。
  // 版本号来源优先级：本地服务 /api/editor/official → 同源 official.json（仓库定时更新）→ CORS 代理抓 florr.io 首页。
  const CANDIDATE_MAPS = [
    'a', 'ant_hell', 'ant_hole1', 'ant_hole2', 'ant_hole3', 'ant_hole4', 'ant_hole5', 'b',
    'battle_royale', 'crystal_room', 'desert', 'factory', 'garden', 'hel', 'jungle', 'ocean',
    'pvp1', 'pvp2', 'pvp3', 'sewers', 'training_grounds', 'worm',
    'br/main', 'br/ant_hell', 'br/factory', 'br/hel', 'br/ocean', 'br/sewers', 'br/victory',
  ];
  const CANDIDATE_TSJS = [
    'static/tiles/tileset.tsj', 'static/tiles/garden.tsj', 'static/tiles/ant_hell.tsj', 'static/tiles/arena.tsj',
    'static/tiles/desert.tsj', 'static/tiles/factory.tsj', 'static/tiles/jungle.tsj', 'static/tiles/ocean.tsj',
    'static/tiles/pyramid.tsj', 'static/tiles/sewers.tsj', 'static/tiles/hel.tsj', 'static/tiles/shipwreck.tsj',
    'static/tiles/worm.tsj',
  ];
  const ONLINE_DIR = '在线素材库（florr 官方 CDN）';
  const ONLINE_META_MAPS = ['garden', 'br/main', 'training_grounds', 'pvp1', 'a', 'b', 'desert'];

  function parseOfficialHash(html) {
    const s = String(html || '');
    const m = /versionHash\s*=\s*["']([0-9a-f]{40})["']/.exec(s) || /baseHref\s*=\s*["']\/\/static\.florr\.io\/([0-9a-f]{40})\//.exec(s);
    return m ? m[1] : null;
  }
  function makeSem(limit) {
    let active = 0;
    const q = [];
    const next = () => {
      if (active >= limit || !q.length) return;
      active++;
      const job = q.shift();
      Promise.resolve().then(job.fn).then(job.resolve, job.reject).finally(() => { active--; next(); });
    };
    return (fn) => new Promise((resolve, reject) => { q.push({ fn, resolve, reject }); next(); });
  }
  async function mapPool(items, limit, fn) {
    const out = new Array(items.length);
    let idx = 0;
    const workers = [];
    for (let k = 0; k < Math.min(limit, items.length); k++) {
      workers.push((async () => {
        for (;;) {
          const i = idx++;
          if (i >= items.length) return;
          try { out[i] = await fn(items[i], i); } catch (e) { out[i] = null; }
        }
      })());
    }
    await Promise.all(workers);
    return out;
  }

  async function fetchHashViaProxies() {
    // 浏览器直连 florr.io 首页没有 CORS，退回公开 CORS 代理（可能被 Cloudflare 质询 / 限流，仅作兜底）
    const list = [
      ['raw', 'https://api.allorigins.win/raw?url=' + encodeURIComponent('https://florr.io/')],
      ['json', 'https://api.allorigins.win/get?url=' + encodeURIComponent('https://florr.io/')],
      ['raw', 'https://api.codetabs.com/v1/proxy/?quest=' + encodeURIComponent('https://florr.io/')],
      ['raw', 'https://r.jina.ai/https://florr.io/'],
    ];
    for (const [kind, u] of list) {
      try {
        const r = await fetch(u, { cache: 'no-store' });
        if (!r.ok) continue;
        let txt = await r.text();
        if (kind === 'json') { try { txt = JSON.parse(txt).contents || ''; } catch (e) { txt = ''; } }
        const h = parseOfficialHash(txt);
        if (h) return h;
      } catch (e) { /* try next */ }
    }
    return null;
  }

  async function loadDatabaseOnline(opts, onProgress) {
    opts = opts || {};
    const prog = (done, total, text) => { if (onProgress) onProgress(done, total, text); };
    const serverMode = !!opts.server;
    let off = opts.official && opts.official.hash ? opts.official : null;
    const tryJson = async (url) => {
      try {
        const r = await fetch(url, { cache: 'no-store' });
        if (!r.ok) return null;
        const j = await r.json();
        return j && j.hash ? j : null;
      } catch (e) { return null; }
    };
    if (!off) {
      prog(-1, 0, '正在获取 florr 官方版本号…');
      if (serverMode) off = await tryJson('/api/editor/official');
      if (!off) off = await tryJson('./official.json?t=' + Date.now());
      if (!off) {
        const h = await fetchHashViaProxies();
        if (h) off = { hash: h, maps: CANDIDATE_MAPS.slice(), tsjs: CANDIDATE_TSJS.slice(), source: 'proxy' };
      }
      if (!off) throw new Error('无法获取 florr 官方版本号（official.json 缺失或网络不可用）');
    }
    const hash = String(off.hash);
    if (!/^[0-9a-f]{40}$/.test(hash)) throw new Error('官方版本号格式不正确');
    const base = 'https://static.florr.io/' + hash + '/';
    const proxyUrl = serverMode ? (rel) => '/api/editor/official-raw?hash=' + encodeURIComponent(hash) + '&path=' + encodeURIComponent(rel) : null;

    const textCache = new Map();
    async function fetchText(rel) {
      const r0 = String(rel).replace(/\\/g, '/');
      if (textCache.has(r0)) return textCache.get(r0);
      let resp = null, lastErr = null;
      try {
        resp = await fetch(base + r0, { cache: 'force-cache' });
        if (!resp.ok) { lastErr = new Error('HTTP ' + resp.status); resp = null; }
      } catch (e) { lastErr = e; }
      if (!resp && proxyUrl) {
        try {
          resp = await fetch(proxyUrl(r0));
          if (!resp.ok) { lastErr = new Error('HTTP ' + resp.status); resp = null; }
        } catch (e) { lastErr = e; }
      }
      if (!resp) throw lastErr || new Error('读取失败：' + r0);
      const txt = await resp.text();
      textCache.set(r0, txt);
      return txt;
    }

    // 1) 瓦片库列表（官方多瓦片库：tileset.tsj + 各区域 tsj）
    const fetchTsjList = async (tsjRels) => {
      let tsjDone = 0;
      prog(-1, 0, '正在读取官方瓦片库（0 / ' + tsjRels.length + '）…');
      const parsed = await mapPool(tsjRels, 6, async (rel) => {
        try {
          const txt = await fetchText(rel);
          const tsj = JSON.parse(txt);
          if (!tsj || !Array.isArray(tsj.tiles)) return null;
          return { rel, dir: dirOf(rel), tsj };
        } catch (e) { return null; }
        finally {
          tsjDone++;
          prog(-1, 0, '正在读取官方瓦片库（' + tsjDone + ' / ' + tsjRels.length + '）…');
        }
      });
      return parsed.filter(Boolean);
    };
    let tsjRels = (Array.isArray(off.tsjs) && off.tsjs.length ? off.tsjs : CANDIDATE_TSJS).slice();
    if (!tsjRels.includes('static/tiles/tileset.tsj')) tsjRels.unshift('static/tiles/tileset.tsj');
    let tilesetsList = await fetchTsjList(tsjRels);
    if (!tilesetsList.length && off.source !== 'proxy') {
      // 同源 official.json 里的版本号可能过期（官方更新后旧快照被删）：尝试用代理现抓一个最新版本号重试
      prog(-1, 0, '官方版本号可能已更新，正在重试…');
      const fresh = await fetchHashViaProxies();
      if (fresh && fresh !== hash) {
        const base2 = 'https://static.florr.io/' + fresh + '/';
        const rels2 = CANDIDATE_TSJS.slice();
        let done2 = 0;
        const parsed2 = await mapPool(rels2, 6, async (rel) => {
          try {
            const r = await fetch(base2 + rel, { cache: 'force-cache' });
            if (!r.ok) return null;
            const tsj = await r.json();
            if (!tsj || !Array.isArray(tsj.tiles)) return null;
            return { rel, dir: dirOf(rel), tsj };
          } catch (e) { return null; }
          finally { done2++; prog(-1, 0, '正在读取官方瓦片库（' + done2 + ' / ' + rels2.length + '）…'); }
        });
        const list2 = parsed2.filter(Boolean);
        if (list2.length) {
          // 重写 base / hash 供后续图片与地图读取
          return loadDatabaseOnline(Object.assign({}, opts, {
            official: { hash: fresh, base: base2, maps: off.maps, tsjs: rels2, updated: '', source: 'proxy' },
          }), onProgress);
        }
      }
    }
    if (!tilesetsList.length) throw new Error('官方瓦片库读取失败（static.florr.io 无法访问或版本号过期）');
    const primary = tilesetsList.find((t) => t.rel === 'static/tiles/tileset.tsj') || tilesetsList[0];

    // 2) 瓦片图片：fetch → blob URL（避免跨域画布污染，失败时走本地服务代理）
    const sem = makeSem(12);
    const imgCache = new Map();
    const loadTileImage = (dir, img) => {
      const rel = normRel(dir, img);
      if (imgCache.has(rel)) return imgCache.get(rel);
      const p = (async () => {
        let blob = null;
        try {
          const resp = await sem(async () => {
            let r = null;
            try { r = await fetch(base + rel, { cache: 'force-cache' }); if (!r.ok) r = null; } catch (e) { r = null; }
            if (!r && proxyUrl) { try { r = await fetch(proxyUrl(rel)); if (!r.ok) r = null; } catch (e) { r = null; } }
            return r;
          });
          if (resp) blob = await resp.blob();
        } catch (e) { blob = null; }
        if (!blob || !blob.size) return null;
        const url = URL.createObjectURL(blob);
        return await loadImage(url);
      })();
      imgCache.set(rel, p);
      return p;
    };

    // 3) 生物名单（官方 i18n mobs.txt）
    let registryMobs = [];
    try {
      const mobsTxt = await fetchText('static/i18n/en_US/mobs.txt');
      registryMobs = parseI18nMobs(mobsTxt);
    } catch (e) { registryMobs = []; }

    // 4) 地图列表（名称来自 official / 服务端探测）
    const mapNames = (Array.isArray(off.maps) && off.maps.length ? off.maps : CANDIDATE_MAPS).slice();
    const maps = mapNames.map((n) => ({ rel: 'static/maps/' + n + '.tmj', name: n, size: 0, mtime: 0, online: true }));
    const mapRelSet = new Set(maps.map((m) => m.rel));
    const metaMaps = ONLINE_META_MAPS.map((n) => 'static/maps/' + n + '.tmj').filter((r) => mapRelSet.has(r)).slice(0, 6);

    return buildDatabase({
      dir: ONLINE_DIR, abs: 'florr://online', staticMode: !serverMode, online: true, readOnly: true,
      tsj: primary.tsj, tsjRel: primary.rel, tsjDir: primary.dir, tilesetsList,
      maps, mapsDirDefault: 'static/maps', registryMobs, metaMaps,
      official: { hash, base, updated: off.updated || '', source: off.source || '' },
      tileUrl: (dir, img) => base + normRel(dir, img),
      loadTileImage,
      readText: async (rel) => fetchText(rel),
    }, onProgress);
  }

  // 本地服务模式：assets 文件夹路径由本地 node server.js 读取
  async function loadDatabase(dirArg, onProgress) {
    if (!dirArg) throw new Error('请选择一个 assets 文件夹');
    const resp = await fetch('/api/editor/assets?dir=' + encodeURIComponent(dirArg));
    let meta;
    try { meta = await resp.json(); } catch (e) { throw new Error('assets 接口返回异常'); }
    if (!resp.ok) throw new Error(meta && meta.error ? meta.error : 'assets 文件夹载入失败');
    let tilesetsList = null;
    if (Array.isArray(meta.tsjs) && meta.tsjs.length) {
      tilesetsList = meta.tsjs.filter((t) => t && t.tsj && Array.isArray(t.tsj.tiles)).map((t) => ({ rel: t.rel, dir: dirOf(t.rel), tsj: t.tsj }));
    }
    if (!tilesetsList || !tilesetsList.length) tilesetsList = [{ rel: meta.tsjRel || '', dir: meta.tsjDir || '', tsj: meta.tsj }];
    return buildDatabase(Object.assign({}, meta, {
      staticMode: false, online: false, readOnly: false,
      tilesetsList,
      tileUrl: (dir, img) => meta.assetBase + encodeURIComponent(joinRel(dir, img)),
      readText: async (rel) => {
        const r = await fetch('/api/editor/file?dir=' + encodeURIComponent(dirArg) + '&path=' + encodeURIComponent(rel));
        if (!r.ok) throw new Error('读取失败：' + rel);
        return r.text();
      },
    }), onProgress);
  }

  // 静态托管 / 纯浏览器模式：用户用文件夹选择器选本地 assets 文件夹，全部在浏览器内处理（不上传任何文件）
  async function loadDatabaseFromFiles(fileList, onProgress) {
    const files = new Map();
    let folderName = '';
    for (const f of Array.from(fileList || [])) {
      const full = String(f.webkitRelativePath || f.name).replace(/\\/g, '/');
      const parts = full.split('/');
      if (!folderName && parts.length > 1) folderName = parts[0];
      const rel = parts.length > 1 ? parts.slice(1).join('/') : parts[0];
      files.set(rel, f);
    }
    const tsjs = [], tmjs = [];
    let regFile = null;
    for (const [rel, f] of files) {
      const lower = rel.toLowerCase();
      if (lower.endsWith('.tsj')) tsjs.push({ rel, name: f.name });
      else if (lower.endsWith('.tmj')) tmjs.push({ rel, name: f.name.replace(/\.tmj$/i, ''), size: f.size, mtime: f.lastModified });
      else if (f.name.toLowerCase() === 'registry.js' && (!regFile || rel.split('/').length < regFile.split('/').length)) regFile = rel;
    }
    if (!tsjs.length) throw new Error('这个文件夹里没有找到瓦片库（*.tsj，例如 static/tiles/tileset.tsj）');
    tsjs.sort((a, b) => a.rel.localeCompare(b.rel));
    tmjs.sort((a, b) => a.rel.localeCompare(b.rel));
    const tsjDef = tsjs.find((t) => t.name.toLowerCase() === 'tileset.tsj') || tsjs[0];
    const tsjDir = dirOf(tsjDef.rel);
    const tilesetsList = [];
    for (const t of tsjs.slice(0, 32)) {
      try {
        const tsj = JSON.parse(await files.get(t.rel).text());
        if (tsj && Array.isArray(tsj.tiles)) tilesetsList.push({ rel: t.rel, dir: dirOf(t.rel), tsj });
      } catch (e) { /* 跳过损坏的 tsj */ }
    }
    if (!tilesetsList.length) throw new Error('瓦片库解析失败（缺少 tiles 数组）');
    const primary = tilesetsList.find((t) => t.rel === tsjDef.rel) || tilesetsList[0];
    let mapsDirDefault = 'static/maps';
    if (!tmjs.some((m) => m.rel.startsWith('static/maps/'))) {
      if (tmjs.length) mapsDirDefault = dirOf(tmjs[0].rel);
      else mapsDirDefault = files.has('maps/x') || [...files.keys()].some((k) => k.startsWith('maps/')) ? 'maps' : 'static/maps';
    }
    let registryMobs = [];
    if (regFile) registryMobs = extractRegistryFromText(await files.get(regFile).text());
    const urlCache = new Map();
    const dirLabel = folderName || 'assets';
    return buildDatabase({
      dir: dirLabel, abs: dirLabel, staticMode: true, online: false, readOnly: false,
      tsj: primary.tsj, tsjRel: primary.rel, tsjDir, tilesetsList,
      maps: tmjs, mapsDirDefault, registryMobs, tilesets: tsjs,
      tileUrl: (dir, img) => {
        const rel = normRel(dir, img);
        if (urlCache.has(rel)) return urlCache.get(rel);
        const f = files.get(rel);
        if (!f) return '';
        const u = URL.createObjectURL(f);
        urlCache.set(rel, u);
        return u;
      },
      readText: async (rel) => {
        const f = files.get(String(rel).replace(/\\/g, '/'));
        if (!f) throw new Error('文件不存在：' + rel);
        return f.text();
      },
    }, onProgress);
  }

  // 由 assets 元信息 + 瓦片图片 URL 解析器构建材质 / 图案 / 碰撞数据库（本地服务 / 文件夹 / 在线素材库共用）
  async function buildDatabase(meta, onProgress) {
    let primaryRel = meta.tsjRel || '';
    const list = (Array.isArray(meta.tilesetsList) && meta.tilesetsList.length)
      ? meta.tilesetsList
      : [{ rel: primaryRel, dir: meta.tsjDir || '', tsj: meta.tsj }];
    if (!list.length || !list[0].tsj) throw new Error('没有可用的瓦片库');

    // 收集所有瓦片任务
    const jobs = [];
    const tsjMap = new Map();
    let totalTiles = 0;
    for (const ent of list) {
      const tsj = ent.tsj;
      if (!tsj || !Array.isArray(tsj.tiles)) continue;
      const rel = ent.rel || '';
      const dir = ent.dir != null ? ent.dir : dirOf(rel);
      const wangMask = new Map();
      for (const ws of tsj.wangsets || []) {
        if (ws.type !== 'corner') continue;
        for (const wt of ws.wangtiles || []) {
          const w = wt.wangid || [];
          if (w.length < 8) continue;
          const m = (w[7] ? 8 : 0) | (w[1] ? 4 : 0) | (w[3] ? 2 : 0) | (w[5] ? 1 : 0);
          if (m) wangMask.set(wt.tileid, m);
        }
      }
      const set = { rel, dir, tsj, tilesById: new Map(), tiles: [], tilecount: tsj.tilecount || (tsj.tiles || []).length || 0, wangMask };
      tsjMap.set(rel, set);
      const tiles = tsj.tiles.filter((t) => t && t.image);
      totalTiles += tiles.length;
      for (const t of tiles) jobs.push({ set, t, tsj, wangMask });
    }
    if (!jobs.length) throw new Error('瓦片库里没有任何带 image 的瓦片');
    if (!tsjMap.has(primaryRel)) primaryRel = list.find((e) => tsjMap.has(e.rel)) ? list.find((e) => tsjMap.has(e.rel)).rel : tsjMap.keys().next().value;

    const primaryTsj = tsjMap.get(primaryRel).tsj;
    // 材质汉化：读取 assets 里的 i18n 材质包（缺文件时退回内置 MATERIAL_LABELS）
    let matLabels = {};
    try {
      if (meta.readText) matLabels = parseI18nMaterials(await meta.readText('static/i18n/zh_CN/materials.txt'));
    } catch (e) { matLabels = {}; }
    const db = {
      dir: meta.dir, abs: meta.abs, assetBase: meta.assetBase,
      staticMode: !!meta.staticMode, online: !!meta.online, readOnly: !!(meta.readOnly || meta.online),
      official: meta.official || null, metaMaps: meta.metaMaps || null,
      readText: meta.readText,
      tsj: primaryTsj, tsjRel: primaryRel, tsjDir: dirOf(primaryRel),
      tilesets: tsjMap, primaryTileset: tsjMap.get(primaryRel),
      maps: meta.maps || [], mapsDirDefault: meta.mapsDirDefault || 'static/maps', registryMobs: meta.registryMobs || [],
      tilewidth: primaryTsj.tilewidth || 256, tileheight: primaryTsj.tileheight || 256,
      tilesById: new Map(), tilesByName: new Map(), materials: new Map(), materialList: [],
      _flipCache: new Map(), _swatchCache: new Map(),
      transformPoint, transformMask, flipRawBits, flagsFromRaw, pointInPolygon, popcount,
      materialLabel: (key) => matLabels[key] || materialLabel(key),
    };

    let done = 0;
    const records = await Promise.all(jobs.map(async (job) => {
      const { set, t, tsj, wangMask } = job;
      const name = String(t.image).replace(/^.*[\\/]/, '').replace(/\.svg$/i, '');
      let img = null;
      if (meta.loadTileImage) img = await meta.loadTileImage(set.dir, t.image);
      else img = await loadImage(meta.tileUrl(set.dir, t.image), meta.cors);
      const parsed = parseTileName(name);
      let cov = [0, 0, 0, 0], color = '#555';
      if (img) { const s = sampleTile(img); cov = s.cov; color = s.color; }
      let mask = 0;
      if (wangMask.has(t.id)) mask = wangMask.get(t.id);
      else {
        if (cov[0] > 0.32) mask |= 8;
        if (cov[1] > 0.32) mask |= 4;
        if (cov[3] > 0.32) mask |= 2;
        if (cov[2] > 0.32) mask |= 1;
      }
      done++;
      if (onProgress) onProgress(done, totalTiles);
      const props = t.properties || [];
      const hasCover = props.some((q) => q.name === 'covers_everything' && (q.value === true || q.value === 'true'));
      return {
        id: t.id, tsjRel: set.rel, name, image: t.image, url: '', img, variant: parsed.variant, shape: parsed.shape,
        material: parsed.material, mask, cov, color,
        collision: parseCollisionShapes(t, tsj),
        props, hasCover, fromWang: wangMask.has(t.id),
      };
    }));

    // 分配全局 uid，并建立 tsj 本地 id / 全局 uid 两套索引
    let uid = 0;
    for (const rec of records) {
      rec.uid = ++uid;
      db.tilesById.set(rec.uid, rec);
      db.tilesByName.set(rec.name, rec);
      const set = tsjMap.get(rec.tsjRel);
      if (set) { set.tilesById.set(rec.id, rec); set.tiles.push(rec); }
      let mat = db.materials.get(rec.material);
      if (!mat) {
        mat = {
          key: rec.material, label: matLabels[rec.material] || materialLabel(rec.material), tiles: [], patterns: new Map(),
          resolve: new Array(16).fill(null), variants: [], kind: 'full', swatchTileId: rec.uid,
          color: rec.color, hasCollision: false, fromWang: false, hidden: false,
        };
        db.materials.set(rec.material, mat);
        db.materialList.push(mat);
      }
      mat.tiles.push(rec);
      if (rec.collision) mat.hasCollision = true;
    }

    for (const mat of db.materialList) {
      // 图案表：每个瓦片 × 8 种翻转 → 实际图案
      for (const tile of mat.tiles) {
        for (let flags = 0; flags < 8; flags++) {
          const pat = transformMask(tile.mask, flags);
          if (!pat) continue;
          let list2 = mat.patterns.get(pat);
          if (!list2) { list2 = []; mat.patterns.set(pat, list2); }
          if (!list2.some((e) => e.uid === tile.uid && e.flags === flags)) {
            list2.push({ uid: tile.uid, tileId: tile.id, tsjRel: tile.tsjRel, flags, variant: tile.variant });
          }
        }
      }
      for (const list2 of mat.patterns.values()) list2.sort((a, b) => (a.flags - b.flags) || (a.uid - b.uid));
      const avail = [...mat.patterns.keys()].filter((p) => p !== 0);
      mat.variants = [...new Set(mat.tiles.map((t) => t.variant))].sort((a, b) => a - b);
      mat.maxVariant = Math.max(0, ...mat.variants);
      const complete = ALL_PATTERNS.every((p) => mat.patterns.has(p));
      mat.kind = (avail.length === 1 && avail[0] === 15) ? 'full' : (complete ? 'quad' : 'partial');
      // 材质三类角色 + 是否自动侵蚀描边：
      //   ground 地面：整格铺、不侵蚀；涂抹时清掉上方所有图层（从墙体中抠出地面）
      //   wall   墙体：整格绘制，边缘自动向内侵蚀；涂抹时替换同格其它墙体（保留地面层当底板）
      //   overlay 叠层：叠加在最上面，不清除下方墙体/水体：
      //       · 树叶 / 藤蔓 / 海草 / 通风叶 / 下水道入口2（partial 且无图案 15）：仍按 autoPattern 侵蚀描边（erode=true）
      //       · 桥 / 蚁穴 / 入口 / 地窖门 / 金字塔等（full 且无 covers_everything）：无描边（erode=false）
      // 判定：quad（有全部 13 种图案）→ wall；partial 有图案 15（沙地/苔草）→ ground，否则 → overlay(erode)；
      //       full：瓦片带 covers_everything → 地板 ground，否则 → overlay(无描边)
      const allCover = mat.tiles.every((t) => t.hasCover);
      let role;
      if (mat.kind === 'quad') role = 'wall';
      else if (mat.kind === 'partial') role = mat.patterns.has(15) ? 'ground' : 'overlay';
      else role = allCover ? 'ground' : 'overlay';
      mat.role = role;
      mat.isGround = role === 'ground';
      mat.isWall = role === 'wall';
      mat.isOverlay = role === 'overlay';
      mat.erode = role === 'wall' || (role === 'overlay' && mat.kind === 'partial');
      // 新官方瓦片库里大量「单张装饰贴图」（garden_clover / ant_hell_shelf_l 等）：不在主瓦片库里、
      // 没有 wangset / covers_everything / 碰撞 / 形状后缀的单瓦片材质 → 不进材质面板（但仍可解析、渲染、编辑）
      const inPrimary = mat.tiles.some((t) => t.tsjRel === primaryRel);
      const hasStructure = mat.tiles.some((t) => t.fromWang || t.hasCover || (t.collision && t.collision.length) || t.shape);
      mat.hidden = !inPrimary && !hasStructure && mat.tiles.length <= 1;
      // 大材质的一部分（地形外沿 / 断崖 / 边缘 / 破口等碎片）：不进材质面板，但已有地图图层照常保留、可编辑
      //   · 名字带 rim（沉船外沿）/ shelf（蚁穴断崖）/ welt（地狱边缘）/ breach（沉船破口）
      //   · 其余 partial 里，既没有整格图案 15、也不是密道叠层（树叶/藤蔓/海草/通风叶/树根/风滚草：{8,12,13} 或 {9,12,13}）
      //     的零碎单张（下水道入口2 / 沉船入口等）
      const FRAGMENT_RE = /(^|_)rim(_|$)|_(shelf|welt|breach)$/;
      const shortcutOverlay = [8, 12, 13].every((p) => mat.patterns.has(p)) || [9, 12, 13].every((p) => mat.patterns.has(p));
      mat.fragment = FRAGMENT_RE.test(mat.key)
        || (mat.kind === 'partial' && !mat.patterns.has(15) && !shortcutOverlay);
      // 完整材质 = 整格(full) / 13 图案墙体(quad) / 可整格铺的完整地面(desert 沙地、grass2 苔草、shipwreck_mahogany、shipwreck_weathered 等 partial 带 15) / 密道叠层
      mat.complete = !mat.fragment;
      // 代表瓦片（画材质色块用）：覆盖最多、flags=0、变体最小
      let best = mat.tiles[0], bestScore = -1;
      for (const t of mat.tiles) {
        const sc = popcount(t.mask) * 100 - t.variant;
        if (sc > bestScore) { bestScore = sc; best = t; }
      }
      mat.swatchTileId = best.uid;
      // 每个图案 × 变体 → 候选瓦片列表（主瓦片库优先，其次 flags / uid）；缺的图案按「最接近」回退
      for (let pat = 1; pat < 16; pat++) {
        let srcPat = pat;
        if (!mat.patterns.has(srcPat)) {
          let bestP = null, bestKey = -Infinity;
          for (const cand of avail) {
            const overlap = popcount(cand & pat), extra = popcount(cand & ~pat), missing = popcount(pat & ~cand);
            const key = overlap * 1000 - extra * 30 - missing;
            if (key > bestKey) { bestKey = key; bestP = cand; }
          }
          srcPat = bestP;
        }
        if (srcPat == null) continue;
        const list2 = mat.patterns.get(srcPat) || [];
        const row = new Array(16).fill(null);
        for (let v = 0; v < 16; v++) {
          let picks = list2.filter((e) => e.variant === v);
          if (!picks.length) picks = list2.slice();
          picks = picks.slice().sort((a, b) => ((a.tsjRel === primaryRel) ? 0 : 1) - ((b.tsjRel === primaryRel) ? 0 : 1) || (a.flags - b.flags) || (a.uid - b.uid));
          row[v] = picks.length ? picks.map((e) => ({ uid: e.uid, tileId: e.tileId, tsjRel: e.tsjRel, flags: e.flags, variant: e.variant, approx: srcPat !== pat, srcPat })) : null;
        }
        mat.resolve[pat] = row;
      }
      mat.fromWang = mat.tiles.some((t) => t.fromWang);
    }

    // preferTsjs：按 doc 里已有的瓦片库优先解析（没有偏好时用主瓦片库优先的顺序）
    db.resolve = function (matKey, pat, variant, preferTsjs) {
      if (!pat || !matKey) return null;
      const mat = db.materials.get(matKey);
      if (!mat) return null;
      const row = mat.resolve[pat & 15];
      if (!row) return null;
      const picks = row[Math.max(0, Math.min(15, variant | 0))] || row[0];
      if (!picks || !picks.length) return null;
      if (preferTsjs && preferTsjs.length) {
        for (const rel of preferTsjs) {
          const hit = picks.find((p) => p.tsjRel === rel);
          if (hit) return hit;
        }
      }
      return picks[0];
    };
    // 把地图里的 tileset source（相对 tmj 文件）解析成相对 assets 根的路径（如 static/tiles/garden.tsj）
    db.tilesetRelFor = function (doc, source) {
      const mapDir = doc && doc.path ? dirOf(doc.path) : (db.mapsDirDefault || 'static/maps');
      return normRel(mapDir, source);
    };
    db.resolveTsjRel = db.tilesetRelFor;
    db.preferTsjs = function (doc) {
      const out = [];
      for (const e of (doc && doc.tilesetsRaw) || []) {
        const rel = db.tilesetRelFor(doc, e.source);
        if (db.tilesets.has(rel) && !out.includes(rel)) out.push(rel);
      }
      return out;
    };
    db.relSourceFor = function (doc, tsjRel) {
      const mapDir = doc && doc.path ? dirOf(doc.path) : (db.mapsDirDefault || 'static/maps');
      const from = String(mapDir || '').split('/').filter(Boolean);
      const to = String(tsjRel || '').split('/').filter(Boolean);
      let i = 0;
      while (i < from.length && i < to.length && from[i] === to[i]) i++;
      return '../'.repeat(from.length - i) + to.slice(i).join('/');
    };
    // 确保 doc.tilesetsRaw 里有 tsjRel 这一项（没有就追加 firstgid 并返回该项）
    db.ensureTilesetEntry = function (doc, tsjRel) {
      if (!doc.tilesetsRaw || !doc.tilesetsRaw.length) {
        doc.tilesetsRaw = [{ firstgid: doc.firstgid || 1, source: doc.tilesetSource || '../tiles/tileset.tsj' }];
      }
      for (const e of doc.tilesetsRaw) {
        if (db.tilesetRelFor(doc, e.source) === tsjRel) return e;
      }
      let maxEnd = 0;
      for (const e of doc.tilesetsRaw) {
        const rel = db.tilesetRelFor(doc, e.source);
        const set = db.tilesets.get(rel);
        const cnt = set ? (set.tilecount || set.tiles.length || 1) : 1;
        const end = (e.firstgid || 1) + cnt;
        if (end > maxEnd) maxEnd = end;
      }
      const entry = { firstgid: maxEnd || 1, source: db.relSourceFor(doc, tsjRel) };
      doc.tilesetsRaw.push(entry);
      return entry;
    };
    db.tileFromGid = function (rawGid, docOrFirstgid) {
      const gid = (rawGid & 0x0fffffff) >>> 0;
      if (!gid) return null;
      if (docOrFirstgid && typeof docOrFirstgid === 'object') {
        const doc = docOrFirstgid;
        let best = null;
        for (const e of doc.tilesetsRaw || []) {
          const fg = e.firstgid || 1;
          if (gid >= fg && (!best || fg > (best.firstgid || 1))) best = e;
        }
        if (best) {
          const rel = db.tilesetRelFor(doc, best.source);
          const set = db.tilesets.get(rel);
          if (set) {
            const tile = set.tilesById.get(gid - (best.firstgid || 1));
            if (tile) return { tile, flags: flagsFromRaw(rawGid), tsjRel: rel };
          }
        }
        // 回退：按主瓦片库 firstgid 解析
        const prim = db.primaryTileset;
        if (prim) {
          const tile = prim.tilesById.get(gid - (doc.firstgid || 1));
          if (tile) return { tile, flags: flagsFromRaw(rawGid), tsjRel: prim.rel };
        }
        return null;
      }
      const prim = db.primaryTileset;
      const tile = prim && prim.tilesById.get(gid - (docOrFirstgid || 1));
      return tile ? { tile, flags: flagsFromRaw(rawGid), tsjRel: prim.rel } : null;
    };
    db.flippedCanvas = function (tileId, flags) {
      const key = tileId + '#' + flags;
      const hit = db._flipCache.get(key);
      if (hit) { db._flipCache.delete(key); db._flipCache.set(key, hit); return hit; }
      const tile = db.tilesById.get(tileId);
      if (!tile || !tile.img) return null;
      const S = 256;
      const cv = document.createElement('canvas');
      cv.width = cv.height = S;
      const c = cv.getContext('2d');
      const tr = (x, y) => {
        if (flags & 4) { const t = x; x = y; y = t; }
        if (flags & 1) x = S - x;
        if (flags & 2) y = S - y;
        return [x, y];
      };
      const [x0, y0] = tr(0, 0), [x1, y1] = tr(S, 0), [x2, y2] = tr(0, S);
      c.setTransform((x1 - x0) / S, (y1 - y0) / S, (x2 - x0) / S, (y2 - y0) / S, x0, y0);
      c.drawImage(tile.img, 0, 0, S, S);
      db._flipCache.set(key, cv);
      if (db._flipCache.size > 420) db._flipCache.delete(db._flipCache.keys().next().value);
      return cv;
    };
    db.swatchCanvas = function (matKey, size) {
      const key = matKey + '@' + size;
      if (db._swatchCache.has(key)) return db._swatchCache.get(key);
      const mat = db.materials.get(matKey);
      const cv = document.createElement('canvas');
      cv.width = cv.height = size;
      const c = cv.getContext('2d');
      c.fillStyle = '#11141a';
      c.fillRect(0, 0, size, size);
      if (mat) {
        const tile = db.tilesById.get(mat.swatchTileId);
        if (tile && tile.img) {
          c.imageSmoothingEnabled = true;
          try { c.drawImage(tile.img, 0, 0, size, size); } catch (e) { /* ignore */ }
        }
      }
      db._swatchCache.set(key, cv);
      return cv;
    };
    const visibleMats = db.materialList.filter((m) => !m.hidden && m.complete);
    db.stats = {
      tilesets: tsjMap.size,
      tiles: records.length, materials: visibleMats.length,
      decor: db.materialList.filter((m) => m.hidden).length,
      incomplete: db.materialList.filter((m) => !m.hidden && !m.complete).length,
      quad: visibleMats.filter((m) => m.kind === 'quad').length,
      full: visibleMats.filter((m) => m.kind === 'full').length,
      partial: db.materialList.filter((m) => !m.hidden && m.kind === 'partial').length,
      missingImages: records.filter((r) => !r.img).length,
    };
    return db;
  }

  ME.DB = {
    loadDatabase, loadDatabaseFromFiles, loadDatabaseOnline, buildDatabase,
    parseTileName, transformPoint, transformMask, flipRawBits, flagsFromRaw, materialLabel,
    ALL_PATTERNS, CANDIDATE_MAPS, CANDIDATE_TSJS, ONLINE_DIR, parseOfficialHash, parseI18nMobs, parseI18nMaterials,
  };
})();
