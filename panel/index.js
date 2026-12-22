// Host half of the ONLYOFFICE panel bundle: embeds the storage/callback service in the DSH host
// process (survives app restarts by design), persists issued document keys, and registers the
// `onlyoffice_doc` agent tool (forcesave/status). Row config: port, dsOrigin, allowedRoots, jwtSecret?, dataDir?
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { createCore } = require('./server-core.cjs');

// dsh-tools resolves from the DSH installation; if it ever fails, the HTTP service still runs.
let toolsLib = null;
try { toolsLib = await import('@deepseek-ai/dsh-tools'); } catch { /* tool registration will be skipped */ }

export const name = 'onlyoffice-panel';
export const inject = ['tools'];

function resolveOptions(config = {}) {
  const port = Number(config.port) || 9000;
  const dsOrigin = String(config.dsOrigin || 'http://localhost');
  const allowedRoots = (Array.isArray(config.allowedRoots) ? config.allowedRoots : []).map(r => path.resolve(String(r)));
  if (!allowedRoots.length) {
    // safety net: a locally linked bundle sits inside the workspace it serves
    allowedRoots.push(path.resolve(dirname, '..'));
  }
  const dataDir = config.dataDir ? path.resolve(String(config.dataDir)) : path.join(os.homedir(), '.dsh', 'onlyoffice-panel');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'docs'), { recursive: true });

  // jwtSecret precedence: row config > persisted state > legacy standalone mvp/config.json > fresh random
  const stateFile = path.join(dataDir, 'panel-config.json');
  let jwtSecret = config.jwtSecret ? String(config.jwtSecret) : null;
  if (!jwtSecret && fs.existsSync(stateFile)) {
    try { jwtSecret = JSON.parse(fs.readFileSync(stateFile, 'utf8')).jwtSecret || null; } catch { /* fallthrough */ }
  }
  if (!jwtSecret) {
    // 兼容两种布局：随 onlyoffice-deploy 同仓使用，或本仓库(独立)布局
    for (const cand of [
      path.join(dirname, '..', 'onlyoffice-deploy', 'mvp', 'config.json'),
      path.join(dirname, '..', 'mvp', 'config.json'),
    ]) {
      try { if (fs.existsSync(cand)) { jwtSecret = JSON.parse(fs.readFileSync(cand, 'utf8')).jwtSecret || null; } } catch { /* next */ }
      if (jwtSecret) break;
    }
  }
  const generated = !jwtSecret;
  if (!jwtSecret) jwtSecret = crypto.randomBytes(24).toString('hex');

  fs.writeFileSync(stateFile, JSON.stringify({
    port, dsOrigin, allowedRoots, jwtSecret,
    note: 'jwtSecret must equal DS local.json services.CoAuthoring.secret.browser.string; on a fresh machine run onlyoffice-deploy/apply-ds-config.js after installing Document Server.',
  }, null, 2));

  // one-time seed of docs from the legacy standalone docs dir (same volume, cheap copy)
  const legacyDocs = path.join(dirname, '..', 'onlyoffice-deploy', 'mvp', 'docs');
  if (fs.existsSync(legacyDocs)) {
    for (const f of fs.readdirSync(legacyDocs)) {
      if (!/\.docx$/i.test(f)) continue;
      const dst = path.join(dataDir, 'docs', f);
      if (!fs.existsSync(dst)) { try { fs.copyFileSync(path.join(legacyDocs, f), dst); } catch { /* ignore */ } }
    }
  }
  return { port, dsOrigin, allowedRoots, dataDir, jwtSecret, generated };
}

export function apply(ctx, config = {}) {
  const opts = resolveOptions(config);
  if (opts.generated) {
    console.log('[onlyoffice-panel] generated a NEW jwtSecret (no DS sync yet) - run onlyoffice-deploy/apply-ds-config.js + restart DS if the editor reports token errors');
  }
  const core = createCore({ ...opts, log: (...a) => console.log('[onlyoffice-panel]', ...a) });

  ctx.effect(async () => {
    let running = false;
    try {
      const addr = await core.listen();
      running = true;
      console.log(`[onlyoffice-panel] service listening on http://${addr.host}:${addr.port}`);
    } catch (e) {
      if (e && e.code === 'EADDRINUSE') {
        try {
          const probe = await fetch(`http://127.0.0.1:${opts.port}/api/beat?e=probe&addr=host-plugin`);
          const j = await probe.json();
          if (j && j.ok) {
            console.log(`[onlyoffice-panel] port ${opts.port} already served by a compatible MVP instance; internal listener skipped`);
            return;
          }
        } catch { /* not ours */ }
        console.log(`[onlyoffice-panel] port ${opts.port} is occupied by an unknown process; panel will show a connection hint until freed`);
      } else {
        console.log('[onlyoffice-panel] listen failed: ' + (e && e.message));
      }
    }
    return () => { if (running) core.stop().catch(() => {}); };
  });

  if (!toolsLib) {
    console.log('[onlyoffice-panel] @deepseek-ai/dsh-tools not resolvable; agent tool skipped (service still active)');
    return;
  }
  const { defineTool, ToolArgsError } = toolsLib;
  ctx.tools.register(defineTool({
    name: 'onlyoffice_doc',
    description: 'Coordinate with the ONLYOFFICE right-sidebar editor for one .docx file. action=forcesave flushes the live editor session to disk (no-op result if nothing pending); action=status returns size, persisted document key, and the last editor save event. Call forcesave before editing or re-reading a docx the user may have open in the panel.',
    parameters: {
      path: { type: 'string', description: 'Target .docx, workspace-relative or absolute. Must be within the plugin allowedRoots.' },
      action: { type: 'string', description: 'forcesave | status. Defaults to status.' },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean', required: true, description: 'Command accepted without transport errors.' },
          result: { type: 'object', description: 'For forcesave: DS command service reply (error 0 saved, 4 nothing to save, 1 no session for this key).' },
          state: { type: 'object', description: 'For status: size, mtimeMs, issuedKey, lastEvent.' },
        },
        additionalProperties: true,
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args) {
      if (!args.path) throw new ToolArgsError(['path is required']);
      const abs = core.resolveAllowed(String(args.path));
      if (!abs) throw new ToolArgsError(['path must be an existing .docx under the plugin allowedRoots (not a ~$ lock file)']);
      const action = args.action || 'status';
      if (action === 'status') return { ok: true, state: core.stateOf(abs) };
      if (action === 'forcesave') {
        const r = await core.forcesave(abs);
        const err = r && r.result && typeof r.result.error === 'number' ? r.result.error : null;
        return { ok: err === 0 || err === 4, ...r };
      }
      throw new ToolArgsError(['unknown action; use forcesave or status']);
    },
  }));
}
