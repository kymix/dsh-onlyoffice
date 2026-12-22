// font-dl.js — 下载"办公常用字体"包到 fonts-incoming\（默认源：晋城市财政局公共服务下载中心，官方公开的公文标准字体）
// 用法: node font-dl.js [自定义zip地址]
// 下载后直接运行 install-custom-fonts.ps1，会自动解压 zip 并安装 + 重建索引 + 中文别名。
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_URL = 'http://czj.jcgov.gov.cn/ggfw/xzzx/202506/P020250624600205358001.zip';
const url = process.argv[2] || DEFAULT_URL;
const OUT = path.join(__dirname, 'fonts-incoming');

function get(u, depth = 0) {
  return new Promise((resolve, reject) => {
    const mod = u.startsWith('https') ? https : http;
    const req = mod.get(u, { family: 4, timeout: 60000, headers: { 'User-Agent': 'Mozilla/5.0 (font-dl)' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && depth < 6)
        return resolve(get(new URL(res.headers.location, u).href, depth + 1));
      resolve(res);
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  let res;
  try {
    res = await get(url);
  } catch (e) {
    console.error('下载失败:', e.message);
    console.log('备用方案：浏览器打开地址手动下载 zip，放进 fonts-incoming\\ 即可（安装脚本会自动解压）。');
    process.exit(1);
  }
  if (res.statusCode !== 200) {
    console.error('HTTP', res.statusCode, '— 政府站点链接可能更新，请到源页面重新获取地址：http://czj.jcgov.gov.cn/ggfw/xzzx/');
    res.resume();
    process.exit(1);
  }
  const dest = path.join(OUT, 'office-fonts.zip');
  const ws = fs.createWriteStream(dest);
  res.pipe(ws);
  await new Promise((r, j) => { ws.on('finish', r); ws.on('error', j); });
  const size = fs.statSync(dest).size;
  if (size < 1024 * 1024) {
    console.error('文件过小(' + size + 'B)，疑似错误页，不视为字体包');
    fs.rmSync(dest, { force: true });
    process.exit(1);
  }
  console.log(`字体包已下载: fonts-incoming\\office-fonts.zip (${(size / 1048576).toFixed(1)} MB)`);
  console.log('下一步：管理员运行 install-custom-fonts.ps1（自动解压+安装+重建字体索引+中文别名注入）');
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
