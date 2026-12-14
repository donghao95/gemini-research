# gemini-research

English · [简体中文](README.zh-CN.md)

Run [Gemini Web](https://gemini.google.com/app) with the CLI or the bundled [Agent Skill](skills/gemini-research/SKILL.md) through your signed-in Chrome profile. The Playwright Extension opens a background tab. There is no Gemini API key or per-call API fee. Your existing Gemini Web plan, usage limits and model availability apply.

- **Task / Deep Research** lets Gemini plan a multi-step search and delegate work to subagents. Start a job, keep its conversation ID, check progress with `status` or use the CLI's `wait`, then export Markdown and Google Docs links (`doc_links`).
- **Chat** is useful for search-grounded investigation and follow-up questions. Choose Neon, Hydrogen or Carbon and a thinking level. Ask for sources and verify them.

The selectors support English and Chinese Gemini interfaces. Gemini decides when to search, delegate, request confirmation or generate a document.

## Install

Use Chrome and Node.js 20.19.0 or later. Use Node 24 for the TypeScript source tests.

| Method | Command |
| --- | --- |
| Global | `npm install -g gemini-research` |
| Run once | `npx -y gemini-research doctor` |
| From a source checkout | `npm ci && npm run build && npm link` |

**Run this first after installation**.

```sh
gemini-research doctor
```

Start with `next_step` and follow each `issues[].user_action`. The report checks Node.js, optional configuration, Chrome, the extension token, the extension connection and Gemini sign-in. Missing local prerequisites skip the browser checks. The CLI prints JSON to stdout and exits with 0 on success or 1 if any check fails. Never paste the token into a chat.

After building from source, run `node dist/cli.js doctor`. For one-off use, replace `gemini-research` with `npx -y gemini-research` in the examples.

### Connect Chrome

1. Open Gemini in your usual Chrome profile and sign in. Install Microsoft's [Playwright Extension](https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm) in the same profile. Use versions that support background connections and Chrome's `--open-in-background` option. Keep Chrome running.
2. Open the extension popup and copy the value of `PLAYWRIGHT_MCP_EXTENSION_TOKEN`. Create the directory below, then use a local editor to save just the token in `extension-token` as plain UTF-8 text. Omit quotes, variable names and filename extensions.
3. If you use a profile other than `Default`, set `profile_dir_name` before connecting. Use the final directory name in the profile path shown at `chrome://version`, such as `Profile 1`.

On macOS or Linux, run these commands and paste the token into the editor.

```sh
mkdir -p ~/.config/gemini-research
nano ~/.config/gemini-research/extension-token
chmod 600 ~/.config/gemini-research/extension-token
```

On Windows, use PowerShell. Keep the filename exactly as shown when saving.

```powershell
$dir = Join-Path $HOME '.config\gemini-research'
New-Item -ItemType Directory -Force -Path $dir
New-Item -ItemType File -Path (Join-Path $dir 'extension-token')
notepad.exe (Join-Path $dir 'extension-token')
```

Run `gemini-research doctor` again and look for `"ok": true`. `gemini-research --help` works without opening Chrome.

## First research session

```sh
gemini-research ask --mode research "Compare grid storage technologies. Cite primary sources and dates."
```

Copy the returned `conversation_id` into `ID`. The first command returns once the conversation has an ID. Gemini can keep working after the command exits.

```sh
ID=replace_with_conversation_id
gemini-research status "$ID"
gemini-research wait "$ID" --timeout 3600 --interval 15
gemini-research reply "$ID" --out report.md
```

For a shorter investigation, try Chat.

```sh
gemini-research ask --mode chat --model Carbon --thinking medium "Search for the latest grid storage figures and link to the data."
```

### Finish a session

Once you have saved the results, use `gemini-research delete "$ID"` only if you want to remove that conversation from Gemini. The command confirms deletion in the UI for you. Local history and exported files remain. Run `gemini-research close` after all work finishes to close the background tab and stop the daemon. This keeps saved conversations and leaves other Chrome tabs open.

## Install the Agent Skill

Agents with terminal access, including Claude Code, Codex and Antigravity, can follow [SKILL.md](skills/gemini-research/SKILL.md) to submit a question once, keep the conversation ID, run `gemini-research wait` in the background and verify the sources in the exported reply.

After installing the CLI globally, copy the bundled Skill into your agent's user directory. Use `~/.claude/skills/gemini-research/` for Claude Code or `~/.agents/skills/gemini-research/` for agents that read shared skills.

```sh
src="$(npm root -g)/gemini-research/skills/gemini-research"
dest="$HOME/.agents/skills/gemini-research"
mkdir -p "$dest"
cp "$src/SKILL.md" "$dest/"
```

For Claude Code, set `dest="$HOME/.claude/skills/gemini-research"` before copying. From a source checkout, set `src=skills/gemini-research` instead.

Alternatively, run `npx skills add donghao95/gemini-research -g`, then select your agent and the `gemini-research` Skill. Install the CLI separately.

## CLI reference

Run `gemini-research <command> --help` for syntax. Commands print JSON unless noted below. For `ask` and `send`, provide either text or a UTF-8 file via `--file`. Relative paths start in the current working directory.

| Arguments after `gemini-research` | Behavior |
| --- | --- |
| `doctor` | Check setup and sign-in. Read `checks`, `issues` and `next_step`. |
| `ask [--mode task] [--model Neon] [--thinking high] "prompt"` | Start a conversation. Use `--file prompt.md` in place of text. Returns `conversation_id`, `url`, `mode`, `model`, `thinking` and `sent_at`. |
| `send <id> "follow-up"` | Send text or `--file prompt.md` to an existing conversation. Returns the ID and `sent_at`. |
| `status <id>` | Reload and return `conversation_id`, `state`, `progress`, `elapsed_s`, `has_reply` and `url`. Elapsed time starts at the locally recorded ask and is null without one. |
| `wait <id> [--timeout 1800] [--interval 15]` | Poll status in seconds and print the last observed status. See exit codes below. |
| `reply <id> [--index -1] [--out report.md]` | Zero-based index, negative from the end. By default Markdown goes to stdout and JSON with `doc_links` to stderr. With `--out report.md`, write Markdown and `report.json`, then print the path and links. |
| `list [--limit 20]` | Read recent IDs and titles currently loaded in the sidebar. |
| `delete <conversation_id>` | Delete the conversation in Gemini and return its ID and `deleted: true` after verification. |
| `close` | Stop the daemon and close its work tab. Returns `closed: true`, or `closed: false` and `already_stopped: true` if already stopped. |
| `screenshot <id> --out page.png` | Save the conversation viewport and return its path. |
| `probe [id]` | Inspect selectors and optionally capture the last response HTML. |

`task` (default), `research` and `任务` return `mode: "task"` and `thinking: null`. `chat` and `对话` return `mode: "chat"`. Chat accepts `low` / `低`, `medium` / `中` or `high` / `高` (default) and returns the English value. Model names are case-sensitive. The default is `Neon`. The other options are `Hydrogen` and `Carbon`.

### Status and waiting

| State | Interpretation and action |
| --- | --- |
| `running` | Generation is active, the latest turn lacks a complete reply, or steps or subagents are pending. Keep polling. |
| `needs_input` | A confirmation card is visible. Read the question and options in `progress` and choose in Chrome. The tool never approves a card for you. Use `send` for text follow-ups. |
| `done` | The latest response has a body and Copy button, with no outstanding work detected. Fetch it with `reply`. |
| `failed` | The page reports an error or redirects to a new chat outside the save window. A redirect counts as running only during `stall_seconds` after a recorded ask. |

`wait` polls immediately, then every 15 seconds by default. Exit **0** requires two or more `done` observations spanning at least 90 seconds, with no intervening `running` observation. A `running` result resets confirmation. `needs_input` exits **2** immediately. Failure or timeout exits **1**. The default 1,800-second deadline includes confirmation.

Setup errors stop the command immediately. Other poll errors go to stderr as JSON. Polling continues at the configured interval until consecutive errors exceed `wait_error_tolerance_seconds` or the deadline expires. A successful poll clears the error timer. A timeout before any status returns a JSON error with the last polling error if available.

## Configuration

The optional file `~/.config/gemini-research/config.json` accepts the following keys. Times are in seconds. The example uses macOS defaults.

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

Omit `chrome_executable` for automatic platform selection.

| Platform | Default JSON string |
| --- | --- |
| macOS | `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"` |
| Windows | `"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"` |
| Linux | `"google-chrome"` |

The first browser operation starts a local daemon. Global installs and `npx` runs under the same user share this daemon, even when the package location changes. It reads the profile, extension connection timeout, page timeout and tab group settings at startup. One background work tab handles requests in order and reloads each conversation to see fresh results. The daemon closes its tab after `idle_seconds` of inactivity. After changing settings or the token, run `gemini-research close` and then `gemini-research doctor` to check the new connection. Each `wait` reads its own timing settings when launched.

## Troubleshooting UI changes

1. Check the selector name and URL in the error. Run `gemini-research probe` on the new chat page and `gemini-research probe <id>` on a conversation. Compare counts, tags, ARIA labels and text previews. Closed menus and empty chats can legitimately have zero matches.
2. For failed asks, inspect `~/.config/gemini-research/runtime/diagnostics/*-ask.json` and the corresponding PNG if captured. If the ID timed out, check `gemini-research list` before sending again. If the page never reaches the mode picker, inspect the visible labels in Chrome.
3. With an ID and a response, `probe` saves `~/.config/gemini-research/runtime/fixtures/<id>.captured.html` and returns `fixture_path`. Update `src/selectors.ts` in a source checkout, then run `npm run check` and `npm test`. Use synthetic examples for shared tests.

## Privacy, terms and licensing

This unofficial project does not read, store or print cookies. It operates only the background work tab it creates in the extension group and closes the extension's handshake page. It leaves your other tabs alone. Chrome handles sign-in. Protect the extension token. Successful asks append the first prompt line, conversation metadata and URL to `~/.config/gemini-research/history.jsonl`. Screenshots, diagnostics, HTML captures and exported replies may contain private information. You are responsible for following the applicable platform terms and account limits.

Released under the [MIT License](LICENSE). Thanks to Microsoft Playwright. `src/relay.ts` adapts the extension handshake and tab forwarding from Playwright v1.65.1 under [Apache-2.0](THIRD_PARTY_LICENSES/Playwright.txt).
