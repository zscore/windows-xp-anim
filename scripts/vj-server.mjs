// Dev server for the VJ tool: serves the repo as static files (npm run vj → http://localhost:8137/vj/)
// plus a small API so videos added in the browser end up in assets/videos/ ("My Videos"):
//   GET  /api/videos               → [{ name, src, link }] for every playable file in assets/videos/
//   POST /api/videos/link          { name, size } → finds the original on disk (Spotlight, then a walk of the usual
//                                  folders) by name + size and symlinks it into assets/videos/. 404 if not found.
//   POST /api/videos/upload?name=  raw bytes → saves a copy into assets/videos/ (fallback when no original is found)
// Listens on localhost only.
import { createServer } from 'node:http';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, statSync, lstatSync, readlinkSync, symlinkSync, realpathSync } from 'node:fs';
import { join, extname, basename, normalize, sep } from 'node:path';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';

const ROOT = new URL('..', import.meta.url).pathname;
const DIR = join(ROOT, 'assets/videos');
const PORT = +process.env.PORT || 8137;
const VIDEO_RE = /\.(mp4|webm|mov|m4v|ogv|mkv)$/i;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.ogv': 'video/ogg', '.mkv': 'video/x-matroska', '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };

const sortName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
function listVideos() {
  if (!existsSync(DIR)) return [];
  return readdirSync(DIR).filter(f => VIDEO_RE.test(f) && !f.startsWith('.') && existsSync(join(DIR, f))).sort(sortName).map(f => {
    const p = join(DIR, f), link = lstatSync(p).isSymbolicLink() ? readlinkSync(p) : null;
    return { name: f, src: `../assets/videos/${encodeURIComponent(f)}`, link };
  });
}

// Spotlight finds files anywhere quickly; the walk covers folders Spotlight hasn't indexed.
const mdfind = name => new Promise(res => execFile('mdfind', ['-name', name], { timeout: 5000, maxBuffer: 1 << 22 }, (e, out) => res(e ? [] : out.split('\n').filter(Boolean))));
function walk(dir, name, depth, out, budget) {
  if (depth < 0 || budget.n-- <= 0) return;
  let ents; try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'Library') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, name, depth - 1, out, budget);
    else if (e.name === name) out.push(p);
  }
}
async function findOriginal(name, size) {
  const realDir = existsSync(DIR) ? realpathSync(DIR) : DIR;
  const ok = p => { try { const s = statSync(p); return s.isFile() && s.size === size && !realpathSync(p).startsWith(realDir + sep) && !p.startsWith(DIR + sep); } catch { return false; } };
  const hit = (await mdfind(name)).filter(p => basename(p) === name).find(ok);
  if (hit) return hit;
  const H = homedir(), found = [], budget = { n: 20000 };
  for (const d of ['Movies', 'Downloads', 'Desktop', 'Documents', 'Pictures', 'Music']) walk(join(H, d), name, 5, found, budget);
  return found.find(ok) || null;
}

// A free name in assets/videos/; if `target` is given and a link to it already exists, reuse that.
function slot(name, target) {
  const ext = extname(name), stem = basename(name, ext);
  for (let i = 1; ; i++) {
    const f = i === 1 ? name : `${stem} (${i})${ext}`, p = join(DIR, f);
    let st; try { st = lstatSync(p); } catch { return { f, p, exists: false }; }
    if (target && st.isSymbolicLink() && readlinkSync(p) === target) return { f, p, exists: true };
  }
}
const cleanName = n => basename(String(n || '')).replace(/[\0/\\]/g, '').trim();

const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const readBody = req => new Promise((res, rej) => { let b = ''; req.on('data', c => { b += c; if (b.length > 1e5) req.destroy(); }); req.on('end', () => res(b)); req.on('error', rej); });

async function api(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/videos') return json(res, 200, listVideos());
  if (req.method === 'POST' && url.pathname === '/api/videos/link') {
    const { name: raw, size } = JSON.parse(await readBody(req) || '{}'), name = cleanName(raw);
    if (!name || !VIDEO_RE.test(name) || !(size > 0)) return json(res, 400, { error: 'need a video name and size' });
    const orig = await findOriginal(name, size);
    if (!orig) return json(res, 404, { error: `couldn't find ${name} on disk` });
    mkdirSync(DIR, { recursive: true });
    const s = slot(name, orig);
    if (!s.exists) symlinkSync(orig, s.p);
    console.log(`linked ${s.f} → ${orig}`);
    return json(res, 200, { name: s.f, src: `../assets/videos/${encodeURIComponent(s.f)}`, link: orig });
  }
  if (req.method === 'POST' && url.pathname === '/api/videos/upload') {
    const name = cleanName(url.searchParams.get('name'));
    if (!name || !VIDEO_RE.test(name)) return json(res, 400, { error: 'need a video name' });
    mkdirSync(DIR, { recursive: true });
    const s = slot(name), out = createWriteStream(s.p);
    req.pipe(out);
    out.on('finish', () => { console.log(`copied ${s.f}`); json(res, 200, { name: s.f, src: `../assets/videos/${encodeURIComponent(s.f)}`, link: null }); });
    out.on('error', e => json(res, 500, { error: e.message }));
    return;
  }
  json(res, 404, { error: 'not found' });
}

function serveFile(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  const p = normalize(join(ROOT, rel));
  if (!p.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  let st; try { st = statSync(p); } catch { res.writeHead(404); return res.end('Not found'); }
  if (st.isDirectory()) {
    if (!rel.endsWith('/')) { res.writeHead(301, { location: rel + '/' + url.search }); return res.end(); }
    const idx = join(p, 'index.html');
    if (existsSync(idx)) return serveFile(req, res, new URL(rel + 'index.html', url));
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(readdirSync(p).sort(sortName).map(f => `<a href="${encodeURIComponent(f)}">${f}</a>`).join('<br>'));
  }
  const type = TYPES[extname(p).toLowerCase()] || 'application/octet-stream', size = st.size;
  const head = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'no-cache' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    let a = m[1] ? +m[1] : size - +m[2], b = m[1] && m[2] ? +m[2] : size - 1;
    if (a >= size || a > b) { res.writeHead(416, { 'content-range': `bytes */${size}` }); return res.end(); }
    b = Math.min(b, size - 1);
    res.writeHead(206, { ...head, 'content-range': `bytes ${a}-${b}/${size}`, 'content-length': b - a + 1 });
    return req.method === 'HEAD' ? res.end() : createReadStream(p, { start: a, end: b }).pipe(res);
  }
  res.writeHead(200, { ...head, 'content-length': size });
  req.method === 'HEAD' ? res.end() : createReadStream(p).pipe(res);
}

createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  (url.pathname.startsWith('/api/') ? api(req, res, url) : Promise.resolve(serveFile(req, res, url)))
    .catch(e => { console.error(e); if (!res.headersSent) json(res, 500, { error: e.message }); else res.end(); });
}).listen(PORT, '127.0.0.1', () => console.log(`VJ: http://localhost:${PORT}/vj/  (videos → ${DIR})`));
