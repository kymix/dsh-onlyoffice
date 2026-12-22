// apply-ds-config.js — 让本地 DS 与 MVP 协同：
// 1) local.json 加 request-filtering-agent 放行 127.0.0.1（其余原样保留）
// 2) mvp/config.json 采用 DS 的 JWT 密钥（browser 值），保证两侧一致
const fs = require('node:fs');
const path = require('node:path');

const LOCAL = 'C:\\Program Files\\ONLYOFFICE\\DocumentServer\\config\\local.json';
const MVP = path.join(__dirname, 'mvp', 'config.json');

const local = JSON.parse(fs.readFileSync(LOCAL, 'utf8'));
const ca = local.services.CoAuthoring;

// 1) 放行私有 IP
ca['request-filtering-agent'] = {
  ...(ca['request-filtering-agent'] || {}),
  allowPrivateIPAddress: true,
  allowMetaIPAddress: true,
};

// token 开关确保开启
ca.token = ca.token || {};
ca.token.enable = {
  ...(ca.token.enable || {}),
  browser: true,
  request: { inbox: true, outbox: true },
};

fs.writeFileSync(LOCAL + '.bak', JSON.stringify(local, null, 2));
fs.writeFileSync(LOCAL, JSON.stringify(local, null, 2), 'utf8');
console.log('[1] local.json 已更新（allowPrivateIPAddress=true），备份 local.json.bak');

// 2) MVP 采用 DS 密钥
const secret = ca.secret && ca.secret.browser && ca.secret.browser.string;
if (!secret) throw new Error('local.json 中未找到 secret.browser.string');
let mvp;
if (fs.existsSync(MVP)) mvp = JSON.parse(fs.readFileSync(MVP, 'utf8'));
else mvp = { port: 9000, dsOrigin: 'http://localhost', jwtSecret: '' }; // 首次部署自动生成
if (mvp.jwtSecret !== secret) {
  mvp.jwtSecret = secret;
  fs.writeFileSync(MVP, JSON.stringify(mvp, null, 2));
  console.log('[2] mvp/config.json 已写入 DS 密钥（前6位 ' + secret.slice(0, 6) + '...）');
} else {
  console.log('[2] 密钥已一致，无需修改');
}
console.log('APPLY DONE');
