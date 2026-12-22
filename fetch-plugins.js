// fetch-plugins.js — 拉取官方 ONLYOFFICE 编辑器插件到 sdkjs-plugins\ 暂存目录
// （插件不随仓库分发：请从官方源现场获取，随后运行 install-ds-plugins.ps1 服务端预装）
// 用法: node fetch-plugins.js [插件短名...]   默认: drawio zotero highlightcode
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const OUT = path.join(__dirname, 'sdkjs-plugins');
const KNOWN = {
  drawio: 'plugin-drawio',
  zotero: 'plugin-zotero',
  highlightcode: 'plugin-highlightcode',
};
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(KNOWN);

function get(url, file, depth = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { family: 4, timeout: 60000, headers: { 'User-Agent': 'dsh-onlyoffice' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && depth < 5)
        return resolve(get(new URL(res.headers.location, url).href, file, depth + 1));
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const ws = fs.createWriteStream(file);
      res.pipe(ws);
      ws.on('finish', () => ws.close(() => resolve(fs.statSync(file).size)));
      ws.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ooplug-'));
  for (const key of wanted) {
    const repo = KNOWN[key] || key;
    const zip = path.join(tmp, repo + '.zip');
    try {
      const size = await get(`https://codeload.github.com/ONLYOFFICE/${repo}/zip/refs/heads/master`, zip);
      const work = path.join(tmp, repo);
      fs.mkdirSync(work, { recursive: true });
      execFileSync('tar', ['-xf', zip, '-C', work]);
      const inner = fs.readdirSync(work)[0];
      const dest = path.join(OUT, repo);
      fs.rmSync(dest, { recursive: true, force: true });
      fs.cpSync(path.join(work, inner), dest, { recursive: true });
      const hasCfg = fs.existsSync(path.join(dest, 'config.json'));
      console.log(`${repo}: ${(size / 1048576).toFixed(2)}MB -> sdkjs-plugins\\${repo} ${hasCfg ? '✓ config.json' : '⚠ 无 config.json'}`);
    } catch (e) {
      console.error(`${repo}: 失败 ${e.message}（GitHub 网络受限时请手动从 https://github.com/ONLYOFFICE/${repo} 下载 zip 解入 sdkjs-plugins\\）`);
    }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('下一步：管理员运行 install-ds-plugins.ps1 完成服务端预装。');
})();
