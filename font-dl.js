// font-dl.js — download an OFL-licensed open CJK font into fonts-incoming (IPv4, redirects).
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const OUT = path.join(__dirname, 'fonts-incoming');
fs.mkdirSync(OUT, { recursive: true });
const targets = [
  { url: 'https://github.com/lxgw/LxgwWenKai/releases/download/v1.520/LXGWWenKai-Regular.ttf', name: 'LXGWWenKai-Regular.ttf' },
];
function get(url, depth = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { family: 4, timeout: 30000, headers: { 'User-Agent': 'font' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && depth < 6)
        return resolve(get(new URL(res.headers.location, url).href, depth + 1));
      resolve(res);
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
}
(async () => {
  for (const t of targets) {
    try {
      const res = await get(t.url);
      if (res.statusCode !== 200) { console.log(t.name, 'HTTP', res.statusCode); res.resume(); continue; }
      const ws = fs.createWriteStream(path.join(OUT, t.name));
      await new Promise((r, j) => { res.pipe(ws); ws.on('finish', r); ws.on('error', j); });
      console.log(t.name, 'ok', (fs.statSync(path.join(OUT, t.name)).size / 1048576).toFixed(1) + 'MB');
    } catch (e) { console.log(t.name, 'ERR', e.message); }
  }
})();
