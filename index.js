/**
 * dsh-autostart — Host half.
 *
 * 两件事，都由同一份配置驱动：
 *
 *  1. **DSH 自身自启动**：把 DeepSeek Harness 注册进当前用户的 Windows 登录自启动
 *     （`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`，不需要管理员）。
 *  2. **随 DSH 启动的其它程序**：DSH 启动后，按「初始延迟 + 固定间隔」分批依次拉起
 *     用户指定的程序，避免所有程序同一瞬间抢 CPU/磁盘。
 *
 * 浏览器面板在 Settings → 开机自启动（见 client.js），经 `/api/dsh-autostart/*`
 * 读写同一份配置；配置文件是 `$DSH_HOME/storages/dsh-autostart/config.json`。
 * 面板与 Host 调用同一组函数，因此界面状态永远等于磁盘上的真值。
 */

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

const NS = 'dsh-autostart';
const VERSION = '1.1.0';
const ROUTE_BASE = '/api/dsh-autostart';

// 当前用户登录自启动注册表项（HKCU 不需要管理员权限）。
const REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const VALUE_NAME = 'DeepSeekHarnessAutoStart';

/** 程序条目上限：配置是给人读的一小块 JSON，不是进程清单。 */
const MAX_PROGRAMS = 32;
/** 启动记录在内存里保留的条数。 */
const LAUNCH_LOG_LIMIT = 30;
/** 请求体上限（添加/改动一条程序用不到 64KB）。 */
const BODY_LIMIT = 64 * 1024;

// ── 日志 ─────────────────────────────────────────────────────────────────────

function getLogger(ctx) {
  try {
    if (ctx && ctx.logger) {
      if (typeof ctx.logger === 'function') return ctx.logger(NS);
      if (typeof ctx.logger.info === 'function') return ctx.logger;
    }
  } catch {
    /* 回退到 console */
  }
  return console;
}

// ── Windows 注册表 ───────────────────────────────────────────────────────────

// 运行 reg.exe；PATH 中找不到时回退到 System32 绝对路径。
function runReg(args) {
  const opts = { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
  const attempt = (command) => execFileSync(command, args, opts).toString();
  try {
    return { ok: true, stdout: attempt('reg'), stderr: '' };
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      try {
        return { ok: true, stdout: attempt('C:\\Windows\\System32\\reg.exe'), stderr: '' };
      } catch (fallback) {
        return { ok: false, stdout: '', stderr: errorText(fallback) };
      }
    }
    return { ok: false, stdout: '', stderr: errorText(error) };
  }
}

function errorText(error) {
  if (!error) return 'unknown error';
  const stderr = error.stderr ? error.stderr.toString().trim() : '';
  return stderr || String(error.message ?? error);
}

function autostartPresent() {
  if (process.platform !== 'win32') return false;
  return runReg(['query', REG_KEY, '/v', VALUE_NAME]).ok;
}

/** 读回注册表里实际写入的命令行；不存在时返回 null。 */
function autostartValue() {
  if (process.platform !== 'win32') return null;
  const result = runReg(['query', REG_KEY, '/v', VALUE_NAME]);
  if (!result.ok) return null;
  const line = result.stdout.split(/\r?\n/).find((row) => row.includes(VALUE_NAME));
  if (!line) return null;
  const match = line.match(/REG_(?:SZ|EXPAND_SZ)\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

let lastRegistryError = '';

function enableAutoStart() {
  if (process.platform !== 'win32') return false;
  const exe = process.execPath;
  if (!exe || !existsSync(exe)) {
    lastRegistryError = `无法定位 DeepSeek Harness 可执行文件（process.execPath=${exe}）`;
    return false;
  }
  const result = runReg(['add', REG_KEY, '/v', VALUE_NAME, '/t', 'REG_SZ', '/d', `"${exe}"`, '/f']);
  lastRegistryError = result.ok ? '' : result.stderr;
  return result.ok;
}

function disableAutoStart() {
  if (process.platform !== 'win32') return true;
  if (!autostartPresent()) {
    lastRegistryError = '';
    return true;
  }
  const result = runReg(['delete', REG_KEY, '/v', VALUE_NAME, '/f']);
  lastRegistryError = result.ok ? '' : result.stderr;
  return result.ok;
}

// ── 配置存储 ─────────────────────────────────────────────────────────────────

function dshHome() {
  const fromEnv = process.env.DSH_HOME;
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv;
  return join(homedir(), '.dsh');
}

function configDir() {
  return join(dshHome(), 'storages', NS);
}

function configFile() {
  return join(configDir(), 'config.json');
}

function defaultConfig() {
  return {
    version: 1,
    self: { enabled: true },
    launch: { enabled: true, initialDelayMs: 5000, intervalMs: 4000 },
    programs: [],
  };
}

function clampInt(value, min, max, fallback) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, Math.round(numeric)));
}

function makeId() {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 去引号、展开 `~` 与 `%VAR%`；空串表示「没有路径」。 */
function expandPath(input) {
  let path = String(input ?? '').trim();
  if (path === '') return '';
  if ((path.startsWith('"') && path.endsWith('"')) || (path.startsWith("'") && path.endsWith("'"))) {
    path = path.slice(1, -1).trim();
  }
  if (path === '~' || path.startsWith('~/') || path.startsWith('~\\')) {
    path = join(homedir(), path.slice(1).replace(/^[\\/]/, ''));
  }
  path = path.replace(/%([^%]+)%/g, (match, name) => process.env[name] ?? match);
  return path;
}

function basenameOf(path) {
  try {
    return basename(path);
  } catch {
    return '';
  }
}

function normalizeProgram(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const path = expandPath(raw.path);
  if (path === '') return null;
  const args = typeof raw.args === 'string' ? raw.args.trim() : '';
  const cwd = expandPath(raw.cwd);
  const fallbackName = basenameOf(path) || path;
  const name = typeof raw.name === 'string' && raw.name.trim() !== '' ? raw.name.trim() : fallbackName;
  const lastRunAt = Number(raw.lastRunAt);
  return {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : makeId(),
    name: name.slice(0, 80),
    path,
    args: args.slice(0, 400),
    cwd,
    enabled: raw.enabled !== false,
    lastRunAt: Number.isFinite(lastRunAt) && lastRunAt > 0 ? lastRunAt : 0,
    lastResult: raw.lastResult === 'ok' || raw.lastResult === 'error' ? raw.lastResult : '',
    lastError: typeof raw.lastError === 'string' ? raw.lastError.slice(0, 300) : '',
  };
}

/** 磁盘内容不可信：逐字段收敛，坏条目直接丢弃，不让一份脏 JSON 让插件起不来。 */
function normalizeConfig(raw) {
  const base = defaultConfig();
  if (!raw || typeof raw !== 'object') return base;
  const programs = [];
  const seen = new Set();
  for (const item of Array.isArray(raw.programs) ? raw.programs : []) {
    const program = normalizeProgram(item);
    if (!program) continue;
    if (seen.has(program.id)) program.id = makeId();
    seen.add(program.id);
    programs.push(program);
    if (programs.length >= MAX_PROGRAMS) break;
  }
  const self = raw.self && typeof raw.self === 'object' ? raw.self : {};
  const launch = raw.launch && typeof raw.launch === 'object' ? raw.launch : {};
  return {
    version: 1,
    self: { enabled: self.enabled !== false },
    launch: {
      enabled: launch.enabled !== false,
      initialDelayMs: clampInt(launch.initialDelayMs, 0, 600000, base.launch.initialDelayMs),
      intervalMs: clampInt(launch.intervalMs, 200, 600000, base.launch.intervalMs),
    },
    programs,
  };
}

/** 读缓存：文件 mtime 变了才重读，避免每个请求都碰磁盘。 */
const store = { cache: null, stamp: null };

function loadConfig() {
  const file = configFile();
  let stamp = null;
  try {
    stamp = statSync(file).mtimeMs;
  } catch {
    stamp = null;
  }
  if (stamp === null) {
    // 没有文件：不缓存默认值，这样另一个进程/面板刚写出的文件下次就能读到。
    store.cache = null;
    store.stamp = null;
    return defaultConfig();
  }
  if (store.cache !== null && store.stamp === stamp) return store.cache;
  try {
    store.cache = normalizeConfig(JSON.parse(readFileSync(file, 'utf8')));
    store.stamp = stamp;
    return store.cache;
  } catch {
    store.cache = null;
    store.stamp = null;
    return defaultConfig();
  }
}

/** 原子写：先写临时文件再 rename，读方永远看不到半个 JSON。 */
function saveConfig(config) {
  const dir = configDir();
  mkdirSync(dir, { recursive: true });
  const file = configFile();
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  renameSync(temp, file);
  store.cache = config;
  try {
    store.stamp = statSync(file).mtimeMs;
  } catch {
    store.stamp = null;
  }
  return config;
}

// ── 启动器 ───────────────────────────────────────────────────────────────────

/** 本次进程的运行态：计划表、启动结果、计时器。 */
const runtime = {
  bootedAt: 0,
  scheduled: [],
  launched: [],
};

/** 待触发的分批启动计时器。 */
const timers = new Set();

function clearLaunchTimers() {
  for (const timer of timers) clearTimeout(timer);
  timers.clear();
  runtime.scheduled = [];
}

/** 按 "a b \"c d\"" 拆参数；引号内的空格不拆。 */
function splitArgs(input) {
  const out = [];
  let current = '';
  let quote = '';
  let started = false;
  for (const char of String(input ?? '')) {
    if (quote !== '') {
      if (char === quote) quote = '';
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      started = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (started || current !== '') {
        out.push(current);
        current = '';
        started = false;
      }
      continue;
    }
    current += char;
    started = true;
  }
  if (started || current !== '') out.push(current);
  return out;
}

function quoteForShell(arg) {
  if (arg === '') return '""';
  if (!/[\s"]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

/**
 * 拉起一个程序，**不**做任何等待：detached + unref，DSH 退出后它继续跑。
 * @returns {{ok: boolean, pid: number|null, error: string}}
 */
function launchProgram(program) {
  const record = { ok: false, pid: null, error: '' };
  const target = expandPath(program.path);
  if (target === '') {
    record.error = '程序路径为空';
    return record;
  }
  if (!existsSync(target)) {
    record.error = `路径不存在：${target}`;
    return record;
  }
  const args = splitArgs(program.args);
  const cwd = program.cwd && existsSync(program.cwd) ? program.cwd : undefined;
  const options = { detached: true, stdio: 'ignore', windowsHide: false, cwd };
  try {
    const extension = (target.match(/\.[^.\\/]+$/) ?? [''])[0].toLowerCase();
    const direct = extension === '.exe' || extension === '.com';
    // .cmd/.bat/.lnk/.url 不是可执行映像：交给 shell 解析。带空格的可执行文件路径
    // 由 spawn 自己加引号（它用 CreateProcess 的引号约定），所以只有 shell 分支手写引号。
    const child = direct
      ? spawn(target, args, options)
      : spawn(`"${target}"${args.length === 0 ? '' : ` ${args.map(quoteForShell).join(' ')}`}`, {
          ...options,
          shell: true,
        });
    child.on('error', () => {
      /* 失败的异步细节拿不到也没关系：面板看的是 lastResult */
    });
    record.ok = true;
    record.pid = typeof child.pid === 'number' ? child.pid : null;
    child.unref();
  } catch (error) {
    record.error = String(error?.message ?? error);
  }
  return record;
}

/** 把一次启动结果写进内存日志与程序条目（调用方负责 saveConfig）。 */
function recordLaunch(program, result) {
  const entry = {
    id: program.id,
    name: program.name,
    path: program.path,
    at: Date.now(),
    ok: result.ok === true,
    pid: result.pid ?? null,
    error: result.ok ? '' : String(result.error ?? ''),
  };
  program.lastRunAt = entry.at;
  program.lastResult = entry.ok ? 'ok' : 'error';
  program.lastError = entry.ok ? '' : entry.error.slice(0, 300);
  runtime.launched.unshift(entry);
  if (runtime.launched.length > LAUNCH_LOG_LIMIT) runtime.launched.length = LAUNCH_LOG_LIMIT;
  return entry;
}

/**
 * 计划本次启动的分批拉起：第一个在 `initialDelayMs` 后，之后每个再隔 `intervalMs`。
 * 触发时会重新读一次配置——期间用户在面板里关掉某个程序，它就不会被拉起。
 * @returns 计划中的程序数
 */
function scheduleStaggeredLaunch(ctx, config) {
  clearLaunchTimers();
  if (!config.launch.enabled) return 0;
  const items = config.programs.filter((program) => program.enabled && program.path !== '');
  if (items.length === 0) return 0;
  const logger = getLogger(ctx);
  const planned = [];
  let delay = config.launch.initialDelayMs;
  for (const program of items) {
    planned.push({ id: program.id, name: program.name, at: Date.now() + delay });
    const timer = setTimeout(() => {
      timers.delete(timer);
      // 已经触发过的计划项从排程里摘掉：面板上的「还剩 N 个待拉起」才是真话。
      runtime.scheduled = runtime.scheduled.filter((entry) => entry.id !== program.id);
      const fresh = loadConfig();
      const current = fresh.programs.find((item) => item.id === program.id);
      if (!current || !current.enabled) return;
      const result = launchProgram(current);
      recordLaunch(current, result);
      saveConfig(fresh);
      if (result.ok) {
        logger.info(`[${NS}] 已随 DSH 启动拉起 ${current.name}（pid ${result.pid ?? '?'}）`);
      } else {
        logger.warn(`[${NS}] 拉起 ${current.name} 失败：${result.error}`);
      }
    }, delay);
    timers.add(timer);
    delay += config.launch.intervalMs;
  }
  runtime.scheduled = planned;
  return planned.length;
}

// ── 状态与操作 ───────────────────────────────────────────────────────────────

function programView(program) {
  const resolved = expandPath(program.path);
  return {
    ...program,
    resolved,
    exists: resolved !== '' && existsSync(resolved),
  };
}

function buildState() {
  const config = loadConfig();
  return {
    ok: true,
    version: VERSION,
    platform: process.platform,
    configPath: configFile(),
    self: {
      enabled: config.self.enabled,
      present: autostartPresent(),
      value: autostartValue(),
      exe: process.execPath,
      valueName: VALUE_NAME,
      registryError: lastRegistryError,
    },
    launch: { ...config.launch },
    programs: config.programs.map(programView),
    runtime: {
      bootedAt: runtime.bootedAt,
      scheduled: runtime.scheduled.slice(),
      launched: runtime.launched.slice(),
      pendingTimers: timers.size,
      now: Date.now(),
    },
  };
}

/** 只放行同源（或没有 Origin 头）的请求；见 makeHandler 的理由。 */
function sameOrigin(req) {
  const origin = req?.headers?.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === (req.headers.host ?? '');
  } catch {
    return false;
  }
}

class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** 面板改「这个插件自己的开关」：自身自启动 + 分批节奏。 */
function updateSettings(body) {
  const config = loadConfig();
  let changed = false;
  const notes = [];

  if (body && body.self && typeof body.self.enabled === 'boolean') {
    if (config.self.enabled !== body.self.enabled) {
      config.self.enabled = body.self.enabled;
      changed = true;
    }
    // 注册表是外部真值：每次改开关都按偏好重新对齐一次，不依赖它当前的状态。
    const applied = config.self.enabled ? enableAutoStart() : disableAutoStart();
    if (!applied) notes.push(lastRegistryError || '注册表写入失败');
  }

  if (body && body.launch && typeof body.launch === 'object') {
    const next = { ...config.launch };
    if (typeof body.launch.enabled === 'boolean') next.enabled = body.launch.enabled;
    if (body.launch.initialDelayMs !== undefined) {
      next.initialDelayMs = clampInt(body.launch.initialDelayMs, 0, 600000, next.initialDelayMs);
    }
    if (body.launch.intervalMs !== undefined) {
      next.intervalMs = clampInt(body.launch.intervalMs, 200, 600000, next.intervalMs);
    }
    if (JSON.stringify(next) !== JSON.stringify(config.launch)) {
      config.launch = next;
      changed = true;
    }
  }

  if (changed) saveConfig(config);
  return { ...buildState(), changed, notes };
}

/** 面板改「随 DSH 启动的程序」：增删改、开关、排序、立即启动。 */
function updatePrograms(body) {
  const action = typeof body?.action === 'string' ? body.action : '';
  const config = loadConfig();

  const find = (id) => config.programs.find((program) => program.id === id);

  switch (action) {
    case 'add': {
      if (config.programs.length >= MAX_PROGRAMS) {
        throw new RequestError(`最多只能添加 ${MAX_PROGRAMS} 个程序`);
      }
      const program = normalizeProgram({
        name: body.program?.name,
        path: body.program?.path,
        args: body.program?.args,
        cwd: body.program?.cwd,
        enabled: body.program?.enabled !== false,
      });
      if (!program) throw new RequestError('程序路径不能为空');
      config.programs.push(program);
      saveConfig(config);
      return { ...buildState(), changed: true, added: program.id, missing: !existsSync(program.path) };
    }
    case 'update': {
      const program = find(body.id);
      if (!program) throw new RequestError('找不到该程序', 404);
      const patch = body.program ?? {};
      if (patch.name !== undefined) {
        const name = String(patch.name).trim();
        program.name = (name !== '' ? name : basenameOf(program.path) || program.path).slice(0, 80);
      }
      if (patch.path !== undefined) {
        const path = expandPath(patch.path);
        if (path === '') throw new RequestError('程序路径不能为空');
        program.path = path;
      }
      if (patch.args !== undefined) program.args = String(patch.args ?? '').trim().slice(0, 400);
      if (patch.cwd !== undefined) program.cwd = expandPath(patch.cwd);
      if (typeof patch.enabled === 'boolean') program.enabled = patch.enabled;
      saveConfig(config);
      return { ...buildState(), changed: true };
    }
    case 'toggle': {
      const program = find(body.id);
      if (!program) throw new RequestError('找不到该程序', 404);
      program.enabled = typeof body.enabled === 'boolean' ? body.enabled : !program.enabled;
      saveConfig(config);
      return { ...buildState(), changed: true };
    }
    case 'remove': {
      const index = config.programs.findIndex((program) => program.id === body.id);
      if (index < 0) throw new RequestError('找不到该程序', 404);
      config.programs.splice(index, 1);
      saveConfig(config);
      return { ...buildState(), changed: true };
    }
    case 'move': {
      const index = config.programs.findIndex((program) => program.id === body.id);
      if (index < 0) throw new RequestError('找不到该程序', 404);
      const target = body.direction === 'up' ? index - 1 : index + 1;
      if (target < 0 || target >= config.programs.length) return { ...buildState(), changed: false };
      const [moved] = config.programs.splice(index, 1);
      config.programs.splice(target, 0, moved);
      saveConfig(config);
      return { ...buildState(), changed: true };
    }
    case 'launch': {
      const program = find(body.id);
      if (!program) throw new RequestError('找不到该程序', 404);
      const result = launchProgram(program);
      const entry = recordLaunch(program, result);
      saveConfig(config);
      return { ...buildState(), changed: false, launched: entry };
    }
    case 'launchAll': {
      const launched = [];
      for (const program of config.programs) {
        if (!program.enabled) continue;
        const result = launchProgram(program);
        launched.push(recordLaunch(program, result));
      }
      saveConfig(config);
      return { ...buildState(), changed: false, launched };
    }
    default:
      throw new RequestError(`未知操作：${action || '(空)'}`);
  }
}

// ── HTTP 面 ──────────────────────────────────────────────────────────────────

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(new RequestError('请求体过大', 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (raw === '') {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new RequestError('请求体不是合法 JSON'));
      }
    });
    req.on('error', (error) => reject(error));
  });
}

function makeHandler() {
  return async (req, res) => {
    let path = '/';
    try {
      const url = new URL(req.url, 'http://localhost');
      path = url.pathname;
      if (path.startsWith(ROUTE_BASE)) path = path.slice(ROUTE_BASE.length) || '/';
      path = path.replace(/\/+$/, '') || '/';
    } catch {
      sendJson(res, 400, { ok: false, error: '无效的 URL' });
      return;
    }

    // 这个面能拉起任意程序，所以先挡跨站请求：浏览器发起的跨源请求会带 Origin，
    // 只要它不是本机同源就直接拒绝（同源 fetch 可能不带 Origin，放行由网关鉴权兜底）。
    if (!sameOrigin(req)) {
      sendJson(res, 403, { ok: false, error: '跨源请求被拒绝' });
      return;
    }

    try {
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (path === '/' || path === '/state') {
          sendJson(res, 200, buildState());
          return;
        }
        sendJson(res, 404, { ok: false, error: `未知路由：${path}` });
        return;
      }
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: '只接受 GET / POST' });
        return;
      }
      const body = await readJsonBody(req);
      if (path === '/settings') {
        sendJson(res, 200, updateSettings(body));
        return;
      }
      if (path === '/programs') {
        sendJson(res, 200, updatePrograms(body));
        return;
      }
      sendJson(res, 404, { ok: false, error: `未知路由：${path}` });
    } catch (error) {
      const status = error instanceof RequestError ? error.status : 500;
      sendJson(res, status, { ok: false, error: String(error?.message ?? error) });
    }
  };
}

// ── 插件入口 ─────────────────────────────────────────────────────────────────

export function apply(ctx) {
  const logger = getLogger(ctx);
  runtime.bootedAt = Date.now();

  const config = loadConfig();

  // 1. DSH 自身的登录自启动：按面板里的偏好对齐，而不是无条件注册。
  if (process.platform !== 'win32') {
    logger.info(`[${NS}] 当前平台不是 Windows，登录自启动不可用（其余功能不受影响）。`);
  } else if (config.self.enabled) {
    if (enableAutoStart()) logger.info(`[${NS}] 已启用开机自启动：Windows 登录时将自动启动 DeepSeek Harness。`);
    else logger.warn(`[${NS}] 注册开机自启动失败：${lastRegistryError}`);
  } else {
    disableAutoStart();
    logger.info(`[${NS}] 开机自启动已在面板中关闭，不写入注册表。`);
  }

  // 2. 随 DSH 启动的程序：分批排程。DSH 启动早期 CPU/磁盘最紧张，
  //    所以默认等 5 秒再拉第一个，之后每 4 秒一个。
  const planned = scheduleStaggeredLaunch(ctx, config);
  if (planned > 0) {
    logger.info(
      `[${NS}] 已计划分 ${planned} 批拉起程序：首次 ${config.launch.initialDelayMs}ms 后，间隔 ${config.launch.intervalMs}ms。`,
    );
  }

  // 3. 面板用的 HTTP 面。webServer 不一定是必需的：没有 Web 组合时插件其余部分照常工作。
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'prefix',
          path: ROUTE_BASE,
          handler: makeHandler(),
        }),
      `${NS}: http surface`,
    );
  });

  // 4. 停用/卸载：撤掉未触发的排程，并移除本插件写入的登录自启动项
  //    （这是插件「关掉就等于没装」的既有语义）。
  ctx.effect(() => () => {
    clearLaunchTimers();
    disableAutoStart();
    logger.info(`[${NS}] 已关闭开机自启动：已移除 Windows 登录自启动注册表项。`);
  }, `${NS}: lifecycle`);
}

/** 供测试与体检脚本使用；不属于公开 API。 */
export const __internals = {
  VERSION,
  REG_KEY,
  VALUE_NAME,
  ROUTE_BASE,
  configFile,
  defaultConfig,
  normalizeConfig,
  normalizeProgram,
  expandPath,
  splitArgs,
  loadConfig,
  saveConfig,
  makeHandler,
  buildState,
  updateSettings,
  updatePrograms,
  launchProgram,
  recordLaunch,
  scheduleStaggeredLaunch,
  clearLaunchTimers,
  runtime,
  timers,
  autostartPresent,
  autostartValue,
  enableAutoStart,
  disableAutoStart,
};
