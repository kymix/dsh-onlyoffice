// add-font-aliases.cjs — inject Chinese family-name aliases into ONLYOFFICE AllFonts.js
// so documents declaring 宋体/仿宋_GB2312/... resolve to installed English-named fonts.
// Idempotent; one-time backup AllFonts.js.dshbak. Usage: node add-font-aliases.cjs [AllFonts.js path]
'use strict';
const fs = require('node:fs');

const TARGET = process.argv[2] || 'C:/Program Files/ONLYOFFICE/DocumentServer/sdkjs/common/AllFonts.js';
const PAIRS = [
  ['宋体', 'SimSun'],
  ['新宋体', 'NSimSun'],
  ['黑体', 'SimHei'],
  ['仿宋', 'FangSong'],
  ['楷体', 'KaiTi'],
  ['微软雅黑', 'Microsoft YaHei'],
  ['等线', 'DengXian'],
  ['仿宋_GB2312', 'FangSong_GB2312'],
  ['楷体_GB2312', 'KaiTi_GB2312'],
  ['华文中宋', 'STZhongsong'],
  ['方正小标宋_GBK', 'FZXiaoBiaoSong-B05'],
  ['方正小标宋简体', 'FZXiaoBiaoSong-B05S'],
  ['方正大标宋简体', 'FZDaBiaoSong-B06S'],
  ['方正黑体_GBK', 'FZHei-B01'],
  ['方正仿宋_GBK', 'FZFangSong-Z02'],
  ['方正楷体_GBK', 'FZKai-Z03'],
  ['方正启体简体', 'FZQiTi-S14S'],
  ['方正隶二简体', 'FZLiShu II-S06S'],
];

const txt = fs.readFileSync(TARGET, 'utf8');
const bak = TARGET + '.dshbak';
if (!fs.existsSync(bak)) fs.writeFileSync(bak, txt);

const lines = txt.split('\n');
const has = new Set();
for (const l of lines) {
  const m = /^\s*\["([^"]+)",/.exec(l);
  if (m) has.add(m[1]);
}

const resolved = [];
for (const [alias, target] of PAIRS) {
  if (has.has(alias)) continue;            // 已存在别名，跳过
  if (!has.has(target)) { console.log('skip (目标字体未注册): ' + alias + ' -> ' + target); continue; }
  resolved.push([alias, target]);
}

const out = [];
const done = new Set();
for (const l of lines) {
  out.push(l);
  for (const [alias, target] of resolved) {
    if (done.has(alias)) continue;
    if (l.trim().startsWith('["' + target + '",')) {
      out.push(l.replace('["' + target + '"', '["' + alias + '"'));
      done.add(alias);
    }
  }
}

if (done.size) {
  fs.writeFileSync(TARGET, out.join('\n'));
  console.log('injected (' + done.size + '): ' + [...done].join(', '));
} else {
  console.log('nothing injected (all aliases present or targets missing)');
}
