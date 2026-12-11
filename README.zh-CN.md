<img src="media/icon.png" width="96" alt="">

# Agent DingDingDong

[English](README.md) | **简体中文** | [日本語](README.ja.md)

Agent DingDingDong（界面显示名：Agent 叮叮咚）是一个 VS Code 扩展：当智能体（Claude Code、OpenAI Codex、Cline 或 Roo Code）完成一轮回复（“完成”），或似乎在等你操作（“等你操作”：权限确认、提问、计划审批）时，会响一声提示音。

支持 Claude Code（VS Code 面板和 CLI）、OpenAI Codex（VS Code 扩展、桌面应用和 CLI）、Cline 与 Roo Code，可在 Windows、macOS 和 Linux 上使用。零配置，零运行时依赖。它**不会**修改任何智能体的配置或 hook 文件（例如 `~/.claude/settings.json`），只读取它们在本地的会话文件。界面提供 English、简体中文和日本語三种语言（跟随 VS Code 的显示语言）。

## 为什么要做这个扩展

在 VS Code 扩展中，`Notification` 和 `PermissionRequest` 这两个 hook 不会触发。这个问题已被多次报告，例如：

- https://github.com/anthropics/claude-code/issues/59718
- https://github.com/anthropics/claude-code/issues/57230
- https://github.com/anthropics/claude-code/issues/31285

Claude Code 也没有内置提示音（功能请求：[#48654](https://github.com/anthropics/claude-code/issues/48654)、[#65242](https://github.com/anthropics/claude-code/issues/65242)）。因此，基于 hook 的通知工具会漏掉面板中的权限确认。

本扩展不使用 hook，而是监视会话的 transcript 文件。

## 工作原理

| 智能体 | 读取的文件 | “完成” | “等你操作” |
| --- | --- | --- | --- |
| Claude Code | `~/.claude/projects/<project>/<session>.jsonl`（遵循 `CLAUDE_CONFIG_DIR`） | 一轮结束 | 工具调用超过 `waitingDelaySeconds` 仍无结果；提问 / 计划审批立即响铃 |
| OpenAI Codex | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`（遵循 `CODEX_HOME`） | `task_complete` | 请求提升权限的命令超过 `waitingDelaySeconds` 仍无结果（审批交给 Codex 自动审查器时，或审批策略为 `never` 时不响）；`request_user_input` 立即响铃 |
| Cline（经典 bundle）和 Roo Code | `<VS Code globalStorage>/<extension id>/tasks/<task>/ui_messages.json` | `completion_result` | 任何审批 / 提问提示（出现后约 1.5 秒） |
| Cline 4.x SDK bundle | `~/.cline/data/sessions/<id>/<id>.json` | 会话状态由 running 变为 idle | 不支持（Cline 把待审批项保存在内存中） |

- 过期的事件（早于 30 秒，例如历史记录回放）会被忽略。
- 以下情况会被跳过：子代理的 transcript（Claude Code 的 sidechain；Codex 的 subagent 和 auto-review 线程），以及无界面 / SDK 运行（Claude 的 entrypoint 为 `sdk-*`；`codex exec`），除非开启了 `includeHeadless`。
- 在 Claude Code 中，从不弹出权限确认的权限模式（`bypassPermissions`、`dontAsk`、`auto`）下，运行慢的工具不会被视为在等你。只有提问和计划审批会响铃。
- 同时打开多个 VS Code 窗口时，每个事件只响一次：各窗口通过系统临时目录中的原子标记文件来认领事件。

## 限制

- “等你操作”提示音基于超时的启发式判断。在 Claude Code 的 `default` / `acceptEdits` 模式下，长时间运行的命令可能会误响。可以调大 `waitingDelaySeconds`，或把该工具加入 `waitingIgnoreTools`。
- 会话文件格式不是公开 API，任一智能体更新后都可能变化。
- Cline 4.x 的新 SDK bundle 无法发出“等你操作”信号。
- 不支持 Kilo Code（其新版本不再写入这些文件）。
- 不支持 GitHub Copilot Chat（没有公开的信号）。但 VS Code 自身可以通过内置设置 `chat.notifyWindowOnConfirmation` 和 `chat.notifyWindowOnResponseReceived` 发出通知。
- Windows：由于需要启动 PowerShell，声音会晚约 1–2 秒才开始播放。
- Linux：需要 `paplay`（wav/ogg/flac），或用于 mp3 的 `ffplay` / `mpv`。`aplay` 最后才会尝试。
- 如果找不到播放器，状态栏会显示一条简短提示。

## 安装

- [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=blanchexxxxxx.agent-dingdingdong)：在扩展视图中搜索 “Agent DingDingDong”，或运行 `code --install-extension blanchexxxxxx.agent-dingdingdong`。
- 从 `.vsix` 安装：

```
code --install-extension agent-dingdingdong-<version>.vsix
```

需要 VS Code 1.90 或更高版本。扩展运行在 UI 端（`extensionKind: ui`），因此声音会在你当前所坐的这台机器上播放。

## 自定义提示音

命令面板：

- `Agent 叮叮咚: 选择「完成」提示音…`
- `Agent 叮叮咚: 选择「等你操作」提示音…`
- `Agent 叮叮咚: 试听「完成」提示音` / `Agent 叮叮咚: 试听「等你操作」提示音`
- `Agent 叮叮咚: 恢复默认提示音`
- `Agent 叮叮咚: 静音 / 取消静音`

所选文件会被复制到扩展自己的存储目录中，因此移动或删除原文件不会影响使用。超过 5 MB 的文件会被拒绝，请使用较短的音频片段。

支持的格式取决于操作系统的播放器：

| 操作系统 | 格式 |
| --- | --- |
| Windows | wav、mp3、wma（若装有相应编解码器，也支持 m4a/aac） |
| macOS | wav、mp3、m4a、aiff |
| Linux | 通过 `paplay` 播放 wav、ogg、flac；通过 `ffplay` / `mpv` 播放 mp3 等 |

播放时长上限为 10 秒。

## 设置

| 设置项 | 默认值 | 说明 |
| --- | --- | --- |
| `agentDingDingDong.enabled` | `true` | 播放提示音。 |
| `agentDingDingDong.volume` | `70` | 音量，0–100。 |
| `agentDingDingDong.agents` | `{ claude, codex, cline, roo: true }` | 为哪些智能体响铃。把某个设为 `false` 即可让它静音。 |
| `agentDingDingDong.doneSound` | `""` | 智能体完成一轮回复时播放的音频文件。留空 = 内置提示音。用“选择「完成」提示音”命令设置最方便。 |
| `agentDingDingDong.waitingSound` | `""` | 智能体似乎在等你（权限确认、提问）时播放的音频文件。留空 = 内置“叮叮叮”。 |
| `agentDingDingDong.waitingAlert` | `true` | 回复过程中智能体似乎在等你时也响铃。 |
| `agentDingDingDong.waitingDelaySeconds` | `8` | 工具调用超过这么多秒仍无结果，就视为“在等你批准”（最小为 1）。适用于 Claude Code 和 Codex。长时间运行的命令误响时调大它。 |
| `agentDingDingDong.waitingIgnoreTools` | `Agent, Task, TaskOutput, Monitor, Read, Glob, Grep, TodoWrite, ToolSearch, Skill` | 从不请求权限（或本来就会跑很久）的工具，它们不会触发“等你操作”提示音。 |
| `agentDingDingDong.waitingSkipModes` | `bypassPermissions, dontAsk, auto` | Claude Code 不会弹出权限确认的权限模式；在这些模式下，慢的工具不会被误判为在等你。提问（AskUserQuestion / 计划审批）仍会响。 |
| `agentDingDingDong.scope` | `all` | 为哪些会话响铃。`all`：这台电脑上所有交互式会话都响（开多个 VS Code 窗口时，每个事件也只响一次）。`thisWindow`：只为在本窗口打开的文件夹里启动的会话响铃。 |
| `agentDingDingDong.onlyWhenUnfocused` | `false` | 本 VS Code 窗口处于前台时不响。 |
| `agentDingDingDong.includeHeadless` | `false` | 无界面 / SDK 运行（`claude -p`、`codex exec`、脚本、CI）也响铃。默认关闭，免得后台任务吵到你。 |

## 开发

```
npm test           # node --test, no dependencies
npm run sounds     # regenerate the synthesized default sounds
npm run package    # build the .vsix
```

## 许可证

MIT。与 Anthropic、OpenAI 或 Cline 无关联。“Claude”“Codex”和“Cline”是各自所有者的商标。
