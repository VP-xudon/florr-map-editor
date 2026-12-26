#!/usr/bin/env node
// scripts/update-official.mjs — 抓取 florr 官方最新版本号，探测官方地图 / 瓦片库名单，写入 official.json
//
// 在线素材库（静态托管 / 本地服务）用 official.json 作为「florr 官方 CDN 版本号」的同源来源：
//   florr.io 首页 → versionHash = "<40位hex>" → 资源在 https://static.florr.io/<hash>/…
// GitHub Actions 定时运行本脚本并提交 official.json（见 .github/workflows/update-official.yml）。
//
// 用法：node scripts/update-official.mjs [--check]
//   --check  只打印结果，不写 official.json
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'official.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// 与 js/db.js、server.js 的候选名单保持一致（探测只保留真实存在的）
const MAP_CANDIDATES = [
  'a', 'ant_hell', 'ant_hole1', 'ant_hole2', 'ant_hole3', 'ant_hole4', 'ant_hole5', 'b',
  'battle_royale', 'crystal_room', 'desert', 'factory', 'garden', 'hel', 'jungle', 'ocean',
  'pvp1', 'pvp2', 'pvp3', 'sewers', 'training_grounds', 'worm',
  'br/main', 'br/ant_hell', 'br/factory', 'br/hel', 'br/ocean', 'br/sewers', 'br/victory',
];
const TSJ_CANDIDATES = [
  'static/tiles/tileset.tsj', 'static/tiles/garden.tsj', 'static/tiles/ant_hell.tsj', 'static/tiles/arena.tsj',
  'static/tiles/desert.tsj', 'static/tiles/factory.tsj', 'static/tiles/jungle.tsj', 'static/tiles/ocean.tsj',
  'static/tiles/pyramid.tsj', 'static/tiles/sewers.tsj', 'static/tiles/hel.tsj', 'static/tiles/shipwreck.tsj',
  'static/tiles/worm.tsj',
];

function parseHash(html) {
  const s = String(html || '');
  const m = /versionHash\s*=\s*["']([0-9a-f]{40})["']/.exec(s) || /baseHref\s*=\s*["']\/\/static\.florr\.io\/([0-9a-f]{40})\//.exec(s);
  return m ? m[1] : null;
}

function request(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: opts.method || 'GET',
      headers: Object.assign({ 'User-Agent': UA, 'Accept': '*/*', 'Accept-Language': 'en-US,en;q=0.9', 'Referer': 'https://florr.io/' }, opts.headers || {}),
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && (opts.depth || 0) < 4) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        request(next, Object.assign({}, opts, { depth: (opts.depth || 0) + 1 })).then(resolve, reject);
        return;
      }
      if (opts.headOnly) { res.resume(); resolve({ status: res.statusCode, body: '' }); return; }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.setTimeout(opts.timeout || 20000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function fetchHomeHtml() {
  const attempts = [];
  const tryGet = async (name, fn) => {
    try {
      const html = await fn();
      if (parseHash(html)) return html;
      attempts.push(name + ':no-hash');
    } catch (e) { attempts.push(name + ':' + (e && e.message ? e.message : e)); }
    return null;
  };
  // 1) Node https（Cloudflare 有时会质询非浏览器 TLS）
  let html = await tryGet('node', async () => {
    const r = await request('https://florr.io/', { headers: { 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } });
    return r.status === 200 ? r.body : '';
  });
  if (html) return html;
  // 2) 系统 curl（GitHub Actions / Windows 10+ 都自带；不同 TLS 指纹有时能过 Cloudflare）
  for (const extra of [[], ['--http1.1'], ['--http2']]) {
    html = await tryGet('curl' + extra.join(''), async () => {
      const out = execFileSync('curl', ['-sS', '-m', '20', '--compressed', '-A', UA, '-H', 'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', '-H', 'Accept-Language: en-US,en;q=0.9', ...extra, 'https://florr.io/'], { encoding: 'utf8', timeout: 25000, maxBuffer: 8 * 1024 * 1024 });
      return out;
    });
    if (html) return html;
  }
  // 3) wget / python3（不同客户端指纹）
  html = await tryGet('wget', async () => {
    const out = execFileSync('wget', ['-qO-', '--timeout=20', '--tries=1', '-U', UA, 'https://florr.io/'], { encoding: 'utf8', timeout: 25000, maxBuffer: 8 * 1024 * 1024 });
    return out;
  });
  if (html) return html;
  html = await tryGet('python3', async () => {
    const code = "import urllib.request;req=urllib.request.Request('https://florr.io/',headers={'User-Agent':'" + UA + "'});print(urllib.request.urlopen(req,timeout=20).read().decode('utf-8','replace'))";
    const out = execFileSync('python3', ['-c', code], { encoding: 'utf8', timeout: 25000, maxBuffer: 8 * 1024 * 1024 });
    return out;
  });
  if (html) return html;
  // 4) 公开 CORS / 读取代理兜底（GitHub Actions 的机房 IP 可能被 Cloudflare 质询）
  const proxied = [
    ['allorigins-raw', 'https://api.allorigins.win/raw?url=' + encodeURIComponent('https://florr.io/')],
    ['allorigins-get', 'https://api.allorigins.win/get?url=' + encodeURIComponent('https://florr.io/')],
    ['codetabs', 'https://api.codetabs.com/v1/proxy/?quest=' + encodeURIComponent('https://florr.io/')],
    ['jina', 'https://r.jina.ai/https://florr.io/'],
  ];
  for (let round = 0; round < 2; round++) {
    for (const [name, u] of proxied) {
      html = await tryGet(name + '#' + round, async () => {
        const r = await request(u, { timeout: 30000 });
        if (r.status !== 200) return '';
        if (name === 'allorigins-get') {
          try { return JSON.parse(r.body).contents || ''; } catch (e) { return ''; }
        }
        return r.body;
      });
      if (html) return html;
      await new Promise((res) => setTimeout(res, 800));
    }
  }
  console.warn('fetch attempts:', attempts.join(' | '));
  return null;
}

async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let idx = 0;
  const workers = [];
  for (let k = 0; k < Math.min(limit, items.length); k++) {
    workers.push((async () => {
      for (;;) {
        const i = idx++;
        if (i >= items.length) return;
        try { out[i] = await fn(items[i]); } catch (e) { out[i] = null; }
      }
    })());
  }
  await Promise.all(workers);
  return out;
}

(async () => {
  const checkOnly = process.argv.includes('--check');
  const html = await fetchHomeHtml();
  const hash = parseHash(html);
  if (!hash) {
    // 抓不到时保留现有 official.json（静态站继续用当前快照版本号），不让定时任务报红
    if (fs.existsSync(OUT)) {
      console.warn('无法从 florr.io 获取 versionHash（可能被 Cloudflare 拦截）——保留现有 official.json 不变');
      process.exit(0);
    }
    console.error('无法从 florr.io 获取 versionHash，且没有可保留的 official.json');
    process.exit(1);
  }
  const base = 'https://static.florr.io/' + hash + '/';
  console.log('versionHash:', hash);
  const [mapsRaw, tsjsRaw] = await Promise.all([
    pool(MAP_CANDIDATES, 8, async (n) => {
      const r = await request(base + 'static/maps/' + n + '.tmj', { method: 'HEAD', headOnly: true, timeout: 12000 });
      return r.status === 200 ? n : null;
    }),
    pool(TSJ_CANDIDATES, 8, async (rel) => {
      const r = await request(base + rel, { method: 'HEAD', headOnly: true, timeout: 12000 });
      return r.status === 200 ? rel : null;
    }),
  ]);
  const maps = mapsRaw.filter(Boolean);
  const tsjs = tsjsRaw.filter(Boolean);
  if (!maps.length || !tsjs.length) {
    console.warn('探测失败：maps=' + maps.length + ' tsjs=' + tsjs.length + '——保留现有 official.json 不变');
    process.exit(fs.existsSync(OUT) ? 0 : 1);
  }
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { /* ignore */ }
  const same = prev && prev.hash === hash && JSON.stringify(prev.maps) === JSON.stringify(maps) && JSON.stringify(prev.tsjs) === JSON.stringify(tsjs);
  const data = {
    source: 'florr.io',
    updated: same && prev.updated ? prev.updated : new Date().toISOString(),
    hash,
    base,
    maps,
    tsjs,
  };
  console.log('maps:', maps.length, maps.join(', '));
  console.log('tsjs:', tsjs.length, tsjs.join(', '));
  if (checkOnly) { console.log(JSON.stringify(data, null, 2)); return; }
  if (same) { console.log('official.json 无变化'); return; }
  fs.writeFileSync(OUT, JSON.stringify(data, null, 2) + '\n', 'utf8');
  console.log('已写入', OUT);
})().catch((e) => { console.error('ERR', e); process.exit(1); });
