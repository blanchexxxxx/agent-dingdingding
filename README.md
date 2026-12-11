<img src="media/icon.png" width="96" alt="">

# Agent DingDingDong

**English** | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

A VS Code extension that rings when an agent (Claude Code, OpenAI Codex, Cline or Roo Code) finishes a turn ("done") or seems to be waiting for you ("waiting": permission prompt, question, plan approval).

Works with Claude Code (the VS Code panel and the CLI), OpenAI Codex (VS Code extension, desktop app and CLI), Cline and Roo Code, on Windows, macOS and Linux. Zero config, zero runtime dependencies. It never modifies any agent's config or hook files (for example `~/.claude/settings.json`); it only reads their local session files. The UI is available in English, 简体中文 and 日本語 (follows your VS Code display language).

## Why it exists

In the VS Code extension, the `Notification` and `PermissionRequest` hooks don't fire. This has been reported many times, for example:

- https://github.com/anthropics/claude-code/issues/59718
- https://github.com/anthropics/claude-code/issues/57230
- https://github.com/anthropics/claude-code/issues/31285

There is also no built-in sound (feature requests: [#48654](https://github.com/anthropics/claude-code/issues/48654), [#65242](https://github.com/anthropics/claude-code/issues/65242)). So hook-based notifiers miss approval prompts in the panel.

This extension doesn't use hooks. It watches the session transcripts instead.

## How it works

| Agent | Files it reads | "done" | "waiting" |
| --- | --- | --- | --- |
| Claude Code | `~/.claude/projects/<project>/<session>.jsonl` (respects `CLAUDE_CONFIG_DIR`) | end of turn | tool call with no result after `waitingDelaySeconds`; questions / plan approval right away |
| OpenAI Codex | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` (respects `CODEX_HOME`) | `task_complete` | a command that asked for escalated permissions and has no result after `waitingDelaySeconds` (not when approvals go to Codex's auto-reviewer, or approval policy is `never`); `request_user_input` right away |
| Cline (classic bundle) and Roo Code | `<VS Code globalStorage>/<extension id>/tasks/<task>/ui_messages.json` | `completion_result` | any approval / question prompt (about 1.5 s after it appears) |
| Cline 4.x SDK bundle | `~/.cline/data/sessions/<id>/<id>.json` | session status running → idle | not available (Cline keeps pending approvals in memory) |

- Stale events (older than 30 s, e.g. history replay) are ignored.
- Skipped: subagent transcripts (Claude Code sidechains; Codex subagent and auto-review threads), and headless / SDK runs (Claude entrypoint `sdk-*`, `codex exec`) unless `includeHeadless` is on.
- In Claude Code permission modes that never show approval prompts (`bypassPermissions`, `dontAsk`, `auto`), slow tools are not treated as waiting. Only questions and plan approval ring.
- With several VS Code windows open, each event rings once: windows claim it through an atomic marker file in the OS temp dir.

## Limitations

- The waiting alert is a timeout heuristic. In Claude Code's `default` / `acceptEdits` mode, a long-running command can ring falsely. Raise `waitingDelaySeconds` or add the tool to `waitingIgnoreTools`.
- The session file formats are not public APIs and may change in any agent's update.
- Cline 4.x's new SDK bundle cannot signal "waiting".
- Kilo Code is not supported (its new version no longer writes these files).
- GitHub Copilot Chat is not supported (no public signal). VS Code itself can notify via the built-in settings `chat.notifyWindowOnConfirmation` and `chat.notifyWindowOnResponseReceived`.
- Windows: sound starts about 1-2 s late because PowerShell has to start.
- Linux: needs `paplay` (wav/ogg/flac) or `ffplay` / `mpv` for mp3. `aplay` is tried last.
- If no player is found, a short message appears in the status bar.

## Install

- [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=blanchexxxxxx.agent-dingdingdong): search "Agent DingDingDong" in the Extensions view, or run `code --install-extension blanchexxxxxx.agent-dingdingdong`.
- From a `.vsix`:

```
code --install-extension agent-dingdingdong-<version>.vsix
```

Requires VS Code 1.90 or newer. The extension runs on the UI side (`extensionKind: ui`), so it plays sound on the machine you are sitting at.

## Custom sounds

Command Palette:

- `Agent DingDingDong: Choose "done" sound…`
- `Agent DingDingDong: Choose "waiting for you" sound…`
- `Agent DingDingDong: Preview "done" sound` / `Preview "waiting for you" sound`
- `Agent DingDingDong: Restore default sounds`
- `Agent DingDingDong: Mute / unmute`

The chosen file is copied into the extension's storage, so moving or deleting the original does not break it. Files over 5 MB are rejected; use a short clip.

Formats depend on the OS player:

| OS | Formats |
| --- | --- |
| Windows | wav, mp3, wma (m4a/aac if the codec is present) |
| macOS | wav, mp3, m4a, aiff |
| Linux | wav, ogg, flac via `paplay`; mp3 etc. via `ffplay` / `mpv` |

Playback is capped at 10 seconds.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `agentDingDingDong.enabled` | `true` | Play sounds. |
| `agentDingDingDong.volume` | `70` | Volume, 0-100. |
| `agentDingDingDong.agents` | `{ claude, codex, cline, roo: true }` | Which agents to listen to. Set one to `false` to silence it. |
| `agentDingDingDong.doneSound` | `""` | Audio file for "done". Empty = built-in chime. |
| `agentDingDingDong.waitingSound` | `""` | Audio file for "waiting". Empty = built-in ding-ding-ding. |
| `agentDingDingDong.waitingAlert` | `true` | Also ring when an agent seems to be waiting mid-turn. |
| `agentDingDingDong.waitingDelaySeconds` | `8` | A tool call with no result after this many seconds counts as waiting for approval (min 1). Applies to Claude Code and Codex. |
| `agentDingDingDong.waitingIgnoreTools` | `Agent, Task, TaskOutput, Monitor, Read, Glob, Grep, TodoWrite, ToolSearch, Skill` | Tools that never trigger the waiting sound. |
| `agentDingDingDong.waitingSkipModes` | `bypassPermissions, dontAsk, auto` | Permission modes in which slow tools are never treated as waiting. Questions still ring. |
| `agentDingDingDong.scope` | `all` | `all`: every interactive session on this computer. `thisWindow`: only sessions started in a folder open in this window. |
| `agentDingDingDong.onlyWhenUnfocused` | `false` | Stay quiet while this VS Code window has focus. |
| `agentDingDingDong.includeHeadless` | `false` | Also ring for headless / SDK runs (`claude -p`, `codex exec`, scripts, CI). |

## Development

```
npm test           # node --test, no dependencies
npm run sounds     # regenerate the synthesized default sounds
npm run package    # build the .vsix
```

## License

MIT. Not affiliated with Anthropic, OpenAI or Cline. Claude, Codex and Cline are trademarks of their respective owners.
