// ONLYOFFICE MVP：本地文档存储 + 回调服务（零依赖，Node 18+）
// 启动：node server.js   → http://127.0.0.1:9000/editor?name=测试文档.docx
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { jwtSign, jwtVerify, httpReq, readBody } = require('./lib');

const ROOT = __dirname;
const DOCS = path.join(ROOT, 'docs');
const FIXTURE = path.join(ROOT, 'fixture');
const EVENTS = path.join(ROOT, 'events');
fs.mkdirSync(DOCS, { recursive: true });
fs.mkdirSync(FIXTURE, { recursive: true });
fs.mkdirSync(EVENTS, { recursive: true });

// ---- 配置（首次运行自动生成 JWT 密钥）----
const cfgPath = path.join(ROOT, 'config.json');
let cfg;
if (fs.existsSync(cfgPath)) {
  cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
} else {
  cfg = { port: 9000, dsOrigin: 'http://localhost', jwtSecret: crypto.randomBytes(24).toString('hex') };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  console.log('[init] 已生成 config.json（jwtSecret），安装 DS 后用 set-ds-jwt 同步该密钥');
}
const BASE = `http://127.0.0.1:${cfg.port}`;

function safeName(raw) {
  const name = decodeURIComponent(String(raw || ''));
  if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) return null;
  return name;
}

function fileKey(name) {
  const st = fs.statSync(path.join(DOCS, name));
  // DS 的 socket 路径经 nginx 版本前缀 location 转发，中文 key 会被解码后原样
  // 拼进转发请求行导致 400（$uri 解码陷阱），因此 key 必须纯 ASCII：用内容哈希
  return 'd' + crypto.createHash('md5').update(name + '@' + Math.floor(st.mtimeMs)).digest('hex').slice(0, 24);
}

function accessTokenFor(name) {
  return jwtSign({ filename: name, exp: Math.floor(Date.now() / 1000) + 4 * 3600 }, cfg.jwtSecret);
}

function docUrl(name) {
  return `${BASE}/document/${encodeURIComponent(name)}?access_token=${accessTokenFor(name)}`;
}

function buildEditorConfig(name) {
  const cfgObj = {
    document: {
      fileType: path.extname(name).replace('.', ''),
      key: fileKey(name),
      title: name,
      url: docUrl(name),
      permissions: { edit: true, download: true },
    },
    documentType: 'word',
    editorConfig: {
      callbackUrl: `${BASE}/callback/${encodeURIComponent(name)}?access_token=${accessTokenFor(name)}`,
      mode: 'edit',
      lang: 'zh-CN',
      user: { id: 'local-user', name: '本地用户' },
    },
  };
  cfgObj.token = jwtSign({ ...cfgObj, exp: Math.floor(Date.now() / 1000) + 4 * 3600 }, cfg.jwtSecret);
  return cfgObj;
}

function recordEvent(name, evt) {
  fs.writeFileSync(path.join(EVENTS, name + '.last.json'), JSON.stringify({ at: new Date().toISOString(), ...evt }));
}

// ---- 绝对路径模式（DSH 右侧栏面板用）：限定 allowedRoots 内的 docx 可直接编辑 ----
function allowedRoots() {
  const list = Array.isArray(cfg.allowedRoots) && cfg.allowedRoots.length ? cfg.allowedRoots : [path.resolve(ROOT, '..', '..')];
  return list.map(r => path.resolve(r).toLowerCase() + path.sep);
}

function rootsRaw() {
  return Array.isArray(cfg.allowedRoots) && cfg.allowedRoots.length ? cfg.allowedRoots : [path.resolve(ROOT, '..', '..')];
}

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
        } else if (e.name.toLowerCase() === want) {
          return full;
        }
      }
    }
  }
  return null;
}

function resolveAllowed(rawPath) {
  let x;
  try { x = decodeURIComponent(String(rawPath || '')); } catch { return null; }
  if (!x) return null;
  // 地址层可能给出 /C:/... 形态：剥掉盘符前的根斜杠
  x = x.replace(/^\/+([A-Za-z]:[\\/])/, '$1');
  // DSH 会话地址带 session/<id>/ 前缀：对文件树而言前缀后的路径才是工作区相对路径
  x = x.replace(/^session\/[^\\/]+[\\/]/i, '');
  const roots = rootsRaw();
  let p = path.isAbsolute(x) ? path.resolve(x) : path.resolve(roots[0], x);
  const low = p.toLowerCase();
  if (!allowedRoots().some(r => low.startsWith(r))) return null;
  if (!/\.docx$/i.test(p)) return null;
  if (path.basename(p).startsWith('~$')) return null; // Word 锁文件不是文档
  if (!fs.existsSync(p) || !fs.statSync(p).isFile()) {
    const found = findBasenameInRoots(path.basename(p)); // 路径前缀猜错时按文件名兜底
    if (!found) return null;
    p = found;
  }
  return p;
}

function keyForAbs(absPath) {
  const st = fs.statSync(absPath);
  return 'd' + crypto.createHash('md5').update(absPath.toLowerCase() + '@' + Math.floor(st.mtimeMs)).digest('hex').slice(0, 24);
}

function pathToken(absPath) {
  return jwtSign({ path: absPath, exp: Math.floor(Date.now() / 1000) + 4 * 3600 }, cfg.jwtSecret);
}

function buildConfigForAbs(absPath) {
  const q = encodeURIComponent(absPath);
  const cfgObj = {
    document: {
      fileType: 'docx',
      key: keyForAbs(absPath),
      title: path.basename(absPath),
      url: `${BASE}/document2?p=${q}&access_token=${pathToken(absPath)}`,
      permissions: { edit: true, download: true },
    },
    documentType: 'word',
    editorConfig: {
      callbackUrl: `${BASE}/callback2?p=${q}&access_token=${pathToken(absPath)}`,
      mode: 'edit',
      lang: 'zh-CN',
      user: { id: 'local-user', name: '本地用户' },
    },
  };
  cfgObj.token = jwtSign({ ...cfgObj, exp: Math.floor(Date.now() / 1000) + 4 * 3600 }, cfg.jwtSecret);
  return cfgObj;
}

async function saveTo(destPath, sourceUrl) {
  const res = await httpReq(sourceUrl, { timeoutMs: 60000 });
  if (res.status !== 200) throw new Error(`fetch ${res.status}`);
  const tmp = destPath + '.saving-' + crypto.randomBytes(4).toString('hex');
  fs.writeFileSync(tmp, res.body);
  fs.renameSync(tmp, destPath);
  console.log(`[save] ${destPath} 更新，${res.body.length} 字节`);
}

async function saveFromCallback(name, sourceUrl) {
  return saveTo(path.join(DOCS, name), sourceUrl);
}

// ---- HTTP 路由 ----
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, BASE);
  const seg = u.pathname.split('/').filter(Boolean);
  const send = (code, body, type = 'application/json') => {
    res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Max-Age': '86400',
      });
      return res.end();
    }
    if (req.method === 'GET' && seg[0] === '') {
      return send(200, 'ONLYOFFICE MVP。打开 /editor?name=<docx文件名>，文档放 docs/ 目录');
    }
    if (req.method === 'GET' && seg[0] === 'api' && seg[1] === 'list') {
      return send(200, { files: fs.readdirSync(DOCS).filter(f => !f.startsWith('.')) });
    }
    if (req.method === 'GET' && seg[0] === 'api' && seg[1] === 'state' && seg[2]) {
      const name = safeName(seg[2]); if (!name) return send(400, { error: 1 });
      const st = fs.statSync(path.join(DOCS, name));
      let last = null;
      try { last = JSON.parse(fs.readFileSync(path.join(EVENTS, name + '.last.json'), 'utf8')); } catch {}
      return send(200, { name, key: fileKey(name), size: st.size, mtimeMs: st.mtimeMs, lastEvent: last });
    }
    if (req.method === 'GET' && seg[0] === 'api' && seg[1] === 'config' && seg[2]) {
      const name = safeName(seg[2]); if (!name || !fs.existsSync(path.join(DOCS, name))) return send(404, { error: 1 });
      return send(200, { config: buildEditorConfig(name), dsApiJs: cfg.dsOrigin + '/web-apps/apps/api/documents/api.js' });
    }
    // ---- 面板端点：DSH 右侧栏编辑器使用 ----
    if (req.method === 'GET' && seg[0] === 'api' && seg[1] === 'beat') {
      console.log('[beat] ' + (u.searchParams.get('e') || '?') + ' ' + (u.searchParams.get('addr') || u.searchParams.get('path') || u.searchParams.get('hasTabs') || ''));
      return send(200, { ok: 1 });
    }
    if (req.method === 'GET' && seg[0] === 'api' && seg[1] === 'open') {
      const abs = resolveAllowed(u.searchParams.get('p') || '');
      console.log('[open] ' + (u.searchParams.get('p') || '') + ' -> ' + (abs || 'REJECTED'));
      if (!abs) return send(403, { error: 1, message: '路径不在 allowedRoots 内、非 docx 或不存在' });
      return send(200, { config: buildConfigForAbs(abs), dsApiJs: cfg.dsOrigin + '/web-apps/apps/api/documents/api.js' });
    }
    if (req.method === 'GET' && seg[0] === 'document2') {
      const raw = u.searchParams.get('p') || '';
      const abs = resolveAllowed(raw);
      const claims = jwtVerify(u.searchParams.get('access_token'), cfg.jwtSecret);
      if (!abs || !claims || claims.path !== abs) return send(403, { error: 1 });
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(abs).size });
      return fs.createReadStream(abs).pipe(res);
    }
    if (req.method === 'POST' && seg[0] === 'callback2') {
      const raw = u.searchParams.get('p') || '';
      const abs = resolveAllowed(raw);
      const claims = jwtVerify(u.searchParams.get('access_token'), cfg.jwtSecret);
      if (!abs || !claims || claims.path !== abs) return send(403, { error: 1 });
      let body; try { body = JSON.parse((await readBody(req)).toString('utf8')); } catch { return send(400, { error: 1 }); }
      const auth = String(req.headers.authorization || '');
      const inner = jwtVerify(body.token, cfg.jwtSecret) || jwtVerify(auth.replace(/^Bearer /i, ''), cfg.jwtSecret);
      const data = inner || body;
      recordEvent(path.basename(abs), { ...data, viaAbs: abs });
      console.log(`[callback2] ${path.basename(abs)} status=${data.status}`);
      if (data.status === 2 || data.status === 6) {
        try { await saveTo(abs, data.url); } catch (e) { console.log('[callback2] 保存失败:', e.message); return send(200, { error: 1 }); }
      }
      return send(200, { error: 0 });
    }
    if (req.method === 'GET' && seg[0] === 'editor') {
      const name = u.searchParams.get('name') || '测试文档.docx';
      let html = fs.readFileSync(path.join(ROOT, 'editor.html'), 'utf8');
      html = html.replace('__NAME_JSON__', JSON.stringify(name));
      return send(200, html, 'text/html');
    }
    if (req.method === 'GET' && (seg[0] === 'document' || seg[0] === 'fixture')) {
      const dir = seg[0] === 'document' ? DOCS : FIXTURE;
      const name = safeName(seg[1]); if (!name) return send(400, { error: 1 });
      const claims = jwtVerify(u.searchParams.get('access_token'), cfg.jwtSecret);
      if (!claims || claims.filename !== name) return send(403, { error: 1 });
      const file = path.join(dir, name);
      if (!fs.existsSync(file)) return send(404, { error: 1 });
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(file).size });
      return fs.createReadStream(file).pipe(res);
    }
    if (req.method === 'POST' && seg[0] === 'callback' && seg[1]) {
      const name = safeName(seg[1]); if (!name) return send(400, { error: 1 });
      const claims = jwtVerify(u.searchParams.get('access_token'), cfg.jwtSecret);
      if (!claims || claims.filename !== name) return send(403, { error: 1 });
      const raw = (await readBody(req)).toString('utf8');
      let body; try { body = JSON.parse(raw); } catch { return send(400, { error: 1 }); }
      // DS 会用 body.token（或 Authorization 头）再签一层完整回调体
      let data = body;
      const auth = String(req.headers.authorization || '');
      const inner = jwtVerify(body.token, cfg.jwtSecret) || jwtVerify(auth.replace(/^Bearer /i, ''), cfg.jwtSecret);
      if (inner) data = inner;
      recordEvent(name, data);
      console.log(`[callback] ${name} status=${data.status} key=${data.key}`);
      if (data.status === 2 || data.status === 6) {
        try {
          await saveFromCallback(name, data.url);
        } catch (e) {
          console.log('[callback] 保存失败:', e.message);
          return send(200, { error: 1 });
        }
      }
      return send(200, { error: 0 });
    }
    return send(404, { error: 1 });
  } catch (e) {
    console.log('[error]', e.message);
    return send(500, { error: 1, message: e.message });
  }
});

server.listen(cfg.port, '127.0.0.1', () => {
  console.log(`MVP 服务已启动: ${BASE}`);
  console.log(`编辑器入口: ${BASE}/editor?name=<docs目录中的docx文件名>`);
});
