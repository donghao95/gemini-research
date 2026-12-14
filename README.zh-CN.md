# gemini-research

[English](README.md) · 简体中文

通过 CLI 或配套的 [Agent Skill](skills/gemini-research/SKILL.md) 调用 [Gemini 网页版](https://gemini.google.com/app)。程序通过 Playwright Extension 在已登录的 Chrome 里打开后台标签，无需 Gemini API 密钥，也不产生额外的 API 调用费。使用额度、订阅费用和可用模型取决于你的 Gemini 网页版账号。

- **任务 / Deep Research** 适合需要多步检索的长任务。Gemini 可以规划搜索步骤、派出子智能体并汇总结果。提交后保存对话 ID，随时用 `status` 查看进度，或在 CLI 用 `wait` 等待完成。最终可导出 Markdown 和 Google Docs 链接（`doc_links`）。
- **对话 / Chat** 适合联网查证和连续追问。可选 Neon、Hydrogen 或 Carbon，并设置思考等级。建议在提问中明确要求列出来源，并核对原文。

支持中英文 Gemini 界面。是否搜索、派出子智能体、请求确认或生成文档由 Gemini 决定。

## 安装

需要 Chrome 和 Node.js 20.19.0 或更高版本。直接运行 TypeScript 源码测试请用 Node 24。

| 方式 | 命令 |
| --- | --- |
| 全局安装 | `npm install -g gemini-research` |
| 临时运行 | `npx -y gemini-research doctor` |
| 在源码根目录安装 | `npm ci && npm run build && npm link` |

**安装后先运行自检**。

```sh
gemini-research doctor
```

先看 `next_step`，再按 `issues[].user_action` 逐项处理。自检会检查 Node.js、可选配置、Chrome、扩展令牌、扩展连接和 Gemini 登录状态。本地配置、Chrome 或令牌检查失败时会跳过浏览器检查。CLI 将 JSON 写到标准输出，全部通过时退出码为 0，有问题时为 1。请勿把令牌粘贴到聊天中。

源码编译后也可直接运行 `node dist/cli.js doctor`。临时使用时，把下文示例中的命令名换成 `npx -y gemini-research` 即可。

### 连接 Chrome

1. 在日常使用的 Chrome 配置中登录 Gemini，并在同一配置下安装微软的 [Playwright Extension](https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm)。扩展需要支持后台连接，Chrome 需要支持 `--open-in-background`。保持 Chrome 运行。
2. 点击扩展图标，复制 `PLAYWRIGHT_MCP_EXTENSION_TOKEN` 的值。按下方命令创建目录，用本地编辑器将令牌单独保存为 UTF-8 纯文本文件 `extension-token`。不要加引号、变量名或文件扩展名。
3. 如果 Chrome 使用的配置目录不是 `Default`，初次连接前先设置 `profile_dir_name`。打开 `chrome://version` 查看个人资料路径，取最后一级目录名，例如 `Profile 1`。

macOS 或 Linux 用户可执行以下命令，在编辑器里粘贴令牌并保存。

```sh
mkdir -p ~/.config/gemini-research
nano ~/.config/gemini-research/extension-token
chmod 600 ~/.config/gemini-research/extension-token
```

Windows 用户可在 PowerShell 中执行以下命令，保存时保留原文件名。

```powershell
$dir = Join-Path $HOME '.config\gemini-research'
New-Item -ItemType Directory -Force -Path $dir
New-Item -ItemType File -Path (Join-Path $dir 'extension-token')
notepad.exe (Join-Path $dir 'extension-token')
```

再次运行 `gemini-research doctor`，确认顶层返回 `"ok": true`。运行 `gemini-research --help` 无需连接 Chrome。

## 第一次调研

```sh
gemini-research ask --mode research "比较几种电网储能技术，注明一手资料来源和发布日期。"
```

拿到对话 ID 后，命令就会返回，Gemini 可以继续执行任务。把下面的 `ID` 换成返回的 `conversation_id`。

```sh
ID=replace_with_conversation_id
gemini-research status "$ID"
gemini-research wait "$ID" --timeout 3600 --interval 15
gemini-research reply "$ID" --out report.md
```

需要快速查证时可用对话模式。

```sh
gemini-research ask --mode 对话 --model Carbon --thinking 中 "联网查询最新的电网储能数据，附原始数据链接。"
```

### 调研收尾

保存结果后，仅在确定无需保留临时对话时运行 `gemini-research delete "$ID"`。命令会自动点击确认，在 Gemini 中删除该对话。本地历史记录与导出文件会保留。全部工作结束后，运行 `gemini-research close` 关闭后台工作标签和进程，已保存的对话及其他 Chrome 标签不受影响。

## 安装 Agent Skill

Claude Code、Codex 和 Antigravity 等能使用终端的 Agent 可按 [SKILL.md](skills/gemini-research/SKILL.md) 的步骤提交一次提问、保存对话 ID，在后台运行 `gemini-research wait`，完成后导出并核对来源。

全局安装 CLI 后，将包内的 Skill 复制到对应的用户目录。Claude Code 使用 `~/.claude/skills/gemini-research/`，读取共享 Skill 的 Agent 使用 `~/.agents/skills/gemini-research/`。

```sh
src="$(npm root -g)/gemini-research/skills/gemini-research"
dest="$HOME/.agents/skills/gemini-research"
mkdir -p "$dest"
cp "$src/SKILL.md" "$dest/"
```

使用 Claude Code 时，复制前将目标改为 `dest="$HOME/.claude/skills/gemini-research"`。从源码根目录复制时，将来源改为 `src=skills/gemini-research`。

也可以运行 `npx skills add donghao95/gemini-research -g`，再选择目标 Agent 和 `gemini-research` Skill。CLI 需单独安装。

## CLI 命令

运行 `gemini-research <命令> --help` 查看语法。除另有说明外，命令输出 JSON。 `ask` 和 `send` 只接受一种输入方式，直接传入文本或用 `--file` 指定 UTF-8 文件。相对路径以运行命令时的工作目录为准。

| 接在 `gemini-research` 后的参数 | 用途与输出 |
| --- | --- |
| `doctor` | 自检环境和登录状态，查看 `checks`、`issues` 和 `next_step`。 |
| `ask [--mode task] [--model Neon] [--thinking high] "提问"` | 发起新对话。可用 `--file prompt.md` 代替文本。返回 `conversation_id`、`url`、`mode`、`model`、`thinking` 和 `sent_at`。 |
| `send <id> "追问"` | 在已有对话发送文字，也可用 `--file prompt.md`。返回对话 ID 和 `sent_at`。 |
| `status <id>` | 重新加载并返回 `conversation_id`、`state`、`progress`、`elapsed_s`、`has_reply` 和 `url`。耗时从本地记录的首次提问算起，无记录时为 null。 |
| `wait <id> [--timeout 1800] [--interval 15]` | 按秒轮询，输出最后一次取得的状态。退出码见下文。 |
| `reply <id> [--index -1] [--out report.md]` | 从 0 开始编号，负数从末尾倒数。默认将 Markdown 写到标准输出，含 `doc_links` 的 JSON 写到标准错误。指定 `--out report.md` 后生成正文和 `report.json`，输出路径及链接。 |
| `list [--limit 20]` | 读取侧栏已加载的最近对话 ID 和标题。 |
| `delete <conversation_id>` | 删除 Gemini 中的指定对话，确认删除完成后返回对话 ID 和 `deleted: true`。 |
| `close` | 关闭工作标签和后台进程，返回 `closed: true`。若已停止，返回 `closed: false` 和 `already_stopped: true`。 |
| `screenshot <id> --out page.png` | 保存对话可视区域的截图，返回路径。 |
| `probe [id]` | 检查定位器，可选保存最后一条回复的 HTML。 |

`task`（默认）、`research` 和 `任务` 都返回 `mode: "task"` 和 `thinking: null`。`chat` 和 `对话` 都返回 `mode: "chat"`。思考等级仅对对话生效，可用 `low` / `低`、`medium` / `中`、`high` / `高`（默认），返回英文值。模型名区分大小写，默认 `Neon`，另可选 `Hydrogen` 和 `Carbon`。

### 状态与等待

| 状态 | 含义与处理 |
| --- | --- |
| `running` | 仍在生成、最新一轮回复不完整、步骤未走完或子智能体尚未交回结果。继续轮询。 |
| `needs_input` | 出现确认卡。在 `progress` 查看问题和选项，去 Chrome 里手动选择。程序不会代为批准。文字追问可用 `send`。 |
| `done` | 最新回复有正文和复制按钮，未发现尚在进行的工作。可调用 `reply`。 |
| `failed` | 页面明确报错，或跳回新对话页且不在保存等待期内。只有在本地记录的提问发出后 `stall_seconds` 内，跳回新对话页才算运行中。 |

`wait` 立即查询一次，之后默认每 15 秒查询。至少两次读到 `done`、间隔达到 90 秒且中途未读到 `running`，才退出 **0**。`running` 会重置确认计时。`needs_input` 立即退出 **2**。失败或超时退出 **1**。默认总时限 1800 秒，包含确认时间。

缺少配置前提或未登录时立即失败。其他轮询错误逐次向标准错误输出 JSON，按原间隔继续。连续报错超过 `wait_error_tolerance_seconds` 或达到总时限即结束。查询成功后错误计时清零。超时前一次状态都没取得时输出 JSON 错误，有查询错误时附上最后一条。

## 配置

可选文件 `~/.config/gemini-research/config.json` 支持以下字段，时间单位均为秒。示例使用 macOS 默认值。

```json
{
  "profile_dir_name": "Default",
  "chrome_executable": "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "tab_group_name": "gemini-research",
  "connect_timeout": 30,
  "page_timeout": 30,
  "idle_seconds": 600,
  "stall_seconds": 120,
  "wait_interval": 15,
  "wait_timeout": 1800,
  "wait_error_tolerance_seconds": 1800,
  "done_confirm_seconds": 90
}
```

省略 `chrome_executable` 时自动按平台选择。

| 平台 | 默认 JSON 字符串 |
| --- | --- |
| macOS | `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"` |
| Windows | `"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"` |
| Linux | `"google-chrome"` |

首次浏览器操作会启动本地后台进程。即使安装包路径变化，同一用户的全局安装和 `npx` 也会共用该进程。进程启动时读取 Chrome 配置目录、扩展连接超时、页面操作超时和标签组名称。所有请求排队共用一个后台工作标签，每次重新加载对应对话以读取最新结果。空闲达到 `idle_seconds` 后进程退出并关闭工作标签。更改配置或令牌后，依次运行 `gemini-research close` 和 `gemini-research doctor` 检查新连接。每次启动 `wait` 时单独读取等待参数。

## 页面改版后的排查

1. 查看报错中的定位器名称和当前网址。分别用 `gemini-research probe` 和 `gemini-research probe <id>` 检查新对话页与已有对话页，对照匹配数、标签、无障碍名称和文字片段。菜单未打开或新对话还没有回复时，相应匹配数可能为零。
2. 提问失败时检查 `~/.config/gemini-research/runtime/diagnostics/*-ask.json` 和同名截图（若已保存）。等待对话 ID 超时时先用 `gemini-research list` 核对最近对话，避免重复发送。如果页面一直等不到模式选择器，直接在 Chrome 中核对控件名称。
3. 指定 ID 且已有回复时，`probe` 将最后一条回复保存为 `~/.config/gemini-research/runtime/fixtures/<id>.captured.html`，返回 `fixture_path`。在源码中更新 `src/selectors.ts`，再运行 `npm run check` 和 `npm test`。共享测试请用模拟样例。

## 隐私、服务条款与许可

本项目为非官方工具，不读取、不保存、不打印 Cookie。程序只操作自己在扩展标签组中新建的后台工作标签，并关闭扩展握手页，不接管其他标签。登录由 Chrome 管理，请妥善保管扩展令牌。每次成功提问会将首行文字、对话信息和网址追加到 `~/.config/gemini-research/history.jsonl`。截图、诊断、HTML 和导出文件可能包含隐私信息。请自行遵守相关平台服务条款及账号使用限制。

项目采用 [MIT 许可证](LICENSE)。感谢 Microsoft Playwright。`src/relay.ts` 的扩展握手与标签转发参考了 Playwright v1.65.1 的实现，保留其 [Apache-2.0 许可证](THIRD_PARTY_LICENSES/Playwright.txt)。
