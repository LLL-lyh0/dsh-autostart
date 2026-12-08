/**
 * dsh-autostart — Client half.
 *
 * Settings → 开机自启动 的管理面板。注册一个 `settings.section` 条目
 * （设置面板左侧导航的一页，插件页面上的组合行也会投影到它），页面里有三块：
 *
 *  1. **DSH 自身**：随 Windows 登录启动的开关，以及注册表里实际写入的值。
 *  2. **随 DSH 启动的程序**：程序列表（开关 / 立即启动 / 删除 / 上移下移）、
 *     新增表单，以及「首个延迟 + 启动间隔」这两根分批启动的旋钮。
 *  3. **本次 DSH 启动**：排程与启动结果，用来确认「到底拉起来了没有」。
 *
 * 三条纪律与随包客户端插件一致：面板坏不掉宿主（任何注册/请求失败都降级成一行错误）、
 * 状态不撒谎（显示 Host 的答复而不是点击的乐观值）、只用主题 token 取色。
 */

window.__ModuleLoader__.load({
  id: 'dsh-autostart',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const NS = 'dsh-autostart';
    /** Settings 左栏这一页的 id / 位置：排在「桌面控制」(62) 之后、「MCP 连接器」(80) 之前。 */
    const SECTION_ID = 'dsh-autostart-settings';
    const SECTION_ORDER = 66;
    const STYLE_ID = `${NS}-styles`;
    const API_BASE = 'api/dsh-autostart/';

    // ── 文案 ───────────────────────────────────────────────────────────────

    const COPY = {
      zh: {
        nav: '开机自启动',
        title: '开机自启动',
        subtitle: '控制 DeepSeek Harness 是否随 Windows 登录启动，以及 DSH 启动后要接着拉起哪些程序。',
        selfSection: 'DeepSeek Harness 自身',
        selfLabel: '随 Windows 登录自动启动 DeepSeek Harness',
        selfHintActive: '注册表已写入。下次登录 Windows 时会自动启动 DSH。',
        selfHintPending: '偏好已开启，但注册表里还没有这一项（可能被安全软件拦截）。',
        selfHintDisabled: '已关闭：不会写入注册表，登录 Windows 时不会自动启动。',
        selfHintStale: '偏好已关闭，但注册表里仍残留旧项；重新打开再关一次即可清掉。',
        selfHintUnsupported: '当前平台不是 Windows，登录自启动不可用。',
        selfUnavailable: '注册表不可用',
        registryFailed: '注册表操作失败：',
        programsSection: '随 DSH 启动的程序',
        masterLabel: 'DSH 启动后自动拉起下面启用的程序',
        masterHintOn: '按下面的节奏分批启动：先等首个延迟，再每隔一段时间拉起一个。',
        masterHintOff: '已关闭：只保留登记，DSH 启动时不会自动拉起。',
        delayLabel: '首个延迟（毫秒）',
        delayHint: 'DSH 启动后等这么久再拉第一个，避开启动最忙的时刻。',
        intervalLabel: '启动间隔（毫秒）',
        intervalHint: '之后每隔这么久拉起下一个，避免所有程序同时抢 CPU 和磁盘。',
        cadenceSaved: '节奏已保存',
        listEmpty: '还没有添加任何程序。',
        listEmptyHint: '在下面填入程序的完整路径即可添加，例如某个 .exe、.cmd 或 .lnk。',
        addTitle: '添加程序',
        namePlaceholder: '名称（可留空，默认取文件名）',
        pathLabel: '程序路径',
        pathPlaceholder: '程序路径，例如 C:\\Program Files\\App\\app.exe',
        argsPlaceholder: '启动参数（可留空）',
        add: '添加',
        adding: '添加中…',
        addPathRequired: '请先填入程序路径',
        runNow: '立即启动',
        runAll: '全部立即启动',
        remove: '删除',
        moveUp: '上移',
        moveDown: '下移',
        missingPath: '路径不存在（启动时会失败）',
        lastOkAt: '上次启动 {time} 成功',
        lastFailedAt: '上次启动 {time} 失败',
        pendingSchedule: '本次启动还剩 {count} 个程序待拉起',
        pendingNone: '本次启动没有计划任何程序',
        runtimeTitle: '本次 DSH 启动',
        runtimeLaunched: '启动记录',
        runtimeEmpty: '本次启动后还没有拉起任何程序。',
        refresh: '刷新',
        loading: '加载中…',
        loadFailed: '读取失败：',
        retry: '重试',
        saved: '已保存',
        platformNote: '程序启动只在 Windows 上可用。',
      },
      en: {
        nav: 'Boot auto-start',
        title: 'Boot auto-start',
        subtitle: 'Control whether DeepSeek Harness starts with Windows, and which programs it launches after starting.',
        selfSection: 'DeepSeek Harness itself',
        selfLabel: 'Start DeepSeek Harness automatically when signing in to Windows',
        selfHintActive: 'The registry entry exists. DSH will start at the next Windows sign-in.',
        selfHintPending: 'Preference is on, but the registry entry is missing (security software may have blocked it).',
        selfHintDisabled: 'Off: nothing is written, so DSH will not start at sign-in.',
        selfHintStale: 'Preference is off, but a stale registry entry remains; toggle it back on and off to clear it.',
        selfHintUnsupported: 'This platform is not Windows, so logon auto-start is unavailable.',
        selfUnavailable: 'registry unavailable',
        registryFailed: 'Registry operation failed: ',
        programsSection: 'Programs launched with DSH',
        masterLabel: 'Launch the enabled programs below after DSH starts',
        masterHintOn: 'Staggered: wait for the initial delay, then start one every interval.',
        masterHintOff: 'Off: entries are kept, but nothing launches when DSH starts.',
        delayLabel: 'Initial delay (ms)',
        delayHint: 'How long to wait after DSH starts before the first program.',
        intervalLabel: 'Interval (ms)',
        intervalHint: 'Spacing between programs, so they do not all compete for CPU and disk at once.',
        cadenceSaved: 'Cadence saved',
        listEmpty: 'No programs added yet.',
        listEmptyHint: 'Enter a full path below to add one — an .exe, .cmd or .lnk.',
        addTitle: 'Add a program',
        namePlaceholder: 'Name (optional, defaults to the file name)',
        pathLabel: 'Program path',
        pathPlaceholder: 'Program path, e.g. C:\\Program Files\\App\\app.exe',
        argsPlaceholder: 'Arguments (optional)',
        add: 'Add',
        adding: 'Adding…',
        addPathRequired: 'Enter a program path first',
        runNow: 'Launch now',
        runAll: 'Launch all now',
        remove: 'Remove',
        moveUp: 'Move up',
        moveDown: 'Move down',
        missingPath: 'Path does not exist (launching will fail)',
        lastOkAt: 'Last launch {time} succeeded',
        lastFailedAt: 'Last launch {time} failed',
        pendingSchedule: 'This boot: {count} program(s) still to launch',
        pendingNone: 'Nothing scheduled for this boot',
        runtimeTitle: 'This DSH boot',
        runtimeLaunched: 'Launch log',
        runtimeEmpty: 'Nothing launched since DSH started.',
        refresh: 'Refresh',
        loading: 'Loading…',
        loadFailed: 'Could not load: ',
        retry: 'Retry',
        saved: 'Saved',
        platformNote: 'Launching programs is only supported on Windows.',
      },
    };

    function pickCopy() {
      try {
        const lang = String(document.documentElement?.lang ?? '');
        return /^zh/i.test(lang) ? COPY.zh : COPY.en;
      } catch {
        return COPY.zh;
      }
    }

    function copy() {
      return pickCopy();
    }

    function fill(template, values) {
      return String(template).replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
      );
    }

    // ── 传输 ───────────────────────────────────────────────────────────────

    /** 文档相对路径：GUI 以 `<base href="./">` 提供。 */
    function apiUrl(path) {
      const relative = String(path).replace(/^\/+/, '');
      try {
        if (typeof document === 'undefined') return `/${relative}`;
        return new URL(relative, document.baseURI).pathname;
      } catch {
        return `/${relative}`;
      }
    }

    function getState() {
      return fetch(apiUrl(`${API_BASE}state`), {
        headers: { accept: 'application/json' },
        cache: 'no-store',
      }).then((response) => response.json());
    }

    function post(path, body) {
      return fetch(apiUrl(`${API_BASE}${path}`), {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      }).then((response) => response.json());
    }

    // ── 样式 ───────────────────────────────────────────────────────────────

    const CSS = [
      `.das-page{display:flex;flex-direction:column;min-width:0;`,
      `color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5;padding-bottom:8px}`,
      `.das-head{display:flex;flex-direction:column;gap:4px;padding:2px 0 6px}`,
      `.das-title{margin:0;font-size:16px;font-weight:500;line-height:24px}`,
      `.das-sub{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}`,
      `.das-section{margin-top:24px}`,
      `.das-sectionTitle{margin:0 0 8px;font-size:14px;font-weight:500;line-height:20px}`,
      `.das-panel{display:flex;flex-direction:column;padding:0 16px;border-radius:var(--dsw-radius-md);`,
      `background:var(--dsw-alias-bg-module-platform)}`,
      `.das-row{display:flex;align-items:center;gap:12px;padding:12px 0}`,
      `.das-row + .das-row{border-top:.5px solid var(--dsw-alias-border-l2)}`,
      `.das-rowMain{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}`,
      `.das-label{font-size:13px;font-weight:500;line-height:1.5}`,
      `.das-hint{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}`,
      `.das-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px}`,
      `.das-warn{font-size:12px;line-height:1.5;color:var(--dsw-alias-state-warn-primary)}`,
      `.das-error{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}`,
      `.das-notice{margin:8px 0 0;padding:8px 12px;border-radius:var(--dsw-radius-sm);font-size:12px;line-height:1.5;overflow-wrap:anywhere}`,
      `.das-notice[data-tone='error']{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}`,
      `.das-notice[data-tone='warn']{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent)}`,
      `.das-notice[data-tone='ok']{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-3)}`,

      /* 开关：轨道 + 滑块，只用主题 token 取色。 */
      `.das-switch{position:relative;flex:none;width:34px;height:20px;padding:0;border:none;border-radius:999px;`,
      `cursor:pointer;background:var(--dsw-alias-bg-layer-3);`,
      `box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l3);transition:background-color .16s ease}`,
      `.das-switch.is-on{background:var(--dsw-alias-brand-primary);box-shadow:none}`,
      `.das-switch:disabled{opacity:.5;cursor:not-allowed}`,
      `.das-switch:focus-visible{outline:2px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,transparent);outline-offset:2px}`,
      `.das-knob{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:999px;background:#fff;`,
      `box-shadow:0 1px 2px rgba(0,0,0,.28);transition:transform .16s ease}`,
      `.das-switch.is-on .das-knob{transform:translateX(14px)}`,

      /* 表单控件 */
      `.das-input{height:30px;min-width:0;padding:0 10px;border-radius:var(--dsw-radius-sm);`,
      `border:.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-3);`,
      `color:inherit;font:inherit;font-size:12.5px}`,
      `.das-input:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary)}`,
      `.das-input--num{width:110px;text-align:end}`,
      `.das-add{display:flex;flex-direction:column;gap:8px;padding:12px 0}`,
      `.das-addGrid{display:flex;flex-wrap:wrap;gap:8px}`,
      `.das-addGrid > .das-input--name{flex:1 1 150px}`,
      `.das-addGrid > .das-input--path{flex:3 1 240px}`,
      `.das-addGrid > .das-input--args{flex:1 1 140px}`,

      /* 按钮 */
      `.das-actions{display:flex;flex:none;flex-wrap:wrap;align-items:center;gap:6px}`,
      `.das-btn{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 12px;`,
      `font:inherit;font-size:12px;cursor:pointer;border-radius:8px;border:1px solid transparent;background:transparent;`,
      `color:var(--dsw-alias-brand-primary);`,
      `box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,transparent)}`,
      `@media (hover:hover){.das-btn:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent)}}`,
      `.das-btn:disabled{opacity:.5;cursor:not-allowed;background:transparent}`,
      `.das-btn:focus-visible{outline:2px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,transparent);outline-offset:1px}`,
      `.das-btn--quiet{color:var(--dsw-alias-label-secondary);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l1)}`,
      `@media (hover:hover){.das-btn--quiet:hover:not(:disabled){color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}}`,
      `.das-btn--icon{width:26px;height:26px;padding:0;font-size:13px;line-height:1}`,
      `.das-btn--danger{color:var(--dsw-alias-state-error-primary);`,
      `box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,transparent)}`,
      `@media (hover:hover){.das-btn--danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}}`,

      /* 程序条目 */
      `.das-program{display:flex;align-items:flex-start;gap:12px;padding:12px 0}`,
      `.das-program + .das-program,.das-program--after{border-top:.5px solid var(--dsw-alias-border-l2)}`,
      `.das-programName{font-size:13px;font-weight:500;line-height:1.5;overflow-wrap:anywhere}`,
      `.das-programActions{align-self:center}`,
      `.das-empty{padding:12px 0}`,
      `.das-footer{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:20px}`,
      `.das-logItem{display:flex;align-items:baseline;gap:8px;padding:6px 0;font-size:12px;line-height:1.5}`,
      `.das-logItem + .das-logItem{border-top:.5px solid var(--dsw-alias-border-l2)}`,
      `.das-logTime{flex:none;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}`,
      `.das-pill{flex:none;padding:0 6px;border-radius:999px;font-size:11px;line-height:18px;`,
      `background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary)}`,
      `.das-pill[data-tone='error']{color:var(--dsw-alias-state-error-primary)}`,
      `@media (prefers-reduced-motion:reduce){.das-switch,.das-knob{transition:none}}`,
    ];

    function installStyles() {
      try {
        if (typeof document === 'undefined') return;
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = CSS.join('\n');
        (document.head ?? document.body).appendChild(style);
      } catch {
        /* 样式装不上只影响观感，页面仍然可用 */
      }
    }

    // ── 小部件 ─────────────────────────────────────────────────────────────

    function Switch(props) {
      const checked = props.checked === true;
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': checked ? 'true' : 'false',
          'aria-label': props.label,
          className: `das-switch${checked ? ' is-on' : ''}`,
          disabled: props.disabled === true,
          onClick: () => {
            if (props.disabled === true || typeof props.onChange !== 'function') return;
            props.onChange(!checked);
          },
        },
        h('span', { className: 'das-knob' }),
      );
    }

    function Btn(props) {
      const classes = ['das-btn'];
      if (props.variant === 'quiet') classes.push('das-btn--quiet');
      if (props.variant === 'danger') classes.push('das-btn--danger');
      if (props.variant === 'icon') classes.push('das-btn--icon');
      return h(
        'button',
        {
          type: 'button',
          className: classes.join(' '),
          disabled: props.disabled === true,
          title: props.title,
          onClick: props.onClick,
        },
        props.children,
      );
    }

    function Row(props) {
      return h(
        'div',
        { className: 'das-row' },
        h(
          'div',
          { className: 'das-rowMain' },
          h('div', { className: 'das-label' }, props.label),
          props.hint ? h('div', { className: 'das-hint' }, props.hint) : null,
          props.detail ? h('div', { className: 'das-hint das-mono' }, props.detail) : null,
        ),
        props.control ?? null,
      );
    }

    function timeText(at) {
      try {
        return new Date(at).toLocaleTimeString();
      } catch {
        return '';
      }
    }

    // ── 页面 ───────────────────────────────────────────────────────────────

    function SettingsPage() {
      const t = copy();
      const [view, setView] = React.useState({ phase: 'loading', data: null, error: null });
      const [busy, setBusy] = React.useState('');
      const [notice, setNotice] = React.useState(null);
      const [draft, setDraft] = React.useState({ name: '', path: '', args: '' });
      const [cadence, setCadence] = React.useState(null);

      const load = React.useCallback(() => {
        setView((current) => (current.phase === 'ready' ? current : { phase: 'loading', data: null, error: null }));
        return getState()
          .then((body) => {
            if (!body || body.ok === false) throw new Error(body?.error ?? 'invalid response');
            setView({ phase: 'ready', data: body, error: null });
            return body;
          })
          .catch((error) => {
            setView({ phase: 'error', data: null, error: String(error?.message ?? error) });
            return null;
          });
      }, []);

      React.useEffect(() => {
        load();
      }, [load]);

      // 节奏输入框：只在第一次拿到数据时灌入，之后保留用户正在输入的值。
      React.useEffect(() => {
        const launch = view.data?.launch;
        if (!launch) return;
        setCadence((current) => current ?? { initialDelayMs: launch.initialDelayMs, intervalMs: launch.intervalMs });
      }, [view.data]);

      /** 所有写操作走这里：POST → 用 Host 返回的完整状态覆盖本地视图。 */
      const mutate = React.useCallback(async (key, run) => {
        setBusy(key);
        setNotice(null);
        try {
          const body = await run();
          if (!body) throw new Error('empty response');
          if (body.ok === false) throw new Error(body.error ?? 'operation failed');
          setView({ phase: 'ready', data: body, error: null });
          const notes = Array.isArray(body.notes) ? body.notes.filter(Boolean) : [];
          if (notes.length > 0) setNotice({ tone: 'warn', text: notes.join('；') });
          else if (key === 'cadence') setNotice({ tone: 'ok', text: t.cadenceSaved });
          return body;
        } catch (error) {
          setNotice({ tone: 'error', text: String(error?.message ?? error) });
          return null;
        } finally {
          setBusy('');
        }
      }, [t]);

      if (view.phase === 'loading') {
        return h('div', { className: 'das-page' }, h('p', { className: 'das-hint' }, t.loading));
      }
      if (view.phase === 'error') {
        return h(
          'div',
          { className: 'das-page' },
          h('p', { className: 'das-error' }, `${t.loadFailed}${view.error}`),
          h('div', { className: 'das-footer' }, h(Btn, { onClick: () => load() }, t.retry)),
        );
      }

      const data = view.data;
      const programs = Array.isArray(data.programs) ? data.programs : [];
      const launch = data.launch ?? { enabled: true, initialDelayMs: 5000, intervalMs: 4000 };
      const self = data.self ?? { enabled: false, present: false };
      const running = data.runtime ?? { launched: [], scheduled: [] };
      const windows = data.platform === 'win32';

      // —— DSH 自身 ——
      const selfHint = (() => {
        if (!windows) return t.selfHintUnsupported;
        if (self.registryError) return `${t.registryFailed}${self.registryError}`;
        if (self.enabled && self.present) return t.selfHintActive;
        if (self.enabled && !self.present) return t.selfHintPending;
        if (!self.enabled && self.present) return t.selfHintStale;
        return t.selfHintDisabled;
      })();

      const selfSection = h(
        'section',
        { className: 'das-section' },
        h('h3', { className: 'das-sectionTitle' }, t.selfSection),
        h(
          'div',
          { className: 'das-panel' },
          h(Row, {
            label: t.selfLabel,
            hint: selfHint,
            detail: self.value || data.self?.exe || null,
            control: h(Switch, {
              checked: self.enabled === true,
              disabled: !windows || busy === 'self',
              label: t.selfLabel,
              onChange: (next) => mutate('self', () => post('settings', { self: { enabled: next } })),
            }),
          }),
        ),
      );

      // —— 随 DSH 启动的程序 ——
      const programRows = programs.map((program, index) =>
        h(
          'div',
          { className: `das-program${index > 0 ? ' das-program--after' : ''}`, key: program.id },
          h(Switch, {
            checked: program.enabled === true,
            disabled: busy === `toggle:${program.id}`,
            label: program.name,
            onChange: (next) => mutate(`toggle:${program.id}`, () => post('programs', { action: 'toggle', id: program.id, enabled: next })),
          }),
          h(
            'div',
            { className: 'das-rowMain' },
            h('div', { className: 'das-programName' }, program.name),
            h('div', { className: 'das-hint das-mono' }, `${program.path}${program.args ? ` ${program.args}` : ''}`),
            program.exists ? null : h('div', { className: 'das-warn' }, t.missingPath),
            program.lastResult
              ? h(
                  'div',
                  { className: program.lastResult === 'error' ? 'das-warn' : 'das-hint' },
                  program.lastResult === 'ok'
                    ? fill(t.lastOkAt, { time: timeText(program.lastRunAt) })
                    : `${fill(t.lastFailedAt, { time: timeText(program.lastRunAt) })}${program.lastError ? ` · ${program.lastError}` : ''}`,
                )
              : null,
          ),
          h(
            'div',
            { className: 'das-actions das-programActions' },
            h(
              Btn,
              {
                variant: 'quiet',
                disabled: busy === `launch:${program.id}` || program.exists === false,
                onClick: () => mutate(`launch:${program.id}`, () => post('programs', { action: 'launch', id: program.id })),
              },
              busy === `launch:${program.id}` ? '…' : t.runNow,
            ),
            h(
              Btn,
              {
                variant: 'icon',
                title: t.moveUp,
                disabled: index === 0 || busy === `move:${program.id}`,
                onClick: () => mutate(`move:${program.id}`, () => post('programs', { action: 'move', id: program.id, direction: 'up' })),
              },
              '↑',
            ),
            h(
              Btn,
              {
                variant: 'icon',
                title: t.moveDown,
                disabled: index === programs.length - 1 || busy === `move:${program.id}`,
                onClick: () => mutate(`move:${program.id}`, () => post('programs', { action: 'move', id: program.id, direction: 'down' })),
              },
              '↓',
            ),
            h(
              Btn,
              {
                variant: 'danger',
                disabled: busy === `remove:${program.id}`,
                onClick: () => mutate(`remove:${program.id}`, () => post('programs', { action: 'remove', id: program.id })),
              },
              t.remove,
            ),
          ),
        ),
      );

      const addForm = h(
        'div',
        { className: 'das-add das-program--after' },
        h(
          'div',
          { className: 'das-addGrid' },
          h('input', {
            className: 'das-input das-input--name',
            'aria-label': t.namePlaceholder,
            placeholder: t.namePlaceholder,
            value: draft.name,
            onChange: (event) => setDraft({ ...draft, name: event.target.value }),
          }),
          h('input', {
            className: 'das-input das-input--path',
            'aria-label': t.pathLabel,
            placeholder: t.pathPlaceholder,
            value: draft.path,
            spellCheck: false,
            onChange: (event) => setDraft({ ...draft, path: event.target.value }),
            onKeyDown: (event) => {
              if (event.key === 'Enter' && draft.path.trim() !== '') submitAdd();
            },
          }),
          h('input', {
            className: 'das-input das-input--args',
            'aria-label': t.argsPlaceholder,
            placeholder: t.argsPlaceholder,
            value: draft.args,
            spellCheck: false,
            onChange: (event) => setDraft({ ...draft, args: event.target.value }),
            onKeyDown: (event) => {
              if (event.key === 'Enter' && draft.path.trim() !== '') submitAdd();
            },
          }),
        ),
        h(
          'div',
          { className: 'das-actions' },
          h(
            Btn,
            {
              disabled: busy === 'add' || draft.path.trim() === '',
              onClick: () => submitAdd(),
            },
            busy === 'add' ? t.adding : t.add,
          ),
        ),
      );

      function submitAdd() {
        const path = draft.path.trim();
        if (path === '') {
          setNotice({ tone: 'error', text: t.addPathRequired });
          return Promise.resolve(null);
        }
        return mutate('add', () =>
          post('programs', { action: 'add', program: { name: draft.name, path, args: draft.args } }),
        ).then((body) => {
          if (body) setDraft({ name: '', path: '', args: '' });
          return body;
        });
      }

      const cadenceRows = [
        h(Row, {
          key: 'delay',
          label: t.delayLabel,
          hint: t.delayHint,
          control: h('input', {
            className: 'das-input das-input--num',
            type: 'number',
            'aria-label': t.delayLabel,
            min: 0,
            max: 600000,
            step: 500,
            value: cadence ? String(cadence.initialDelayMs) : String(launch.initialDelayMs),
            onChange: (event) => setCadence({ ...(cadence ?? launch), initialDelayMs: event.target.value }),
            onBlur: () => commitCadence(),
          }),
        }),
        h(Row, {
          key: 'interval',
          label: t.intervalLabel,
          hint: t.intervalHint,
          control: h('input', {
            className: 'das-input das-input--num',
            type: 'number',
            'aria-label': t.intervalLabel,
            min: 200,
            max: 600000,
            step: 500,
            value: cadence ? String(cadence.intervalMs) : String(launch.intervalMs),
            onChange: (event) => setCadence({ ...(cadence ?? launch), intervalMs: event.target.value }),
            onBlur: () => commitCadence(),
          }),
        }),
      ];

      function commitCadence() {
        if (!cadence) return;
        const initialDelayMs = Number(cadence.initialDelayMs);
        const intervalMs = Number(cadence.intervalMs);
        if (Number(launch.initialDelayMs) === initialDelayMs && Number(launch.intervalMs) === intervalMs) return;
        mutate('cadence', () => post('settings', { launch: { initialDelayMs, intervalMs } })).then((body) => {
          if (!body?.launch) return;
          setCadence({ initialDelayMs: body.launch.initialDelayMs, intervalMs: body.launch.intervalMs });
        });
      }

      const programsSection = h(
        'section',
        { className: 'das-section' },
        h('h3', { className: 'das-sectionTitle' }, t.programsSection),
        h(
          'div',
          { className: 'das-panel' },
          h(Row, {
            label: t.masterLabel,
            hint: launch.enabled ? t.masterHintOn : t.masterHintOff,
            control: h(Switch, {
              checked: launch.enabled === true,
              disabled: busy === 'master',
              label: t.masterLabel,
              onChange: (next) => mutate('master', () => post('settings', { launch: { enabled: next } })),
            }),
          }),
          cadenceRows,
          programs.length === 0
            ? h(
                'div',
                { className: 'das-row das-empty' },
                h('div', { className: 'das-rowMain' }, h('div', { className: 'das-label' }, t.listEmpty), h('div', { className: 'das-hint' }, t.listEmptyHint)),
              )
            : h('div', { className: 'das-programList' }, programRows),
          h('div', { className: 'das-addRow' }, addForm),
        ),
        !windows ? h('p', { className: 'das-hint', style: { marginTop: '8px' } }, t.platformNote) : null,
      );

      // —— 本次启动 ——
      const scheduled = Array.isArray(running.scheduled) ? running.scheduled : [];
      const launched = Array.isArray(running.launched) ? running.launched : [];
      const runtimeSection = h(
        'section',
        { className: 'das-section' },
        h('h3', { className: 'das-sectionTitle' }, t.runtimeTitle),
        h(
          'div',
          { className: 'das-panel' },
          scheduled.length > 0
            ? h(
                'div',
                { className: 'das-row' },
                h('div', { className: 'das-rowMain' }, h('div', { className: 'das-hint' }, fill(t.pendingSchedule, { count: scheduled.length }))),
              )
            : null,
          h(
            'div',
            { className: 'das-row', style: { flexDirection: 'column', alignItems: 'stretch' } },
            h('div', { className: 'das-label' }, t.runtimeLaunched),
            launched.length === 0
              ? h('div', { className: 'das-hint' }, t.runtimeEmpty)
              : h(
                  'div',
                  null,
                  launched.map((entry, index) =>
                    h(
                      'div',
                      { className: 'das-logItem', key: `${entry.id}-${entry.at}-${index}` },
                      h('span', { className: 'das-logTime' }, timeText(entry.at)),
                      h('span', { className: 'das-pill', 'data-tone': entry.ok ? 'ok' : 'error' }, entry.ok ? 'OK' : 'FAIL'),
                      h('span', null, entry.name),
                      entry.ok ? null : h('span', { className: 'das-hint' }, entry.error),
                    ),
                  ),
                ),
          ),
        ),
      );

      const footer = h(
        'div',
        { className: 'das-footer' },
        h(
          Btn,
          {
            disabled: busy === 'launch-all' || !programs.some((program) => program.enabled),
            onClick: () => mutate('launch-all', () => post('programs', { action: 'launchAll' })),
          },
          t.runAll,
        ),
        h(Btn, { variant: 'quiet', disabled: busy !== '', onClick: () => load() }, t.refresh),
      );

      return h(
        'div',
        { className: 'das-page' },
        h('div', { className: 'das-head' }, h('h2', { className: 'das-title' }, t.title), h('p', { className: 'das-sub' }, t.subtitle)),
        notice ? h('p', { className: 'das-notice', 'data-tone': notice.tone }, notice.text) : null,
        selfSection,
        programsSection,
        runtimeSection,
        footer,
      );
    }

    /** 设置导航栏里这一项的小图标：一枚电源符号 = 「开机就起来」。 */
    function SettingsNavIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 16;
      return h(
        'svg',
        {
          xmlns: 'http://www.w3.org/2000/svg',
          viewBox: '0 0 16 16',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinecap: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        h('path', { d: 'M8 2.4v5.2' }),
        h('path', { d: 'M4.9 4.6a4.6 4.6 0 1 0 6.2 0' }),
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        installStyles();
        const disposers = [];
        try {
          disposers.push(
            ctx.slots.inject('settings.section', () =>
              ctx.slots.register(
                {
                  name: 'settings.section',
                  id: SECTION_ID,
                  order: SECTION_ORDER,
                  label: () => copy().nav,
                },
                SettingsPage,
              ),
            ),
          );
        } catch (error) {
          console.error(`[${NS}] 设置页注册失败：`, error);
        }
        try {
          disposers.push(
            ctx.slots.inject('settings.section.icon', () =>
              ctx.slots.register(
                {
                  name: 'settings.section.icon',
                  id: SECTION_ID,
                  order: SECTION_ORDER,
                  label: () => copy().nav,
                },
                SettingsNavIcon,
              ),
            ),
          );
        } catch (error) {
          // 没有图标只是少了枚 glyph，设置壳会退回默认图标。
          console.error(`[${NS}] 设置导航图标注册失败：`, error);
        }
        ctx.effect(
          () => () => {
            for (const dispose of disposers.splice(0)) {
              try {
                dispose();
              } catch {
                /* 已经释放过 */
              }
            }
          },
          `${NS}: settings section`,
        );
      },
    };
  },
});
