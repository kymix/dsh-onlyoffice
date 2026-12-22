// 智能体/命令行工具：查询编辑状态、强制保存（编辑器的改动落回工作区）
// 用法: node docctl.js status <文档名>
//       node docctl.js forcesave <文档名>
const fs = require('node:fs');
const path = require('node:path');
const { jwtSign, httpReq } = require('./lib');

const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const BASE = `http://127.0.0.1:${cfg.port}`;
const DS = cfg.dsOrigin; // http://localhost
const [cmd, name] = process.argv.slice(2);

async function state() {
  const r = await httpReq(`${BASE}/api/state/${encodeURIComponent(name)}`);
  return JSON.parse(r.body.toString());
}

(async () => {
  if (!name) { console.log('用法: node docctl.js <status|forcesave> <文档名>'); process.exit(1); }
  const st = await state();
  console.log('当前:', JSON.stringify({ key: st.key, size: st.size, mtimeMs: st.mtimeMs }));

  if (cmd === 'status') { console.log('最近回调:', JSON.stringify(st.lastEvent)); return; }

  if (cmd === 'forcesave') {
    // DS 8.2+ 命令服务地址为 /command，token 放 body（同时带 Authorization 头双保险）
    const payload = { c: 'forcesave', key: st.key };
    const body = JSON.stringify({ ...payload, token: jwtSign(payload, cfg.jwtSecret) });
    const r = await httpReq(`${DS}/command?shardkey=${encodeURIComponent(st.key)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + jwtSign(payload, cfg.jwtSecret) },
      body,
    });
    console.log('CommandService 应答:', r.body.toString());
    // 轮询等待回调落盘（编辑器无人打开时 DS 返回错误码 -10，属正常）
    const t0 = Date.now();
    while (Date.now() - t0 < 20000) {
      await new Promise(r2 => setTimeout(r2, 1000));
      const st2 = await state();
      if (st2.mtimeMs !== st.mtimeMs) { console.log('文件已更新:', JSON.stringify({ key: st2.key, size: st2.size })); return; }
    }
    console.log('20 秒内文件未变化（无打开的编辑器，或无未保存改动）');
  }
})().catch(e => { console.error('ERR:', e.message); process.exit(1); });
