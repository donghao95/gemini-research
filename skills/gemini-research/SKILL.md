---
name: gemini-research
description: Use Gemini Web through the gemini-research CLI for online research, multi-step investigation, and fact-checking with sources.
---

# Gemini research

Use the `gemini-research` CLI from a terminal-capable agent such as Claude Code, Codex, or Antigravity. Keep the conversation ID so you can resume the same research session.

## Pre-flight

If setup is uncertain or a command reports a setup, connection, or login error, run `gemini-research doctor`. Relay each `issues[].user_action` to the user. Never ask for or print the contents of `extension-token`.

## Prepare the request

Write the question and scope to a prompt file such as `prompt.md`. Adapt this template to the investigation.

> Investigate [question] for [scope and time period]. Use primary sources. For each key finding, give the supporting URL and publication or last update date. Distinguish evidence from inference. If a fact or date cannot be verified, write "not found" instead of guessing.

For task mode, append this instruction to reduce interactive browser-permission cards (`needs_input`).

> Use web search only; do not open or control a browser

Choose one command and save the returned `conversation_id` as `<id>`.

- For fast search-grounded Q&A or verification, run `gemini-research ask --file prompt.md --mode chat --model Neon --thinking high`. You can also use `--model Carbon`.
- For deep multi-step research, run `gemini-research ask --file prompt.md --mode task --model Neon`.

## Wait, verify, and clean up

Run `gemini-research wait <id> --timeout 1800` as a background job and keep its exit code.

| Exit | Next step |
| --- | --- |
| 0 | The reply is ready. Save it with `gemini-research reply <id> --out report.md`. |
| 2 | Relay the question and options from `progress`. Let the user choose in Chrome, then resume waiting on the same ID. |
| 1 | Check `gemini-research status <id>` and `gemini-research list` before retrying. If the conversation is still running, wait on the same ID. |

Read the saved reply. Verify key claims against the primary links when needed and flag any gaps. After saving the needed reply, delete temporary conversations created for this request with `gemini-research delete <id>` unless the user asked to keep them. When all work is finished, run `gemini-research close` to close the background tab group and stop the daemon.
