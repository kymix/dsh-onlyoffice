// Client half: a right-sidebar tab type that claims *.docx and hosts the ONLYOFFICE editor.
// The registry ranks this `extension` band above the built-in PDF preview (`fallback`) for *.docx.
window.__ModuleLoader__.load({
  id: '@local/onlyoffice-panel',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const PKG = '@local/onlyoffice-panel';
    const MVP = 'http://127.0.0.1:9000'; // onlyoffice-deploy/mvp/server.js

    // 诊断信标：把模块生命周期上报到 MVP 服务日志（无需用户开控制台）
    function beat(ev, extra) {
      try {
        const q = new URLSearchParams(Object.assign({ e: ev }, extra || {}));
        fetch(MVP + '/api/beat?' + q.toString(), { mode: 'no-cors' }).catch(() => {});
      } catch { /* noop */ }
    }
    beat('module-load');

    // 地址形如 dsh-resource://file/session/<sessionId>/<相对路径> 或 dsh-resource://file/<绝对路径>
    // 返回给 MVP 的最优参数：优先绝对路径；否则去掉 session 前缀的相对路径
    function openParamFromAddress(addr) {
      const m = /^dsh-resource:\/\/file\/(.*)$/i.exec(String(addr || ''));
      if (!m) return '';
      let p = m[1];
      try { p = decodeURIComponent(p); } catch { /* raw */ }
      const abs = p.replace(/^\/+([A-Za-z]:[\\/])/, '$1');
      if (/^[A-Za-z]:[\\/]/.test(abs) || abs.startsWith('\\\\')) return abs; // 已是绝对路径
      p = p.replace(/^session\/[^/]+\//i, '');                                // 去掉 session 前缀
      return p;
    }

    let apiJsPromise = null;
    let phSeq = 0; // 占位元素序号，保证每次挂载的 id 唯一
    function loadDocsApi(src) {
      if (window.DocsAPI) return Promise.resolve();
      if (apiJsPromise) return apiJsPromise;
      apiJsPromise = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = () => resolve();
        s.onerror = () => { apiJsPromise = null; reject(new Error('DS api.js failed: ' + src)); };
        document.head.appendChild(s);
      });
      return apiJsPromise;
    }

    const divider = '1px solid color-mix(in srgb, currentColor 14%, transparent)';

    function EditorBody({ useTabInfo }) {
      const info = useTabInfo ? useTabInfo() : undefined;
      const tab = info && info.tab;
      const address = tab && tab.contentId;
      const signal = tab && tab.signal;
      // 重要：DocsAPI 会"吞掉"占位元素（用自家 iframe 替换它）。React 若仍拥有该节点，
      // 卸载/分支切换时会因节点被挪走而抛 NotFoundError 崩掉整棵树（整页白屏）。
      // 因此 React 只渲染一个永无 VDOM 子节点的壳 div，占位元素全部手动创建/清理。
      const mountRef = React.useRef(null);
      const [state, setState] = React.useState({ phase: 'loading', message: '' });
      const [nonce, setNonce] = React.useState(0);

      React.useEffect(() => {
        if (!address) return undefined;
        let cancelled = false;
        let editor = null;
        const mount = mountRef.current;
        (async () => {
          setState({ phase: 'loading', message: '' });
          try {
            const p = openParamFromAddress(address);
            beat('body-mount', { addr: String(address).slice(0, 200) });
            if (!p) throw new Error('cannot parse file address');
            const r = await fetch(MVP + '/api/open?p=' + encodeURIComponent(p), { signal });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(j && j.message ? j.message : 'MVP service HTTP ' + r.status);
            await loadDocsApi(j.dsApiJs);
            if (cancelled || !mount) return;
            mount.innerHTML = ''; // 清掉上一次手动挂的占位/iframe
            const ph = document.createElement('div');
            ph.id = 'onlyoffice-ph-' + (++phSeq) + '-' + Math.random().toString(36).slice(2, 6);
            ph.style.cssText = 'width:100%;height:100%;';
            mount.appendChild(ph);
            editor = new window.DocsAPI.DocEditor(ph.id, j.config);
            setState({ phase: 'ready', message: 'editing · ' + (j.config.document.key || '') });
          } catch (e) {
            if (cancelled || (e && e.name === 'AbortError')) return;
            setState({ phase: 'error', message: String((e && e.message) || e) });
          }
        })();
        return () => {
          cancelled = true;
          try { if (editor && editor.destroyFrame) editor.destroyFrame(); } catch { /* noop */ }
          try { if (editor && editor.destroyEditor) editor.destroyEditor(); } catch { /* noop */ }
          if (mount) mount.innerHTML = '';
        };
      }, [address, nonce, signal]);

      return h('div', { style: { height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column' } },
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', padding: '5px 12px', borderBottom: divider, fontSize: 12, opacity: 0.85 } },
          h('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
            state.phase === 'loading' ? '正在加载 ONLYOFFICE 编辑器…'
              : state.phase === 'error' ? '无法打开编辑器'
                : state.message),
          h('button', { type: 'button', onClick: () => setNonce((n) => n + 1), style: { fontSize: 12, padding: '2px 10px', cursor: 'pointer' } }, '重新加载')),
        state.phase === 'error'
          ? h('div', { style: { padding: 16, fontSize: 13, lineHeight: 1.8 } },
              '请检查：① ONLYOFFICE Document Server 是否在运行（默认 http://localhost）；② MVP 服务：node mvp/server.js（http://127.0.0.1:9000）；③ 该文件是工作区内的 .docx。',
              h('div', { style: { marginTop: 8, opacity: 0.6, wordBreak: 'break-all', fontSize: 12 } }, state.message))
          : null,
        h('div', { ref: mountRef, style: { flex: 1, minHeight: 0, display: state.phase === 'error' ? 'none' : 'block' } }));
    }

    return {
      inject: ['slots', 'sidebarRightTabs'],
      apply(ctx) {
        // 服务必须在 inject 声明后才可从 ctx 取（未声明取属性会抛错）
        beat('apply-enter', { hasTabs: 'yes' });
        ctx.effect(() => {
          console.log('[onlyoffice-panel] 注册 *.docx 标签类型');
          const disposeTabs = ctx.sidebarRightTabs.register({
            id: PKG,
            kind: 'onlyoffice-docx',
            patterns: ['*.docx'],
            priority: 'extension',
            canOpen: (address) => {
              const a = String(address || '').split('?')[0];
              const base = (a.split(/[\\/]/).pop() || '').toLowerCase();
              const ok = /\.docx$/.test(base) && !base.startsWith('~$');
              beat('can-open', { addr: a.slice(0, 300), ok: String(ok) });
              return ok;
            },
            title: (address) => {
              const p = openParamFromAddress(address);
              const base = p.split(/[\\/]/).pop();
              return base || String(address || '');
            },
            keepMounted: true,
          });
          ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: PKG,
          }, EditorBody));
          console.log('[onlyoffice-panel] 注册完成（tabs + body seat）');
          beat('registered');
          return () => { if (typeof disposeTabs === 'function') disposeTabs(); };
        });
      },
    };
  },
});
