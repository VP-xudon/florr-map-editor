// doc.js — 地图文档模型：tmj 导入/导出、¼ 格表（唯一编辑模型）、油漆桶、撤销快照
//
// 核心模型（唯一一张表）：
//   · 每个「材质图层」只维护一张 ¼ 格表：
//       - pat(W × H)      每个瓦片 4 个象限的占位（4 bit：TL=8 TR=4 BR=2 BL=1）
//     另有每格变体 varTile、原始 gid origGid（未改动的格子导出原样写回）、混合材质例外表 extraTiles。
//     grid(W × H) 只是由 pat 派生的占位缓存（pat 非空即 1），不再单独编辑。
//   · 所有编辑都直接改 ¼ 格表（一个 ¼ 格 = 半瓦片宽 × 半瓦片高）；渲染 / 导出时由
//     layerTileAt() 按图案动态解析成瓦片（db.resolve：四分之一格材质 13 种图案都有对应瓦片）。
//     没有自动侵蚀、也没有模式切换：瓦片显示成什么样，完全由 ¼ 格表决定。
//   · 材质三类角色（db.js mat.role）：
//       ground 地面：整格铺底（只有整格 / 半格图案的材质会自动落成整格）；
//                    涂抹 = 置该 ¼ 格地面 + 清掉它上方所有图层的该 ¼ 格（从墙体中抠出地面）
//       wall   墙体：¼ 格精细编辑；涂抹 = 置该 ¼ 格墙体 + 清掉其它非地面图层的该 ¼ 格（地面保留当底板）
//       overlay 叠层：叠加在最上面，不清除下方（桥/装饰无描边；树叶/藤蔓/海草按 ¼ 格编辑）；
//                    涂抹 = 置该 ¼ 格 + 清掉它上方叠层的该 ¼ 格
//   · 对角图案（TL+BR=10 / TR+BL=5）瓦片库没有任何瓦片能表达：会生成对角的操作整格跳过并提示。
'use strict';
(function () {
  const ME = (window.ME = window.ME || {});
  const MOD = 0xFFFFFFFF;
  const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));

  // ---------- base64 / gzip ----------
  function bytesToB64(bytes) {
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  }
  function b64ToBytes(str) {
    const bin = atob(str);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  async function pumpBytes(bytes, transform) {
    const stream = new Blob([bytes]).stream().pipeThrough(transform);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function decodeLayer(raw) {
    const W = raw.width, H = raw.height, n = W * H;
    const out = new Uint32Array(n);
    if (!raw.data) return out;
    let bytes = b64ToBytes(raw.data);
    const comp = raw.compression || '';
    if (comp === 'gzip') {
      if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持 gzip 解压');
      bytes = await pumpBytes(bytes, new DecompressionStream('gzip'));
    } else if (comp === 'zlib') {
      if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持 zlib 解压');
      bytes = await pumpBytes(bytes, new DecompressionStream('deflate'));
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < n; i++) out[i] = view.getUint32(i * 4, true);
    return out;
  }
  async function encodeLayer(gids) {
    const bytes = new Uint8Array(gids.length * 4);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < gids.length; i++) view.setUint32(i * 4, gids[i] >>> 0, true);
    if (typeof CompressionStream === 'undefined') throw new Error('当前浏览器不支持 gzip 压缩');
    const gz = await pumpBytes(bytes, new CompressionStream('gzip'));
    return bytesToB64(gz);
  }

  // ---------- 材质角色 ----------
  function isGroundMat(mat) {
    if (!mat) return false;
    if (typeof mat.isGround === 'boolean') return mat.isGround;
    return mat.kind === 'full' || (mat.kind === 'partial' && mat.patterns && mat.patterns.has(15));
  }
  function isOverlayMat(mat) { return !!(mat && mat.isOverlay); }
  function isWallMat(mat) {
    if (!mat) return false;
    if (typeof mat.isWall === 'boolean') return mat.isWall;
    return !isGroundMat(mat) && !isOverlayMat(mat);
  }
  function matRole(mat) {
    if (!mat) return 'wall';
    if (mat.role) return mat.role;
    return isGroundMat(mat) ? 'ground' : (isOverlayMat(mat) ? 'overlay' : 'wall');
  }
  // 是否走自动侵蚀描边：墙体 + 树叶/藤蔓/海草/通风叶等「叠层但带边缘图案」的材质
  function isErodeMat(mat) {
    if (!mat) return false;
    if (typeof mat.erode === 'boolean') return mat.erode;
    return isWallMat(mat) || (isOverlayMat(mat) && mat.kind === 'partial');
  }

  // ¼ 格坐标（qx∈[0,2W), qy∈[0,2H)）→ 所在瓦片与象限位（TL=8 TR=4 BR=2 BL=1）
  function quadBitOf(qx, qy) {
    return (qy & 1) === 0 ? ((qx & 1) === 0 ? 8 : 4) : ((qx & 1) === 0 ? 1 : 2);
  }

  // 取某格最终渲染/碰撞/导出用的瓦片（{tileId: 全局 uid, flags} 或 null）
  function layerTileAt(doc, db, layer, tx, ty) {
    const W = doc.width;
    if (tx < 0 || ty < 0 || tx >= W || ty >= doc.height) return null;
    const i = ty * W + tx;
    if (layer.extraTiles.has(i)) {
      const t = db.tileFromGid(layer.extraTiles.get(i), doc);
      return t ? { tileId: t.tile.uid, flags: t.flags } : null;
    }
    const og = layer.origGid[i];
    if (og !== MOD) {
      if (!og) return null;
      const t = db.tileFromGid(og, doc);
      return t ? { tileId: t.tile.uid, flags: t.flags } : null;
    }
    if (!layer.mat || !layer.pat[i]) return null;
    const pick = db.resolve(layer.mat, layer.pat[i], layer.varTile[i], db.preferTsjs ? db.preferTsjs(doc) : null);
    return pick ? { tileId: pick.uid, flags: pick.flags } : null;
  }

  // ---------- 导入 ----------
  const TILE_KNOWN = new Set(['id', 'name', 'type', 'width', 'height', 'data', 'compression', 'encoding', 'properties', 'visible']);
  const OBJ_KNOWN = new Set(['id', 'name', 'type', 'visible', 'objects', 'properties']);
  function pickExtra(raw, known) {
    const out = {};
    for (const k of Object.keys(raw)) if (!known.has(k)) out[k] = clone(raw[k]);
    return out;
  }

  async function importTmj(tmj, opts, db) {
    const width = tmj.width | 0, height = tmj.height | 0;
    if (!width || !height) throw new Error('tmj 缺少 width/height');
    const W = width, H = height, N = W * H;
    const tilesets = Array.isArray(tmj.tilesets) ? tmj.tilesets : [];
    const firstgid = (tilesets[0] && tilesets[0].firstgid) || 1;
    const doc = {
      name: opts.name || 'map', path: opts.path || null,
      width: W, height: H,
      tilewidth: tmj.tilewidth || 512, tileheight: tmj.tileheight || 512,
      firstgid, tilesetSource: (tilesets[0] && tilesets[0].source) || '../tiles/tileset.tsj',
      tilesetsRaw: clone(tilesets),
      properties: clone(tmj.properties || []),
      extraTop: {},
      stack: [], nextLayerId: tmj.nextlayerid || 1, nextObjectId: tmj.nextobjectid || 1,
      dirty: false, warnings: [],
    };
    const topKnown = new Set(['width', 'height', 'tilewidth', 'tileheight', 'tilesets', 'properties', 'layers', 'nextlayerid', 'nextobjectid']);
    for (const k of Object.keys(tmj)) if (!topKnown.has(k)) doc.extraTop[k] = clone(tmj[k]);

    let maxLayerId = 0, maxObjId = 0;
    for (const raw of tmj.layers || []) {
      if (raw.id > maxLayerId) maxLayerId = raw.id;
      if (raw.type === 'tilelayer') {
        const gids = await decodeLayer(raw);
        const layer = {
          kind: 'tile', id: raw.id, name: raw.name || 'layer', visible: raw.visible !== false,
          properties: clone(raw.properties || []), extra: pickExtra(raw, TILE_KNOWN), mat: null,
          grid: new Uint8Array(N), pat: new Uint8Array(N), raw: new Uint8Array(N), varTile: new Uint8Array(N),
          origGid: new Uint32Array(N), extraTiles: new Map(),
        };
        // 主材质 = 出现最多的材质；其它材质 / 未知瓦片进 extraTiles 原样保留
        const infos = new Array(N);
        const counts = new Map();
        for (let i = 0; i < N; i++) {
          const rawGid = gids[i];
          if (!rawGid) continue;
          const t = db.tileFromGid(rawGid, doc);
          if (!t) { infos[i] = { rawGid, unknown: true }; continue; }
          const pat = db.transformMask(t.tile.mask, t.flags);
          infos[i] = { rawGid, tile: t.tile, pat };
          counts.set(t.tile.material, (counts.get(t.tile.material) || 0) + 1);
        }
        let primary = null, best = 0;
        for (const [k, c] of counts) if (c > best) { best = c; primary = k; }
        layer.mat = primary;
        for (let i = 0; i < N; i++) {
          const info = infos[i];
          if (!info) { layer.origGid[i] = 0; continue; }
          layer.origGid[i] = info.rawGid >>> 0;
          if (info.unknown || info.tile.material !== primary) { layer.extraTiles.set(i, info.rawGid >>> 0); continue; }
          layer.pat[i] = info.pat || 0;
          layer.raw[i] = layer.pat[i];
          layer.grid[i] = layer.pat[i] ? 1 : 0;
          layer.varTile[i] = info.tile.variant;
        }
        doc.stack.push(layer);
      } else if (raw.type === 'objectgroup') {
        const objects = clone(raw.objects || []);
        for (const o of objects) if (o.id > maxObjId) maxObjId = o.id;
        doc.stack.push({
          kind: 'object', id: raw.id, name: raw.name || 'objects', visible: raw.visible !== false,
          properties: clone(raw.properties || []), extra: pickExtra(raw, OBJ_KNOWN), objects,
        });
      } else {
        doc.stack.push({ kind: 'other', id: raw.id || 0, name: raw.name || raw.type || 'layer', raw: clone(raw) });
      }
    }
    doc.nextLayerId = Math.max(doc.nextLayerId || 1, maxLayerId + 1);
    doc.nextObjectId = Math.max(doc.nextObjectId || 1, maxObjId + 1);
    return doc;
  }

  // ---------- 导出 ----------
  function exportCellGid(doc, db, layer, i) {
    if (layer.extraTiles.has(i)) return layer.extraTiles.get(i) >>> 0;
    const og = layer.origGid[i];
    if (og !== MOD) return og >>> 0;
    if (!layer.mat || !layer.pat[i]) return 0;
    const pick = db.resolve(layer.mat, layer.pat[i], layer.varTile[i], db.preferTsjs ? db.preferTsjs(doc) : null);
    if (!pick) return 0;
    // 多瓦片库：pick.tsjRel 必须出现在 doc.tilesetsRaw 里；没有就追加一项（firstgid 接在最后）
    let firstgid = doc.firstgid || 1;
    if (pick.tsjRel && db.ensureTilesetEntry) {
      const entry = db.ensureTilesetEntry(doc, pick.tsjRel);
      if (entry) firstgid = entry.firstgid || firstgid;
    }
    return (((firstgid + pick.tileId) >>> 0) | db.flipRawBits(pick.flags)) >>> 0;
  }

  async function exportTmj(doc, db) {
    const W = doc.width, H = doc.height;
    const layers = [];
    for (const layer of doc.stack) {
      if (layer.kind === 'tile') {
        const gids = new Uint32Array(W * H);
        for (let i = 0; i < W * H; i++) gids[i] = exportCellGid(doc, db, layer, i);
        const out = {
          id: layer.id, name: layer.name, type: 'tilelayer', width: W, height: H,
          data: await encodeLayer(gids), compression: 'gzip', encoding: 'base64', visible: layer.visible !== false,
        };
        Object.assign(out, clone(layer.extra || {}));
        if (layer.properties && layer.properties.length) out.properties = clone(layer.properties);
        layers.push(out);
      } else if (layer.kind === 'object') {
        const out = { id: layer.id, name: layer.name, type: 'objectgroup', visible: layer.visible !== false };
        Object.assign(out, clone(layer.extra || {}));
        out.objects = clone(layer.objects || []);
        if (layer.properties && layer.properties.length) out.properties = clone(layer.properties);
        layers.push(out);
      } else {
        layers.push(clone(layer.raw));
      }
    }
    const out = {
      class: 'map', compressionlevel: -1, height: H, infinite: false, layers,
      nextlayerid: doc.nextLayerId, nextobjectid: doc.nextObjectId, orientation: 'orthogonal',
      properties: clone(doc.properties || []), renderorder: 'right-down',
      tiledversion: '1.11.2', tileheight: doc.tileheight, tilesets: clone(doc.tilesetsRaw),
      tilewidth: doc.tilewidth, type: 'map', version: '1.11', width: W,
    };
    for (const k of Object.keys(doc.extraTop || {})) out[k] = clone(doc.extraTop[k]);
    out.width = W; out.height = H; out.tilewidth = doc.tilewidth; out.tileheight = doc.tileheight;
    out.layers = layers; out.properties = clone(doc.properties || []); out.tilesets = clone(doc.tilesetsRaw);
    out.nextlayerid = doc.nextLayerId; out.nextobjectid = doc.nextObjectId;
    return out;
  }

  // ---------- 新建 ----------
  function makeTileLayer(doc, name, mat) {
    const N = doc.width * doc.height;
    return {
      kind: 'tile', id: doc.nextLayerId++, name: name || 'layer', visible: true, properties: [], extra: {},
      mat: mat || null, grid: new Uint8Array(N), pat: new Uint8Array(N), raw: new Uint8Array(N), varTile: new Uint8Array(N),
      origGid: new Uint32Array(N), extraTiles: new Map(),
    };
  }
  function makeObjectLayer(doc, name, objects) {
    return {
      kind: 'object', id: doc.nextLayerId++, name: name || 'objects', visible: true, properties: [], extra: {},
      objects: objects || [],
    };
  }
  // 新图：地板层铺满（地面），墙体层也铺满（实心墙）——默认选中地面层，直接涂抹就是把地面从墙体里抠出来
  function createDoc(opts, db) {
    const W = opts.width | 0, H = opts.height | 0, N = W * H;
    const doc = {
      name: opts.name || 'new_map', path: null, width: W, height: H,
      tilewidth: opts.tilewidth || 512, tileheight: opts.tilewidth || 512,
      firstgid: 1, tilesetSource: opts.tilesetSource || '../tiles/tileset.tsj',
      tilesetsRaw: [{ firstgid: 1, source: opts.tilesetSource || '../tiles/tileset.tsj' }],
      properties: [{ name: 'ghosts', type: 'bool', value: true }],
      extraTop: { class: 'map', compressionlevel: -1, tiledversion: '1.11.2', version: '1.11' },
      stack: [], nextLayerId: 1, nextObjectId: 1, dirty: true, warnings: [],
    };
    const fm = db.materials.get(opts.floorMat);
    const floor = makeTileLayer(doc, opts.floorMat, opts.floorMat);
    floor.grid.fill(1);
    floor.pat.fill(15);
    floor.raw.fill(15);
    const vars = fm && fm.variants.length ? fm.variants : [0];
    for (let i = 0; i < N; i++) floor.varTile[i] = vars[(Math.random() * vars.length) | 0];
    floor.origGid.fill(MOD);
    doc.stack.push(floor);
    if (opts.wallMat && db.materials.has(opts.wallMat)) {
      const wall = makeTileLayer(doc, opts.wallMat, opts.wallMat);
      wall.grid.fill(1);
      wall.pat.fill(15);
      wall.raw.fill(15);
      wall.origGid.fill(MOD);
      doc.stack.push(wall);
    }
    doc.stack.push(makeObjectLayer(doc, 'mobs'));
    doc.stack.push(makeObjectLayer(doc, 'checkpoints'));
    doc.stack.push(makeObjectLayer(doc, 'warps'));
    return doc;
  }

  // ---------- ¼ 格编辑（唯一编辑模型） ----------
  // 图层在某格的「基础图案」：例外瓦片（混合材质）按原瓦片实际象限算，其余直接取 ¼ 格表
  function basePat(doc, db, layer, ci) {
    if (layer.extraTiles && layer.extraTiles.has(ci)) {
      const t = db.tileFromGid(layer.extraTiles.get(ci), doc);
      return t ? db.transformMask(t.tile.mask, t.flags) : 0;
    }
    return layer.pat[ci] || 0;
  }
  // 地面图层的「期望占位」：用户真正画过的象限（raw）；pat 只是它按可用瓦片图案吸附后的显示结果。
  // 例：沙地只有半格图案，单点偏移格先吸附成上半格 12（pat=12），raw 仍是 8（只画了 TL）；
  // 接着竖着往下画一格时 raw=8|1=9 → 正好左半格 9，不会因为 pat 里多出来的 TR 而变成整格 15。
  function baseRaw(doc, db, layer, ci) {
    if (layer.extraTiles && layer.extraTiles.has(ci)) {
      const t = db.tileFromGid(layer.extraTiles.get(ci), doc);
      return t ? db.transformMask(t.tile.mask, t.flags) : 0;
    }
    return (layer.raw ? layer.raw[ci] : layer.pat[ci]) || 0;
  }

  // 材质能否精确表示某个图案（瓦片库里有该图案的瓦片）
  function matHasPat(mat, pat) {
    if (!pat) return true;
    return !!(mat && mat.patterns && mat.patterns.has(pat));
  }
  // 整格叠层（桥 / 入口等只有整格瓦片的材质）：只有图案 15
  function isFullOnlyMat(mat) {
    return !!(mat && mat.patterns && mat.patterns.has(15) && mat.patterns.size === 1);
  }

  function applyPlan(doc, plan, outCells) {
    let changed = false;
    for (const e of plan.values()) {
      const l = e.layer, ci = e.ci;
      const hadExtra = l.extraTiles && l.extraTiles.has(ci);
      const rawNext = e.raw !== undefined ? e.raw : e.pat;
      const rawChanged = !!(l.raw && l.raw[ci] !== rawNext);
      if (l.pat[ci] === e.pat && !rawChanged && !hadExtra && l.origGid[ci] === MOD) continue;
      l.pat[ci] = e.pat;
      if (l.raw) l.raw[ci] = rawNext;
      l.grid[ci] = e.pat ? 1 : 0;
      if (hadExtra) l.extraTiles.delete(ci);
      l.origGid[ci] = MOD;
      if (outCells) outCells.add(ci);
      changed = true;
    }
    return changed;
  }

  // 某图层在相邻瓦片里、与该象限共边的两个外侧象限的占位数量（给「自动去对角」挑保留哪个象限用）
  function outerNeighborScore(doc, db, layer, tx, ty, bit) {
    const W = doc.width, H = doc.height;
    const at = (x, y, b) => (x < 0 || y < 0 || x >= W || y >= H) ? 0 : ((basePat(doc, db, layer, y * W + x) & b) ? 1 : 0);
    if (bit === 8) return at(tx - 1, ty, 4) + at(tx, ty - 1, 1);      // TL：左邻 TR、上邻 BL
    if (bit === 4) return at(tx + 1, ty, 8) + at(tx, ty - 1, 2);      // TR：右邻 TL、上邻 BR
    if (bit === 2) return at(tx + 1, ty, 1) + at(tx, ty + 1, 4);      // BR：右邻 BL、下邻 TR
    return at(tx - 1, ty, 2) + at(tx, ty + 1, 8);                     // BL：左邻 BR、下邻 TL
  }
  // 清掉若干象限（cleared）后，把剩下的占位 np 收敛成一张真实存在的瓦片：
  //   · 剩下对角图案（5/10）或该材质没有对应瓦片时才处理；有对应瓦片原样返回；
  //   · 候选图案不能包含被清掉的象限（(p & cleared) === 0，保证清掉的地方不会再被盖回来）；
  //   · 先比覆盖剩余象限的数量，同样多时优先不多占（是 np 的子集），再比多余象限、邻格连通、上下半格偏好；
  //   · 例如沙地 15 被清掉左上 → 12/9 半格；沙地 12（上半格）被清掉右上只剩右上半角 → 改落成右半格 6（左半让给另一种地面），
  //     这样两种地面接壤处是半格锯齿而不是整格消失。
  function trimAfterClear(doc, db, layer, ci, np, tx, ty, clearedBits) {
    const lm = db.materials.get(layer.mat);
    if (!np) return 0;
    if (np !== 5 && np !== 10 && (!lm || matHasPat(lm, np))) return np;
    const cleared = clearedBits == null ? 0 : clearedBits;
    const pats = lm && lm.patterns ? [...lm.patterns.keys()] : [];
    let best = 0, bestKey = null;
    for (const p of pats) {
      if (!p || p === 5 || p === 10) continue;
      if (p & cleared) continue;
      const overlap = popcount4(p & np);
      if (!overlap) continue;
      const extra = popcount4(p & ~np);
      const key = [overlap, extra === 0 ? 1 : 0, -extra, quadNeighborScore(doc, db, layer, tx, ty, p, null), (p === 12 || p === 3) ? 1 : 0];
      if (!bestKey || cmpKey(key, bestKey) > 0) { bestKey = key; best = p; }
    }
    return best;
  }

  // 在一格上画 / 擦一组象限（bits：4 bit 掩码），按材质角色处理同象限的其它图层；整格原子生效。
  //   · ground  地面：置地面（材质没有单角图案时按 snapGroundPat 补成半格）+ 清掉上方所有图层的这些象限
  //   · wall    墙体：置墙体 + 清掉其它非地面图层的这些象限（地面保留当底板）
  //   · overlay 叠层：置叠层 + 清掉上方叠层的这些象限（整格叠层材质按整格 15）
  // val=0 擦当前图层的这些象限（整格叠层整格擦；地面有半格图案时收敛成半格，只有整格的材质整格擦）。
  // 返回 'ok' | 'noop' | 'diag'（会形成对角图案）| 'nomatch'（该材质没有对应图案的瓦片）
  function paintCellQuads(doc, db, layer, tx, ty, bits, val, variant, outCells) {
    if (!layer || layer.kind !== 'tile' || !layer.mat || !bits) return 'noop';
    const W = doc.width, H = doc.height;
    if (tx < 0 || ty < 0 || tx >= W || ty >= H) return 'noop';
    const mat = db.materials.get(layer.mat);
    if (!mat) return 'noop';
    const ci = ty * W + tx;
    const role = matRole(mat);
    const idx = doc.stack.indexOf(layer);
    const plan = new Map();
    const put = (l, np, raw) => plan.set(l.id, { layer: l, ci, pat: np, raw });
    // 把某图层在这些象限清掉；剩下对角 / 没有对应瓦片时自动再修掉一个象限（只多删不加）
    // 注意：清除按「显示图案 pat」算（不是 raw）——沙地单角 raw 会显示成半格，清掉另一角时才能挪到另一半格
    const clearBits = (l) => {
      const lm = db.materials.get(l.mat);
      const bp = basePat(doc, db, l, ci);
      if (!(bp & bits)) return 'skip';
      let np = bp & ~bits;
      if (np === 5 || np === 10 || (np && !matHasPat(lm, np))) {
        const cleared = bp & ~np;
        np = trimAfterClear(doc, db, l, ci, np, tx, ty, cleared);
      }
      put(l, np, np);
      return 'ok';
    };

    if (val) {
      const bp = basePat(doc, db, layer, ci);
      let np, rawOut;
      if (role === 'ground') {
        rawOut = baseRaw(doc, db, layer, ci) | bits;
        np = snapGroundPat(doc, db, layer, tx, ty, rawOut, null, null);
        if (!np) return 'nomatch';
      } else if (role === 'wall') {
        np = bp | bits;
        if (np === 5 || np === 10) return 'diag';
        if (!matHasPat(mat, np)) return 'nomatch';
      } else {
        np = bp | bits;
        if (np === 5 || np === 10) return 'diag';
        if (!matHasPat(mat, np)) {
          if (isFullOnlyMat(mat)) np = 15;
          else { np = bestSubsetPat(mat, np); if (!np) return 'nomatch'; }
        }
      }
      put(layer, np, rawOut);
      if (role === 'ground') {
        for (let i = idx + 1; i < doc.stack.length; i++) {
          const l = doc.stack[i];
          if (l.kind !== 'tile' || !l.mat) continue;
          clearBits(l);
        }
      } else if (role === 'wall') {
        for (let i = 0; i < doc.stack.length; i++) {
          const l = doc.stack[i];
          if (l === layer || l.kind !== 'tile' || !l.mat) continue;
          const lm = db.materials.get(l.mat);
          if (!lm || matRole(lm) === 'ground') continue;
          clearBits(l);
        }
      } else {
        for (let i = idx + 1; i < doc.stack.length; i++) {
          const l = doc.stack[i];
          if (l.kind !== 'tile' || !l.mat) continue;
          clearBits(l);
        }
      }
    } else {
      if (role === 'overlay' && isFullOnlyMat(mat)) {
        put(layer, 0);   // 整格叠层没有半格图案：整格擦除
      } else {
        const bp = basePat(doc, db, layer, ci);
        if (!(bp & bits)) return 'noop';
        let np = bp & ~bits;
        if (np === 5 || np === 10 || (np && !matHasPat(mat, np))) np = trimAfterClear(doc, db, layer, ci, np, tx, ty, bp & ~np);
        put(layer, np, np);
      }
    }

    if (!applyPlan(doc, plan, outCells)) return 'noop';
    if (val && variant != null) layer.varTile[ci] = variant & 15;
    return 'ok';
  }
  // 画 / 擦一个 ¼ 格（qx∈[0,2W), qy∈[0,2H)，一个 ¼ 格 = 半瓦片宽 × 半瓦片高）
  function paintQuad(doc, db, layer, qx, qy, val, variant, outCells) {
    const W = doc.width, H = doc.height;
    const tx = qx >> 1, ty = qy >> 1;
    if (tx < 0 || ty < 0 || tx >= W || ty >= H) return 'noop';
    return paintCellQuads(doc, db, layer, tx, ty, quadBitOf(qx, qy), val, variant, outCells);
  }

  // 整格绘制（一次把一格的 4 个 ¼ 格都按材质角色处理）：给脚本 / 批量工具用
  //   · 地面：整格置地面 + 清掉上方所有图层
  //   · 墙体：整格置墙体 + 清掉其它非地面图层（地面层保留当底板）
  //   · 叠层：整格置叠层 + 清掉上方叠层，不清除下方
  function paintMaterial(doc, db, layer, tx, ty, variant) {
    if (!layer || layer.kind !== 'tile' || !layer.mat) return null;
    const mat = db.materials.get(layer.mat);
    if (!mat) return null;
    const W = doc.width, H = doc.height;
    if (tx < 0 || ty < 0 || tx >= W || ty >= H) return null;
    const ci = ty * W + tx;
    const role = matRole(mat);
    const idx = doc.stack.indexOf(layer);
    const plan = new Map();
    const put = (l, np) => plan.set(l.id, { layer: l, ci, pat: np });
    let np = 15;
    if (!matHasPat(mat, 15)) {
      // 没有整格图案的材质（树叶 / 藤蔓等）：取象限最多的可用图案
      let best = 0, bestN = -1;
      for (const p of mat.patterns.keys()) {
        const n = popcount4(p);
        if (n > bestN) { bestN = n; best = p; }
      }
      np = best;
    }
    put(layer, np);
    for (let i = 0; i < doc.stack.length; i++) {
      const l = doc.stack[i];
      if (l === layer || l.kind !== 'tile' || !l.mat) continue;
      const lm = db.materials.get(l.mat);
      if (role === 'ground' || role === 'overlay') { if (i < idx) continue; }
      else { if (lm && matRole(lm) === 'ground') continue; }
      if (!basePat(doc, db, l, ci) && !(l.extraTiles && l.extraTiles.has(ci))) continue;
      put(l, 0);
    }
    const cells = new Set();
    if (!applyPlan(doc, plan, cells)) return null;
    if (variant != null) layer.varTile[ci] = variant & 15;
    return [...cells];
  }
  function popcount4(p) { let n = 0; for (let b = 1; b < 16; b <<= 1) if (p & b) n++; return n; }


  // ---------- 偏移格（唯一编辑单位）：1 个瓦片大小、中心在瓦片角点 (cx*tw, cy*th) ----------
  // cx∈[0,W], cy∈[0,H]；每个偏移格覆盖四周 4 个瓦片各 1 个象限：
  //   TL(8) of (cx,cy)、TR(4) of (cx-1,cy)、BR(2) of (cx-1,cy-1)、BL(1) of (cx,cy-1)
  // 地图边界的偏移格只有落在图内的部分（不足一格），照常编辑。
  function offsetQuads(doc, cx, cy) {
    const W = doc.width, H = doc.height, out = [];
    if (cx < 0 || cy < 0 || cx > W || cy > H) return out;
    if (cx < W && cy < H) out.push({ tx: cx, ty: cy, bit: 8 });
    if (cx > 0 && cy < H) out.push({ tx: cx - 1, ty: cy, bit: 4 });
    if (cx > 0 && cy > 0) out.push({ tx: cx - 1, ty: cy - 1, bit: 2 });
    if (cx < W && cy > 0) out.push({ tx: cx, ty: cy - 1, bit: 1 });
    return out;
  }
  // 该材质能表示 np 的最多象限子集（部分图案叠层用，避免落到不存在的瓦片）
  function bestSubsetPat(mat, np) {
    let best = 0, bestN = -1;
    if (mat && mat.patterns) {
      for (const p of mat.patterns.keys()) {
        if ((p & np) !== p) continue;
        let n = 0;
        for (const b of [8, 4, 2, 1]) if (p & b) n++;
        if (n > bestN) { bestN = n; best = p; }
      }
    }
    return best;
  }

  // 象限的对外邻接：[象限位, 邻格 dx, 邻格 dy, 邻格里贴着本象限的那一位]
  const QUAD_ADJ = [
    [8, -1, 0, 4], [8, 0, -1, 1],
    [4, 1, 0, 8], [4, 0, -1, 2],
    [2, 1, 0, 1], [2, 0, 1, 4],
    [1, -1, 0, 2], [1, 0, 1, 8],
  ];
  function cmpKey(a, b) {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
  }
  // 图案 p 在 (tx,ty) 与相邻格同层占位的连通数；dmap（本次落笔其它格的期望占位）优先，其次读现有图案
  function quadNeighborScore(doc, db, layer, tx, ty, p, dmap) {
    const W = doc.width, H = doc.height;
    let s = 0;
    for (const [bit, dx, dy, obit] of QUAD_ADJ) {
      if (!(p & bit)) continue;
      const x = tx + dx, y = ty + dy;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const ci = y * W + x;
      const d = dmap && dmap.has(ci) ? dmap.get(ci) : basePat(doc, db, layer, ci);
      if (d & obit) s++;
    }
    return s;
  }
  // 地面材质的「最近可用图案」：期望占位 D（raw）不一定有对应瓦片（如沙地只有 3/6/9/12/15 半格图案，没有单角 1/2/4/8）。
  // 规则：有就用；否则按 2*覆盖象限 - 2*多占象限 + 方向偏好 评分：
  //   · dir='v'（竖着画）优先左右半格 9/6，dir='h'（横着画）优先上下半格 12/3，dir=null 时最后偏好上下半格；
  //     这样竖向边界就是半格竖边、横向边界就是半格横边（三格时竖着画落成左右半格、横着画落成上下半格）；
  //   · 同样好时比与邻格同层期望占位（dmap）的连通数。
  function snapGroundPat(doc, db, layer, tx, ty, D, dmap, dir) {
    if (!D) return 0;
    const mat = db.materials.get(layer.mat);
    if (!mat) return 0;
    if (matHasPat(mat, D)) return D;
    const cands = [...mat.patterns.keys()].filter((p) => p && p !== 5 && p !== 10);
    let best = 0, bestKey = null;
    for (const p of cands) {
      const overlap = popcount4(p & D);
      if (!overlap) continue;
      const extra = popcount4(p & ~D);
      const orient = dir === 'v' ? ((p === 9 || p === 6) ? 1 : 0) : dir === 'h' ? ((p === 12 || p === 3) ? 1 : 0) : 0;
      const key = [overlap * 2 - extra * 2 + orient, -extra, quadNeighborScore(doc, db, layer, tx, ty, p, dmap), (p === 12 || p === 3) ? 1 : 0];
      if (!bestKey || cmpKey(key, bestKey) > 0) { bestKey = key; best = p; }
    }
    return best;
  }

  // 画 / 擦一个偏移格（1 瓦片大小、偏移半个瓦片；地图边界不足一格时只处理图内象限）。
  // 按材质角色处理同象限的其它图层，整格原子生效（任一象限非法 → 整格跳过）：
  //   · ground  地面：清掉这 4 个象限上方所有图层 + 把覆盖到的瓦片铺上地面（从墙体中抠出偏移格形状的地面）
  //   · wall    墙体：置这 4 个象限为墙体 + 清掉其它非地面图层的同象限（地面保留当底板）
  //   · overlay 叠层：置这 4 个象限 + 清掉上方叠层同象限；只有整格瓦片的材质（桥/入口）落在光标所在瓦片整格放置
  // 橡皮擦当前图层的这 4 个象限（地面 / 整格叠层整格擦除）。
  // coarseTile = 光标所在瓦片 {tx,ty}（地面 / 整格叠层整格操作用）。
  // 返回 'ok' | 'noop' | 'diag'（会形成对角图案）| 'nomatch'（该材质没有对应图案的瓦片）
  function paintOffsetCell(doc, db, layer, cx, cy, val, variant, outCells, coarseTile) {
    if (!layer || layer.kind !== 'tile' || !layer.mat) return 'noop';
    const W = doc.width, H = doc.height;
    if (cx < 0 || cy < 0 || cx > W || cy > H) return 'noop';
    const mat = db.materials.get(layer.mat);
    if (!mat) return 'noop';
    const role = matRole(mat);
    const idx = doc.stack.indexOf(layer);
    const qs = offsetQuads(doc, cx, cy);
    if (!qs.length) return 'noop';
    const ct = coarseTile || { tx: Math.min(W - 1, Math.max(0, Math.floor(cx))), ty: Math.min(H - 1, Math.max(0, Math.floor(cy))) };
    const cti = ct.ty * W + ct.tx;

    // 只有整格瓦片的叠层（桥 / 入口等）：按整格放置 / 擦除（落在光标所在瓦片）
    if (role === 'overlay' && isFullOnlyMat(mat)) {
      if (val) {
        const dirty = paintMaterial(doc, db, layer, ct.tx, ct.ty, variant);
        if (!dirty) return 'noop';
        if (outCells) for (const ci of dirty) outCells.add(ci);
        return 'ok';
      }
      const plan = new Map();
      plan.set(layer.id, { layer, ci: cti, pat: 0 });
      const cells = new Set();
      if (!applyPlan(doc, plan, cells)) return 'noop';
      if (outCells) for (const c of cells) outCells.add(c);
      return 'ok';
    }

    // 地面：走批量实现（单格也走它，保证与笔刷 / 矩形 / 拖拽同一套吸附规则）
    if (role === 'ground') return paintOffsetCells(doc, db, layer, [[cx, cy]], val, variant, outCells, ct);

    // 墙体 / 部分图案叠层：4 个象限一起规划、原子生效
    const plan = new Map();
    const put = (l, ci, np) => plan.set(l.id + ':' + ci, { layer: l, ci, pat: np });
    const cur = (l, ci) => { const e = plan.get(l.id + ':' + ci); return e ? e.pat : basePat(doc, db, l, ci); };
    if (val) {
      for (const q of qs) {
        const ci = q.ty * W + q.tx;
        let np = cur(layer, ci) | q.bit;
        if (np === 5 || np === 10) return 'diag';
        if (!matHasPat(mat, np)) {
          if (role === 'overlay') { np = bestSubsetPat(mat, np); if (!np) return 'nomatch'; }
          else return 'nomatch';
        }
        put(layer, ci, np);
      }
      const clearAt = (l, ci, bit, tx, ty) => {
        const bp = cur(l, ci);
        if (!(bp & bit)) return;
        let np = bp & ~bit;
        if (np === 5 || np === 10 || (np && !matHasPat(db.materials.get(l.mat), np))) {
          const cleared = bp & ~np;
          np = trimAfterClear(doc, db, l, ci, np, tx, ty, cleared);
        }
        put(l, ci, np);
      };
      for (const q of qs) {
        const ci = q.ty * W + q.tx;
        if (role === 'wall') {
          for (let i = 0; i < doc.stack.length; i++) {
            const l = doc.stack[i];
            if (l === layer || l.kind !== 'tile' || !l.mat) continue;
            const lm = db.materials.get(l.mat);
            if (!lm || matRole(lm) === 'ground') continue;
            clearAt(l, ci, q.bit, q.tx, q.ty);
          }
        } else {
          for (let i = idx + 1; i < doc.stack.length; i++) {
            const l = doc.stack[i];
            if (l.kind !== 'tile' || !l.mat) continue;
            clearAt(l, ci, q.bit, q.tx, q.ty);
          }
        }
      }
    } else {
      for (const q of qs) {
        const ci = q.ty * W + q.tx;
        const bp = cur(layer, ci);
        if (!(bp & q.bit)) continue;
        let np = bp & ~q.bit;
        if (np === 5 || np === 10 || (np && !matHasPat(mat, np))) np = trimAfterClear(doc, db, layer, ci, np, q.tx, q.ty, bp & ~np);
        put(layer, ci, np);
      }
    }
    const cells = new Set();
    if (!applyPlan(doc, plan, cells)) return 'noop';
    if (val && variant != null) for (const q of qs) layer.varTile[q.ty * W + q.tx] = variant & 15;
    if (outCells) for (const c of cells) outCells.add(c);
    return 'ok';
  }

  // 批量画 / 擦一组偏移格（笔刷 N×N / 矩形 / 拖拽一步的插值格）：
  //   · 地面：先把整批偏移格覆盖的象限按格汇总成期望占位，再统一吸附可用图案、统一清上方图层
  //     （逐格吸附会让整格填不满、边界走样：如 2×2 偏移格笔刷中间那格本应 15 却停在半格）；
  //   · 墙体 / 叠层：逐格走 paintOffsetCell（各自原子生效，对角跳过）。
  function paintOffsetCells(doc, db, layer, cells, val, variant, outCells, coarseTile, dir) {
    if (!layer || layer.kind !== 'tile' || !layer.mat) return 'noop';
    const mat = db.materials.get(layer.mat);
    if (!mat) return 'noop';
    const role = matRole(mat);
    if (role !== 'ground') {
      let any = false, last = 'noop';
      for (const c of cells) {
        const v = typeof variant === 'function' ? variant() : variant;
        const r = paintOffsetCell(doc, db, layer, c[0], c[1], val, v, outCells, coarseTile);
        if (r === 'ok') any = true;
        else if (r === 'diag' || r === 'nomatch') last = r;
      }
      return any ? 'ok' : last;
    }
    const W = doc.width, H = doc.height;
    const idx = doc.stack.indexOf(layer);
    const bitsOf = new Map();
    for (const c of cells) {
      const cx = c[0], cy = c[1];
      if (cx < 0 || cy < 0 || cx > W || cy > H) continue;
      for (const q of offsetQuads(doc, cx, cy)) {
        const ci = q.ty * W + q.tx;
        bitsOf.set(ci, (bitsOf.get(ci) || 0) | q.bit);
      }
    }
    if (!bitsOf.size) return 'noop';
    const plan = new Map();
    const put = (l, ci, np, raw) => plan.set(l.id + ':' + ci, { layer: l, ci, pat: np, raw });
    if (!val) {
      // 擦除：只擦这些象限（有半格图案的地面收敛成半格；只有整格的材质整格擦掉）
      for (const [ci, bits] of bitsOf) {
        const bp = basePat(doc, db, layer, ci);
        if (!(bp & bits)) continue;
        let np = bp & ~bits;
        if (np === 5 || np === 10 || (np && !matHasPat(mat, np))) {
          const cleared = bp & ~np;
          np = trimAfterClear(doc, db, layer, ci, np, ci % W, (ci / W) | 0, cleared);
        }
        put(layer, ci, np, np);
      }
    } else {
      const dmap = new Map();
      for (const [ci, bits] of bitsOf) dmap.set(ci, baseRaw(doc, db, layer, ci) | bits);
      for (const [ci, raw] of dmap) {
        const tx = ci % W, ty = (ci / W) | 0;
        const P = snapGroundPat(doc, db, layer, tx, ty, raw, dmap, dir || null);
        if (!P) return 'nomatch';
        put(layer, ci, P, raw);
      }
      // 清掉上方所有图层的这些象限（按层 + 格汇总后一次性收敛，避免逐象限裁剪）
      for (let i = idx + 1; i < doc.stack.length; i++) {
        const l = doc.stack[i];
        if (l.kind !== 'tile' || !l.mat) continue;
        const lm = db.materials.get(l.mat);
        for (const [ci, bits] of bitsOf) {
          const bp = basePat(doc, db, l, ci);
          if (!(bp & bits)) continue;
          let np = bp & ~bits;
          if (np === 5 || np === 10 || (np && !matHasPat(lm, np))) {
            const cleared = bp & ~np;
            np = trimAfterClear(doc, db, l, ci, np, ci % W, (ci / W) | 0, cleared);
          }
          put(l, ci, np, np);
        }
      }
    }
    const changed = new Set();
    if (!applyPlan(doc, plan, changed)) return 'noop';
    if (val) for (const ci of bitsOf.keys()) {
      const v = typeof variant === 'function' ? variant(ci) : variant;
      if (v != null) layer.varTile[ci] = v & 15;
    }
    if (outCells) for (const c of changed) outCells.add(c);
    return 'ok';
  }

  // 某四分之一格（全局 qx,qy）上「看得见的材质」：最上层可见瓦片层在该象限有占位（或例外瓦片）
  function quadVisibleMat(doc, db, qx, qy) {
    const W = doc.width, cell = (qy >> 1) * W + (qx >> 1);
    const bit = quadBitOf(qx, qy);
    for (let i = doc.stack.length - 1; i >= 0; i--) {
      const l = doc.stack[i];
      if (l.kind !== 'tile' || l.visible === false || !l.mat) continue;
      if (l.extraTiles && l.extraTiles.has(cell)) {
        const t = db.tileFromGid(l.extraTiles.get(cell), doc);
        if (t && (db.transformMask(t.tile.mask, t.flags) & bit)) return t.tile.material;
        continue;
      }
      if (l.pat[cell] & bit) return l.mat;
    }
    return null;
  }
  // 该四分之一格上是否有指定材质的可见占位（叠层下面压着的地面材质也算，如树叶下的草地）
  function quadHasMaterial(doc, db, qx, qy, matKey) {
    const W = doc.width, cell = (qy >> 1) * W + (qx >> 1);
    const bit = quadBitOf(qx, qy);
    for (let i = doc.stack.length - 1; i >= 0; i--) {
      const l = doc.stack[i];
      if (l.kind !== 'tile' || l.visible === false || !l.mat) continue;
      if (l.extraTiles && l.extraTiles.has(cell)) {
        const t = db.tileFromGid(l.extraTiles.get(cell), doc);
        if (t && t.tile.material === matKey && (db.transformMask(t.tile.mask, t.flags) & bit)) return true;
        continue;
      }
      if (l.mat === matKey && (l.pat[cell] & bit)) return true;
    }
    return false;
  }

  function cellHasMaterial(doc, layer, tx, ty) {
    const ci = ty * doc.width + tx;
    return layer.extraTiles.has(ci) || layer.pat[ci] !== 0;
  }

  // ---------- 油漆桶（¼ 格：连通同材质区域整体替换） ----------
  function tileProvider(doc, tx, ty) {
    const W = doc.width, cell = ty * W + tx;
    for (let i = doc.stack.length - 1; i >= 0; i--) {
      const l = doc.stack[i];
      if (l.kind !== 'tile' || l.visible === false || !l.mat) continue;
      if (l.extraTiles && l.extraTiles.has(cell)) return { layer: l, key: 'x:' + l.id + ':' + l.extraTiles.get(cell), extra: true };
      if (l.pat[cell]) return { layer: l, key: l.mat };
    }
    return { layer: null, key: '' };
  }
  // 某个 ¼ 格上看得见的材质（与 quadVisibleMat 同口径，带图层与例外瓦片 key）
  function quadProvider(doc, db, qx, qy) {
    const W = doc.width, cell = (qy >> 1) * W + (qx >> 1), bit = quadBitOf(qx, qy);
    for (let i = doc.stack.length - 1; i >= 0; i--) {
      const l = doc.stack[i];
      if (l.kind !== 'tile' || l.visible === false || !l.mat) continue;
      if (l.extraTiles && l.extraTiles.has(cell)) {
        const t = db.tileFromGid(l.extraTiles.get(cell), doc);
        if (t && (db.transformMask(t.tile.mask, t.flags) & bit)) return { layer: l, key: 'x:' + l.id + ':' + l.extraTiles.get(cell), extra: true };
        continue;
      }
      if (l.pat[cell] & bit) return { layer: l, key: l.mat };
    }
    return { layer: null, key: '' };
  }

  // 把 (qx,qy) 所在的连通同材质区域（四邻接、¼ 格）一次性换成 activeLayer 的材质：
  //   每个 ¼ 格按材质角色处理（地面清上方、墙体清非地面、叠层只清上方叠层）
  function bucketFillQuad(doc, db, activeLayer, qx, qy, opts) {
    opts = opts || {};
    if (!activeLayer || activeLayer.kind !== 'tile' || !activeLayer.mat) return null;
    const W = doc.width, H = doc.height, FW = W * 2, FH = H * 2;
    if (qx < 0 || qy < 0 || qx >= FW || qy >= FH) return null;
    const start = quadProvider(doc, db, qx, qy);
    if (start.key === activeLayer.mat) return { noop: true, region: 0, count: 0, changed: [] };
    const seen = new Uint8Array(FW * FH);
    const region = [];
    const st = [qy * FW + qx];
    seen[qy * FW + qx] = 1;
    while (st.length) {
      const qi = st.pop();
      const x = qi % FW, y = (qi / FW) | 0;
      if (quadProvider(doc, db, x, y).key !== start.key) continue;
      region.push(qi);
      if (x > 0 && !seen[qi - 1]) { seen[qi - 1] = 1; st.push(qi - 1); }
      if (x < FW - 1 && !seen[qi + 1]) { seen[qi + 1] = 1; st.push(qi + 1); }
      if (y > 0 && !seen[qi - FW]) { seen[qi - FW] = 1; st.push(qi - FW); }
      if (y < FH - 1 && !seen[qi + FW]) { seen[qi + FW] = 1; st.push(qi + FW); }
    }
    const pickVar = typeof opts.pickVariant === 'function' ? opts.pickVariant : null;
    const dirty = new Set();
    let count = 0, diag = 0, nomatch = 0;
    // 按瓦片分组：同一格的象限合成一个掩码一次性落笔（地面吸附图案 / 清上方图层都按整格算，避免逐象限误收敛）；
    // 墙体 / 叠层如果整格会形成对角图案，再退回逐象限多轮落笔。
    const byCell = new Map();
    for (const qi of region) {
      const x = qi % FW, y = (qi / FW) | 0;
      const ci = (y >> 1) * W + (x >> 1);
      let e = byCell.get(ci);
      if (!e) { e = { bits: 0, quads: [], v: pickVar ? pickVar() : null }; byCell.set(ci, e); }
      const bit = quadBitOf(x, y);
      if (!(e.bits & bit)) { e.bits |= bit; e.quads.push([x, y]); }
    }
    for (const [ci, e] of byCell) {
      const tx = ci % W, ty = (ci / W) | 0;
      const r = paintCellQuads(doc, db, activeLayer, tx, ty, e.bits, 1, e.v, dirty);
      if (r === 'ok') { count += popcount4(e.bits); continue; }
      if (r === 'nomatch') { nomatch += popcount4(e.bits); continue; }
      if (r !== 'diag') continue;
      let todo = e.quads.slice();
      for (let pass = 0; pass < 5 && todo.length; pass++) {
        const next = [];
        for (const [x, y] of todo) {
          const rr = paintCellQuads(doc, db, activeLayer, tx, ty, quadBitOf(x, y), 1, e.v, dirty);
          if (rr === 'ok') count++;
          else if (rr === 'nomatch') nomatch++;
          else if (rr === 'diag') next.push([x, y]);
        }
        todo = next;
      }
      diag += todo.length;
    }
    return { changed: [...dirty], region: region.length, count, diag, nomatch };
  }
  // 兼容旧签名：按瓦片坐标从该格左上 ¼ 格开始填充
  function bucketFill(doc, db, activeLayer, tx, ty, opts) {
    return bucketFillQuad(doc, db, activeLayer, tx * 2, ty * 2, opts);
  }

  // ---------- 属性工具 ----------
  function getProp(holder, name) {
    const list = holder.properties || [];
    for (const p of list) if (p.name === name) return p.value;
    return undefined;
  }
  function setProp(holder, name, value, type) {
    if (!holder.properties) holder.properties = [];
    const list = holder.properties;
    let p = list.find((x) => x.name === name);
    if (!p) {
      if (value === undefined || value === null) return;
      p = { name, type: type || inferType(value), value };
      list.push(p);
    }
    if (value === undefined || value === null) { list.splice(list.indexOf(p), 1); return; }
    p.value = value;
    if (type) p.type = type;
  }
  function inferType(v) {
    if (typeof v === 'boolean') return 'bool';
    if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'float';
    return 'string';
  }
  function objectProps(obj) {
    const o = {};
    for (const p of obj.properties || []) o[p.name] = p.value;
    return o;
  }

  // ---------- 撤销快照 ----------
  function snapLayer(l) {
    if (l.kind === 'tile') {
      return {
        kind: 'tile', id: l.id, name: l.name, visible: l.visible, properties: clone(l.properties),
        extra: clone(l.extra), mat: l.mat, grid: new Uint8Array(l.grid), pat: new Uint8Array(l.pat), raw: new Uint8Array(l.raw || l.pat),
        varTile: new Uint8Array(l.varTile), origGid: new Uint32Array(l.origGid), extraTiles: new Map(l.extraTiles),
      };
    }
    if (l.kind === 'object') {
      return {
        kind: 'object', id: l.id, name: l.name, visible: l.visible, properties: clone(l.properties),
        extra: clone(l.extra), objects: clone(l.objects),
      };
    }
    return { kind: 'other', raw: clone(l.raw) };
  }
  function cloneSnapLayer(l) {
    if (l.kind === 'tile') {
      return {
        kind: 'tile', id: l.id, name: l.name, visible: l.visible, properties: clone(l.properties),
        extra: clone(l.extra), mat: l.mat, grid: new Uint8Array(l.grid), pat: new Uint8Array(l.pat), raw: new Uint8Array(l.raw || l.pat),
        varTile: new Uint8Array(l.varTile), origGid: new Uint32Array(l.origGid), extraTiles: new Map(l.extraTiles),
      };
    }
    if (l.kind === 'object') {
      return {
        kind: 'object', id: l.id, name: l.name, visible: l.visible, properties: clone(l.properties),
        extra: clone(l.extra), objects: clone(l.objects),
      };
    }
    return { kind: 'other', raw: clone(l.raw) };
  }
  function snapshotDoc(doc) {
    return {
      name: doc.name, path: doc.path, dirty: doc.dirty,
      properties: clone(doc.properties), nextLayerId: doc.nextLayerId, nextObjectId: doc.nextObjectId,
      stack: doc.stack.map(snapLayer),
    };
  }
  function restoreSnapshot(doc, snap) {
    doc.name = snap.name; doc.path = snap.path; doc.dirty = snap.dirty;
    doc.properties = clone(snap.properties);
    doc.nextLayerId = snap.nextLayerId; doc.nextObjectId = snap.nextObjectId;
    doc.stack = snap.stack.map(cloneSnapLayer);
  }

  ME.DOC = {
    MOD, clone, bytesToB64, b64ToBytes, decodeLayer, encodeLayer,
    isGroundMat, isWallMat, isOverlayMat, isErodeMat, matRole,
    quadBitOf, layerTileAt, importTmj, exportTmj, exportCellGid,
    createDoc, makeTileLayer, makeObjectLayer,
    paintQuad, paintCellQuads, paintOffsetCell, paintOffsetCells, offsetQuads, snapGroundPat, paintMaterial, cellHasMaterial, quadVisibleMat, quadHasMaterial,
    quadProvider, tileProvider, bucketFillQuad, bucketFill,
    getProp, setProp, inferType, objectProps,
    snapshotDoc, restoreSnapshot,
  };
})();
