# dsh-autostart

开机自启动插件 for [DeepSeek Harness](https://harness.deepseek.com) (dsh) on Windows.

两件事，都在 **设置 → 开机自启动** 里管：

1. **DSH 自身**是否随 Windows 登录启动；
2. DSH 启动后，**分批拉起**你指定的其它程序（例如本地模型桥、代理、同步工具）。

Two things, both managed from **Settings → Boot auto-start**: whether DeepSeek Harness
starts with Windows, and which extra programs it launches (in staggered batches) after
it has started.

## 面板 / The panel

设置面板左栏多出一页「开机自启动」（`settings.section` 条目，order 66，位于「桌面控制」之后）：

| 区块 | 内容 |
|---|---|
| **DeepSeek Harness 自身** | 一个开关 = 「随 Windows 登录自动启动」，下面显示注册表里**实际写入**的命令行；偏好与注册表不一致时给出明确提示（未写入 / 残留旧项 / 注册表操作失败）。 |
| **随 DSH 启动的程序** | 总开关 + 两条节奏旋钮（首个延迟、启动间隔）+ 程序列表（每条可单独开关、立即启动、上移/下移、删除）+ 添加表单（名称/路径/参数）。 |
| **本次 DSH 启动** | 本次的排程与启动记录（时间、OK/FAIL、失败原因），用来确认「到底拉起来了没有」。 |

新增程序只需要**完整路径**：`.exe`/`.com` 走 `CreateProcess` 直启；`.cmd`/`.bat`/`.lnk`/`.url`
交给 `cmd.exe` 解析。带空格的可执行文件路径由 spawn 自己加引号，不需要你手动加。

Adding a program needs only a **full path**. `.exe`/`.com` are spawned directly;
`.cmd`/`.bat`/`.lnk`/`.url` go through `cmd.exe`. You do not need to quote paths with spaces.

## 分批启动 / Staggered launch

DSH 启动后按「首个延迟（默认 5000ms）+ 启动间隔（默认 4000ms）」依次拉起每个**已启用**的程序：

```
DSH 启动 ──5s──▶ 程序 A ──4s──▶ 程序 B ──4s──▶ 程序 C
```

- 顺序 = 列表顺序（面板里的 ↑/↓ 改的就是它）。
- 被关掉的程序不进计划；排程触发时会**再读一次配置**，所以启动过程中在面板里关掉某个程序，它也来得及退出计划。
- 子进程是 `detached + unref` 的，DSH 退出后它们继续跑。
- 目标程序路径不存在时，面板会提前用黄字标出，启动失败的原因也会写进该条目的「上次启动」。

## 配置存放 / Where state lives

```
$DSH_HOME/storages/dsh-autostart/config.json      # 默认 %USERPROFILE%\.dsh\...
```

```json
{
  "version": 1,
  "self":   { "enabled": true },
  "launch": { "enabled": true, "initialDelayMs": 5000, "intervalMs": 4000 },
  "programs": [
    { "id": "p1", "name": "本地模型桥", "path": "D:\\LocalAI\\bin\\bridge-autostart.cmd",
      "args": "", "cwd": "", "enabled": true,
      "lastRunAt": 0, "lastResult": "", "lastError": "" }
  ]
}
```

- 写入是**原子**的（临时文件 + rename），读方永远看不到半个 JSON。
- 磁盘内容不可信：字段逐项收敛、坏条目丢弃、最多 32 个程序，脏文件不会让插件起不来。
- 面板与 Host 调同一组函数，所以界面状态永远等于磁盘上的真值。

## HTTP 面 / HTTP surface

面板走同源接口；没有 Web 组合时这些路由不注册，其余功能照常工作。

| 方法 | 路径 | 作用 |
|---|---|---|
| `GET` | `/api/dsh-autostart/state` | 全量状态：注册表实况、节奏、程序列表（含 `exists`）、本次启动记录 |
| `POST` | `/api/dsh-autostart/settings` | `{ self?: { enabled }, launch?: { enabled, initialDelayMs, intervalMs } }` |
| `POST` | `/api/dsh-autostart/programs` | `{ action: 'add' \| 'update' \| 'toggle' \| 'remove' \| 'move' \| 'launch' \| 'launchAll', id?, program?, direction?, enabled? }` |

所有写操作返回**完整的**新状态，客户端不需要自己拼状态。

## 行为边界 / Behaviour

| 情况 | 结果 |
|---|---|
| 插件启用（`self.enabled: true`） | 写入 `DeepSeekHarnessAutoStart`（HKCU Run），指向运行中的 `process.execPath`。 |
| 面板里关掉「随 Windows 登录启动」 | 立即删除该项；偏好落盘，下次启动**不再**写入。 |
| 插件被停用 / 卸载 | 移除该项、撤销未触发的排程（插件「关掉就等于没装」的既有语义）。 |
| 非 Windows | 登录自启动不可用（面板里灰掉），日志说明原因；程序启动仍按路径尝试。 |
| 需要管理员权限 | 不需要。只碰 HKCU。 |

## 安装 / Install

> npm 上的 `dsh-autostart` 是另一个项目，请从本仓库安装。

```bash
git clone https://github.com/LLL-lyh0/dsh-autostart.git
# profile 的 package.json：
#   dependencies:        { "dsh-autostart": "link:D:/path/to/dsh-autostart" }
#   dsh.profile.bundles: [ ... , "dsh-autostart" ]
mklink /J "%USERPROFILE%\.dsh\profiles\<profile>\node_modules\dsh-autostart" "D:\path\to\dsh-autostart"
```

重启 dsh 生效（Host 半侧改了 `index.js`、新增了 `client.js`，都需要重新组合）。

## 验证 / Verify

```bat
reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v DeepSeekHarnessAutoStart
```

期望（引号是必需的，安装路径含空格）：

```
DeepSeekHarnessAutoStart    REG_SZ    "C:\...\DeepSeek Harness\DeepSeek Harness.exe"
```

注意：这一项让 dsh 在 **Windows 登录**时启动，不是「dsh 重启时」。要验证得注销再登录（或重启）。

## 实现要点 / Implementation

`index.js`（Host 半侧，Cordis 插件）：

- 注册表操作用 `execFileSync('reg', …)`（不过 shell，空格路径的引号不会被吃掉），`PATH` 里找不到 `reg` 时回退 `C:\Windows\System32\reg.exe`。
- 分批排程用 `setTimeout` 队列；`ctx.effect` 的返回值是清理函数——Cordis 会**立即**执行该回调并把它返回的函数当作 disposer，所以清理只发生在真正停用/卸载时。
- HTTP 面挂在 `ctx.inject(['webServer'], …)` 里：没有 Web 组合的 profile 也不会因为缺服务而卡住。

`client.js`（浏览器半侧）：注册 `settings.section` + `settings.section.icon`，只用 `--dsw-*` 主题 token 取色，任何注册/请求失败都降级成一行错误，绝不把宿主弄挂。

## Prior art

[`dsh-autostart` on npm](https://www.npmjs.com/package/dsh-autostart) ([Ghost011118/dsh-autostart](https://github.com/Ghost011118/dsh-autostart)) 是另一个项目：它自启的是 `dsh web`（隐藏窗口 + 崩溃重启守护）。本插件走的是 Windows 标准登录 Run 键，由 dsh 自己的插件启停驱动，并且额外提供「随 DSH 分批拉起其它程序」。

## License

MIT
