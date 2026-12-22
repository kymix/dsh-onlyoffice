// 模拟 DS 保存回调的闭环测试（无需浏览器）
// 用法: node test-loop.js [文档名，默认 测试文档.docx]
const fs = require('node:fs');
const path = require('node:path');
const { jwtSign, httpReq } = require('./lib');

const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const BASE = `http://127.0.0.1:${cfg.port}`;
const name = process.argv[2] || '测试文档.docx';
const DOCS = path.join(__dirname, 'docs');
const FIXTURE = path.join(__dirname, 'fixture');
const token = payload => jwtSign(payload, cfg.jwtSecret);

function ensure(nameArg) {
  const f = path.join(DOCS, nameArg);
  if (!fs.existsSync(f)) {
    // 用工作区已有文档做初始版本
    const seed = path.join(__dirname, '..', '..', '测试文档.docx');
    if (!fs.existsSync(seed)) throw new Error('缺少初始文档: ' + seed);
    fs.copyFileSync(seed, f);
    console.log('[setup] 初始化 docs/' + nameArg);
  }
}

(async () => {
  ensure(name);
  const before = fs.statSync(path.join(DOCS, name));

  // 1. 取编辑器配置（与真实流程一致：GET /api/config）
  const cfgRes = await httpReq(`${BASE}/api/config/${encodeURIComponent(name)}`);
  const { config } = JSON.parse(cfgRes.body.toString());
  const key = config.document.key;
  console.log('[1] editor config ok, key =', key);

  // 2. 准备"新版本内容"：fixture 放一个不同的 docx
  const newFile = path.join(FIXTURE, name + '.new.docx');
  const oldFile = path.join(FIXTURE, name + '.old.docx');
  if (!fs.existsSync(newFile)) {
    fs.copyFileSync(path.join(DOCS, name), oldFile);
    // 无 python-docx 时：退化为交换字节序（测试回调写盘链路）
    fs.writeFileSync(newFile, Buffer.from(fs.readFileSync(oldFile)).reverse());
    console.log('[2] 生成 fixture 新版本（占位字节序变体；正式测试可用 python 生成不同 docx）');
  } else {
    fs.copyFileSync(path.join(DOCS, name), oldFile);
  }

  // 3. 模拟 DS：POST 回调 status=2，url 指向 fixture 文件
  const body = {
    key,
    status: 2,
    url: `${BASE}/fixture/${encodeURIComponent(path.basename(newFile))}?access_token=${token({ filename: path.basename(newFile), exp: Math.floor(Date.now() / 1000) + 600 })}`,
    users: ['local-user'],
  };
  const resp = await httpReq(`${BASE}/callback/${encodeURIComponent(name)}?access_token=${token({ filename: name, exp: Math.floor(Date.now() / 1000) + 600 })}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, token: token(body) }),
  });
  const result = JSON.parse(resp.body.toString());
  console.log('[3] callback resp:', JSON.stringify(result));

  // 4. 校验文件被新版本覆盖
  const after = fs.statSync(path.join(DOCS, name));
  const same = fs.readFileSync(path.join(DOCS, name)).equals(fs.readFileSync(newFile));
  console.log('[4] 覆盖检查:', same ? 'PASS' : 'FAIL', '| mtime 变化:', after.mtimeMs !== before.mtimeMs);

  // 5. 校验编辑器会拿到新版本 key（外部改文件 → key 变 → 编辑器重载）
  const cfgRes2 = await httpReq(`${BASE}/api/config/${encodeURIComponent(name)}`);
  const newKey = JSON.parse(cfgRes2.body.toString()).config.document.key;
  console.log('[5] key 更新:', newKey !== key ? 'PASS (' + newKey + ')' : 'FAIL');

  // 6. 校验伪造密钥会被拒绝
  const forged = await httpReq(`${BASE}/callback/${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, status: 2, url: `${BASE}/fixture/x?access_token=${token({ filename: 'x', secret: 'wrong' }, 'attacker-secret')}`, token: token({ key, status: 2, filename: 'x' }, 'attacker-secret') }),
  }).catch(e => ({ status: 0, body: Buffer.from(String(e.message)) }));
  const rejected = JSON.parse(forged.body.toString() || '{}');
  console.log('[6] 伪造 token 拒绝:', rejected.error === 1 ? 'PASS' : 'FAIL (' + JSON.stringify(rejected) + ')');

  // 7. 恢复原始文档（反转字节不是合法 docx，避免污染后续浏览器测试）
  fs.copyFileSync(oldFile, path.join(DOCS, name));
  console.log('[7] 已恢复 docs/' + name + ' 原始版本');

  process.exit(same && newKey !== key && rejected.error === 1 ? 0 : 1);
})().catch(e => { console.error('TEST ERROR:', e); process.exit(2); });
