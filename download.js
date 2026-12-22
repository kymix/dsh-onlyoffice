// 下载 ONLYOFFICE Document Server Windows 安装包（Node TLS，支持断点重试）
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, 'installer');
fs.mkdirSync(OUT, { recursive: true });

const FILES = [
  { url: 'https://download.onlyoffice.com/install/documentserver/windows/onlyoffice-documentserver-prerequisites.exe', name: 'onlyoffice-documentserver-prerequisites.exe' },
  { url: 'https://download.onlyoffice.com/install/documentserver/windows/onlyoffice-documentserver.exe', name: 'onlyoffice-documentserver.exe' },
];

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  fs.appendFileSync(path.join(OUT, 'download.log'), line + '\n');
}

function get(url, redirects, headers) {
  if (redirects > 5) return Promise.reject(new Error('too many redirects'));
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 30000, family: 4, headers }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(get(new URL(res.headers.location, url).href, redirects + 1));
      }
      resolve(res);
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
  });
}

async function download(file) {
  const dest = path.join(OUT, file.name);
  let have = fs.existsSync(dest) ? fs.statSync(dest).size : 0;
  for (let attempt = 1; attempt <= 8; attempt++) {
    let res;
    try {
      res = await get(file.url, 0, have > 0 ? { Range: `bytes=${have}-` } : undefined);
    } catch (e) {
      log(`${file.name} attempt ${attempt}: request failed: ${e.message}`);
      await new Promise(r => setTimeout(r, 5000));
      continue;
    }
    if (res.statusCode === 416) { res.resume(); log(`${file.name}: already complete (416)`); return true; }
    if (res.statusCode !== 200 && res.statusCode !== 206) {
      res.resume();
      log(`${file.name} attempt ${attempt}: HTTP ${res.statusCode}`);
      await new Promise(r => setTimeout(r, 5000));
      continue;
    }
    const total = Number(res.headers['content-range']?.split('/')[1] || res.headers['content-length']) + (res.statusCode === 206 ? have : 0);
    if (res.statusCode === 200 && have > 0) { have = 0; fs.rmSync(dest, { force: true }); }
    const stream = fs.createWriteStream(dest, { flags: res.statusCode === 206 ? 'a' : 'w' });
    await new Promise((resolve2, reject2) => {
      let last = 0;
      res.on('data', chunk => {
        have += chunk.length;
        if (have - last > 20 * 1048576) {
          last = have;
          log(`${file.name}: ${(have / 1048576).toFixed(0)} / ${(total / 1048576).toFixed(0)} MB`);
        }
      });
      res.pipe(stream);
      stream.on('finish', resolve2);
      stream.on('error', reject2);
      res.on('error', e => { log(`${file.name} stream error: ${e.message}`); resolve2(); });
      res.on('aborted', () => { log(`${file.name} aborted`); resolve2(); });
    });
    stream.close();
    if (total && have >= total) { log(`${file.name}: DONE ${(have / 1048576).toFixed(1)} MB`); return true; }
    log(`${file.name} attempt ${attempt}: incomplete ${have}/${total}`);
    await new Promise(r => setTimeout(r, 5000));
  }
  return false;
}

(async () => {
  for (const f of FILES) {
    const ok = await download(f);
    if (!ok) { log(`FAILED ${f.name} — giving up`); process.exit(1); }
  }
  log('ALL DONE');
})();
