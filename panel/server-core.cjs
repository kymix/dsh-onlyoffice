// server-core.cjs — ONLYOFFICE panel service, embeddable in the DSH Host plugin.
// CJS on purpose: loaded via createRequire from the ESM host half.
// Adds over the old standalone MVP: persistent issued keys (keys.json), forcesave API, explicit options.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const JWT_EXPIRES = 4 * 3600;

function createCore(opts) {
  const {
    port = 9000,
    host = '127.0.0.1',
    jwtSecret,
    dsOrigin = 'http://localhost',
    allowedRoots = [],
    dataDir,
    log = console.log,
  } = opts;
  if (!jwtSecret) throw new Error('jwtSecret required');
  if (!dataDir) throw new Error('dataDir required');
  fs.mkdirSync(dataDir, { recursive: true });
  const DOCS = path.join(dataDir, 'docs');
  const EVENTS = path.join(dataDir, 'events');
  fs.mkdirSync(DOCS, { recursive: true });
  fs.mkdirSync(EVENTS, { recursive: true });
  const BASE = `http://${host}:${port}`;
  const KEYSTORE = path.join(dataDir, 'keys.json');

  // ---- persistent issued keys: { [lowerAbs]: { key, mtimeMs, title } } ----
  let keyStore = {};
  try { keyStore = JSON.parse(fs.readFileSync(KEYSTORE, 'utf8')); } catch { keyStore = {}; }
  function persistKeys() {
    // synchronous atomic write: forcesave may arrive milliseconds after issuance
    try {
      const tmp = KEYSTORE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(keyStore));
      fs.renameSync(tmp, KEYSTORE);
    } catch (e) { log('[panel] keys.json save failed: ' + e.message); }
  }

  // ---- ACL & key derivation ----
  function rootsRaw() { return allowedRoots.length ? allowedRoots : []; }
  function rootPrefixes() { return rootsRaw().map(r => path.resolve(r).toLowerCase() + path.sep); }
  function findBasenameInRoots(baseName) {
    const want = baseName.toLowerCase();
    for (const root of rootsRaw()) {
      const queue = [[root, 0]];
      let dirs = 0;
      while (queue.length && dirs < 2000) {
        const [dir, depth] = queue.shift();
        dirs++;
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
        for (const e of entries) {
          const full = path.join(dir, e.name);
          if (e.isDirectory()) {
            if (depth < 3 && !e.name.startsWith('.') && !/^(node_modules|installer|\.git)$/i.test(e.name)) queue.push([full, depth + 1]);
          } else if (e.name.toLowerCase() === want) return full;
        }
      }
    }
    return null;
  }
  function resolveAllowed(rawPath) {
    let x;
    try { x = decodeURIComponent(String(rawPath || '')); } catch { return null; }
    if (!x) return null;
    x = x.replace(/^\/+([A-Za-z]:[\\/])/, '$1');
    x = x.replace(/^session\/[^\\/]+[\\/]/i, '');
    const roots = rootsRaw();
    if (!roots.length) return null;
    let p = path.isAbsolute(x) ? path.resolve(x) : path.resolve(roots[0], x);
    const low = p.toLowerCase();
    if (!rootPrefixes().some(r => low.startsWith(r))) return null;
    if (!/\.docx$/i.test(p)) return null;
    if (path.basename(p).startsWith('~$')) return null;
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) {
      const found = findBasenameInRoots(path.basename(p));
      if (!found) return null;
      p = found;
    }
    return p;
  }
  function keyForAbs(absPath) {
    const st = fs.statSync(absPath);
    const id = absPath.toLowerCase();
    const rec = keyStore[id];
    if (rec && rec.mtimeMs === st.mtimeMs) return rec.key;
    const key = 'd' + crypto.createHash('md5').update(id + '@' + st.mtimeMs + '@' + crypto.randomBytes(4).toString('hex')).digest('hex').slice(0, 24);
    keyStore[id] = { key, mtimeMs: st.mtimeMs, title: path.basename(absPath) };
    persistKeys();
    return key;
  }

  // ---- JWT ----
  function jwtSign(payload) {
    const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    const head = b64({ alg: 'HS256', typ: 'JWT' });
    const body = b64(payload);
    const sig = crypto.createHmac('sha256', jwtSecret).update(head + '.' + body).digest('base64url');
    return head + '.' + body + '.' + sig;
  }
  function jwtVerify(token) {
    if (!token) return null;
    const parts = String(token).split('.');
    if (parts.length !== 3) return null;
    let payload;
    try { payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString()); } catch { return null; }
    const expect = crypto.createHmac('sha256', jwtSecret).update(parts[0] + '.' + parts[1]).digest('base64url');
    const a = Buffer.from(parts[2]); const b = Buffer.from(expect);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    if (payload.exp && payload.exp * 1000 < Date.now()) return null;
    return payload;
  }
  const exp4h = () => Math.floor(Date.now() / 1000) + JWT_EXPIRES;

  // ---- docs-directory (legacy) helpers, kept for test-loop ----
  function safeName(raw) {
    const name = decodeURIComponent(String(raw || ''));
    if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) return null;
    return name;
  }
  function legacyKey(name) {
    const abs = path.join(DOCS, name);
    const st = fs.statSync(abs);
    const id = abs.toLowerCase();
    const rec = keyStore[id];
    if (rec && rec.mtimeMs === st.mtimeMs) return rec.key;
    const key = 'd' + crypto.createHash('md5').update(id + '@' + st.mtimeMs + '@' + crypto.randomBytes(4).toString('hex')).digest('hex').slice(0, 24);
    keyStore[id] = { key, mtimeMs: st.mtimeMs, title: name };
    persistKeys();
    return key;
  }
  function buildEditorConfig(name) {
    const tok = payload => jwtSign(payload);
    const c = {
      document: {
        fileType: path.extname(name).replace('.', ''),
        key: legacyKey(name),
        title: name,
        url: `${BASE}/document/${encodeURIComponent(name)}?access_token=${tok({ filename: name, exp: exp4h() })}`,
        permissions: { edit: true, download: true },
      },
      documentType: 'word',
      editorConfig: {
        callbackUrl: `${BASE}/callback/${encodeURIComponent(name)}?access_token=${tok({ filename: name, exp: exp4h() })}`,
        mode: 'edit', lang: 'zh-CN', user: { id: 'local-user', name: '本地用户' },
      },
    };
    c.token = jwtSign({ ...c, exp: exp4h() });
    return c;
  }
  function buildConfigForAbs(absPath) {
    const q = encodeURIComponent(absPath);
    const tok = payload => jwtSign(payload);
    const c = {
      document: {
        fileType: 'docx', key: keyForAbs(absPath), title: path.basename(absPath),
        url: `${BASE}/document2?p=${q}&access_token=${tok({ path: absPath, exp: exp4h() })}`,
        permissions: { edit: true, download: true },
      },
      documentType: 'word',
      editorConfig: {
        callbackUrl: `${BASE}/callback2?p=${q}&access_token=${tok({ path: absPath, exp: exp4h() })}`,
        mode: 'edit', lang: 'zh-CN', user: { id: 'local-user', name: '本地用户' },
      },
    };
    c.token = jwtSign({ ...c, exp: exp4h() });
    return c;
  }

  // ---- outbound helpers ----
  function httpReq(url, { method = 'GET', headers = {}, body, timeoutMs = 30000 } = {}) {
    return new Promise((resolve, reject) => {
      const u = new URL(url);
      const req = http.request(u, { method, headers, timeout: timeoutMs }, res => {
        const ch = [];
        res.on('data', c => ch.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(ch) }));
      });
      req.on('error', reject);
      req.on('timeout', () => req.destroy(new Error('timeout ' + url)));
      if (body) req.write(body);
      req.end();
    });
  }
  function readBody(req, limit = 64 * 1048576) {
    return new Promise((resolve, reject) => {
      const ch = []; let n = 0;
      req.on('data', c => { n += c.length; if (n > limit) { reject(new Error('body too large')); req.destroy(); } else ch.push(c); });
      req.on('end', () => resolve(Buffer.concat(ch)));
      req.on('error', reject);
    });
  }
  async function saveTo(destPath, sourceUrl) {
    const res = await httpReq(sourceUrl, { timeoutMs: 60000 });
    if (res.status !== 200) throw new Error('fetch ' + res.status);
    const tmp = destPath + '.saving-' + crypto.randomBytes(4).toString('hex');
    fs.writeFileSync(tmp, res.body);
    fs.renameSync(tmp, destPath);
    log('[panel][save] ' + destPath + ' updated ' + res.body.length + 'B');
  }

  // ---- public ops for the agent tool ----
  async function forcesave(absPath) {
    const st = fs.statSync(absPath);
    const id = absPath.toLowerCase();
    const rec = keyStore[id];
    if (!rec || rec.mtimeMs !== st.mtimeMs) {
      // no session ever opened this exact version
      const probe = buildConfigForAbs(absPath); // records current key
      return { error: 'no-issued-key', note: 'no editor session known for the current file version', key: probe.document.key };
    }
    const payload = { c: 'forcesave', key: rec.key };
    const res = await httpReq(dsOrigin + '/command?shardkey=' + encodeURIComponent(rec.key), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + jwtSign(payload) },
      body: JSON.stringify({ ...payload, token: jwtSign(payload) }),
    });
    let parsed; try { parsed = JSON.parse(res.body.toString()); } catch { parsed = { raw: res.body.toString().slice(0, 200) }; }
    return { status: res.status, result: parsed, key: rec.key };
  }
  function stateOf(absPath) {
    const st = fs.statSync(absPath);
    const rec = keyStore[absPath.toLowerCase()];
    let lastEvent = null;
    try { lastEvent = JSON.parse(fs.readFileSync(path.join(EVENTS, path.basename(absPath) + '.last.json'), 'utf8')); } catch {}
    return { path: absPath, exists: true, size: st.size, mtimeMs: st.mtimeMs, issuedKey: rec ? rec.key : null, lastEvent };
  }

  // ---- HTTP app ----
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, BASE);
    const seg = u.pathname.split('/').filter(Boolean);
    const send = (code, body, type = 'application/json') => {
      res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '86400' });
        return res.end();
      }
      if (req.method === 'GET' && seg.length === 0) return send(200, 'onlyoffice-panel service (DSH host embedded)');
      if (req.method === 'GET' && seg[0] === 'api' && seg[1] === 'beat') {
        log('[panel][beat] ' + (u.searchParams.get('e') || '?') + ' ' + (u.searchParams.get('addr') || u.searchParams.get('path') || ''));
        return send(200, { ok: 1 });
      }
      if (req.method === 'GET' && seg[0] === 'api' && seg[1] === 'list') return send(200, { files: fs.readdirSync(DOCS).filter(f => !f.startsWith('.')) });
      if (req.method === 'GET' && seg[0] === 'api' && seg[1] === 'config' && seg[2]) {
        const name = safeName(seg[2]);
        if (!name || !fs.existsSync(path.join(DOCS, name))) return send(404, { error: 1 });
        return send(200, { config: buildEditorConfig(name), dsApiJs: dsOrigin + '/web-apps/apps/api/documents/api.js' });
      }
      if (req.method === 'GET' && seg[0] === 'api' && seg[1] === 'open') {
        const abs = resolveAllowed(u.searchParams.get('p') || '');
        log('[panel][open] ' + (u.searchParams.get('p') || '') + ' -> ' + (abs || 'REJECTED'));
        if (!abs) return send(403, { error: 1, message: '路径不在允许范围、非 docx 或不存在' });
        return send(200, { config: buildConfigForAbs(abs), dsApiJs: dsOrigin + '/web-apps/apps/api/documents/api.js' });
      }
      if (req.method === 'GET' && seg[0] === 'api' && seg[1] === 'state2') {
        const abs = resolveAllowed(u.searchParams.get('p') || '');
        if (!abs) return send(403, { error: 1 });
        return send(200, stateOf(abs));
      }
      if (req.method === 'GET' && seg[0] === 'document2') {
        const raw = u.searchParams.get('p') || '';
        const abs = resolveAllowed(raw);
        const claims = jwtVerify(u.searchParams.get('access_token'));
        if (!abs || !claims || claims.path !== abs) return send(403, { error: 1 });
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(abs).size });
        return fs.createReadStream(abs).pipe(res);
      }
      if (req.method === 'GET' && (seg[0] === 'document' || seg[0] === 'fixture')) {
        const dir = seg[0] === 'document' ? DOCS : path.join(dataDir, 'fixture');
        const name = safeName(seg[1]);
        if (!name) return send(400, { error: 1 });
        const claims = jwtVerify(u.searchParams.get('access_token'));
        if (!claims || claims.filename !== name) return send(403, { error: 1 });
        const file = path.join(dir, name);
        if (!fs.existsSync(file)) return send(404, { error: 1 });
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(file).size });
        return fs.createReadStream(file).pipe(res);
      }
      if (req.method === 'POST' && seg[0] === 'callback' && seg[1]) {
        const name = safeName(seg[1]);
        const claims = jwtVerify(u.searchParams.get('access_token'));
        if (!name || !claims || claims.filename !== name) return send(403, { error: 1 });
        let body; try { body = JSON.parse((await readBody(req)).toString('utf8')); } catch { return send(400, { error: 1 }); }
        const inner = jwtVerify(body.token) || jwtVerify(String(req.headers.authorization || '').replace(/^Bearer /i, ''));
        const data = inner || body;
        try { fs.writeFileSync(path.join(EVENTS, name + '.last.json'), JSON.stringify({ at: new Date().toISOString(), ...data })); } catch {}
        log('[panel][callback] ' + name + ' status=' + data.status);
        if (data.status === 2 || data.status === 6) {
          try { await saveTo(path.join(DOCS, name), data.url); } catch (e) { log('[panel][callback] save failed: ' + e.message); return send(200, { error: 1 }); }
        }
        return send(200, { error: 0 });
      }
      if (req.method === 'POST' && seg[0] === 'callback2') {
        const raw = u.searchParams.get('p') || '';
        const abs = resolveAllowed(raw);
        const claims = jwtVerify(u.searchParams.get('access_token'));
        if (!abs || !claims || claims.path !== abs) return send(403, { error: 1 });
        let body; try { body = JSON.parse((await readBody(req)).toString('utf8')); } catch { return send(400, { error: 1 }); }
        const inner = jwtVerify(body.token) || jwtVerify(String(req.headers.authorization || '').replace(/^Bearer /i, ''));
        const data = inner || body;
        try { fs.writeFileSync(path.join(EVENTS, path.basename(abs) + '.last.json'), JSON.stringify({ at: new Date().toISOString(), ...data, viaAbs: abs })); } catch {}
        log('[panel][callback2] ' + path.basename(abs) + ' status=' + data.status);
        if (data.status === 2 || data.status === 6) {
          try { await saveTo(abs, data.url); } catch (e) { log('[panel][callback2] save failed: ' + e.message); return send(200, { error: 1 }); }
        }
        return send(200, { error: 0 });
      }
      return send(404, { error: 1 });
    } catch (e) {
      log('[panel][error] ' + e.message);
      return send(500, { error: 1, message: e.message });
    }
  });

  function listen() {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => { server.removeListener('error', reject); resolve({ host, port }); });
    });
  }
  return {
    listen,
    stop: () => new Promise(resolve => {
      let done = false;
      const fin = () => { if (!done) { done = true; resolve(); } };
      try { server.closeAllConnections && server.closeAllConnections(); } catch { /* noop */ }
      server.close(fin);
      setTimeout(fin, 2000).unref();
    }),
    forcesave, stateOf, resolveAllowed, buildConfigForAbs,
  };
}

module.exports = { createCore };
