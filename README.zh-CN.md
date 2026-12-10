<img src="media/icon.png" width="96" alt="">

# Agent DingDingDing

[English](README.md) | **简体中文** | [日本語](README.ja.md)

Agent DingDingDing（界面显示名：Agent 叮叮叮）是一个 VS Code 扩展：当 Claude Code 完成一轮回复（“完成”），或似乎在等你操作（“等你操作”：权限确认、`AskUserQuestion`、计划审批）时，会响一声提示音。

支持 VS Code 中原生的 Claude Code 面板，也支持终端里的 CLI，可在 Windows、macOS 和 Linux 上使用。零配置，零运行时依赖。它**不会**修改 `~/.claude/settings.json`。界面提供 English、简体中文和日本語三种语言（跟随 VS Code 的显示语言）。

## 为什么要做这个扩展

在 VS Code 扩展中，`Notification` 和 `PermissionRequest` 这两个 hook 不会触发。这个问题已被多次报告，例如：

- https://github.com/anthropics/claude-code/issues/59718
- https://github.com/anthropics/claude-code/issues/57230
- https://github.com/anthropics/claude-code/issues/31285

Claude Code 也没有内置提示音（功能请求：[#48654](https://github.com/anthropics/claude-code/issues/48654)、[#65242](https://github.com/anthropics/claude-code/issues/65242)）。因此，基于 hook 的通知工具会漏掉面板中的权限确认。

本扩展不使用 hook，而是监视会话的 transcript 文件。

## 工作原理

- 它会跟踪读取 `~/.claude/projects/<project>/<session>.jsonl` 中的 Claude Code transcript（遵循 `CLAUDE_CONFIG_DIR`）。
- 带有 `stop_reason: end_turn` 的 assistant 消息表示**完成**。过期的行（早于 30 秒，例如历史记录回放）会被忽略。
- 某个 `tool_use` 在 N 秒后仍没有 `tool_result`，表示**等你操作**。这是一种启发式判断（见“限制”）。`AskUserQuestion` 和 `ExitPlanMode` 会立即响铃。
- 以下情况会被跳过：子代理（sidechain）的 transcript，以及无界面 / SDK 会话（entrypoint 为 `sdk-*`），除非开启了 `includeHeadless`。
- 在从不弹出权限确认的权限模式（`bypassPermissions`、`dontAsk`、`auto`）下，运行慢的工具不会被视为在等你。只有提问和计划审批会响铃。
- 同时打开多个 VS Code 窗口时，每个事件只响一次：各窗口通过系统临时目录中的原子标记文件来认领事件。

## 限制

- “等你操作”提示音基于超时的启发式判断。在 `default` / `acceptEdits` 模式下，长时间运行的命令可能会误响。可以调大 `waitingDelaySeconds`，或把该工具加入 `waitingIgnoreTools`。
- transcript 格式不是公开 API，Claude Code 更新后可能会变化。
- Windows：由于需要启动 PowerShell，声音会晚约 1–2 秒才开始播放。
- Linux：需要 `paplay`（wav/ogg/flac），或用于 mp3 的 `ffplay` / `mpv`。`aplay` 最后才会尝试。
- 如果找不到播放器，状态栏会显示一条简短提示。

## 安装

- [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=blanchexxxxxx.agent-dingdingding)：在扩展视图中搜索 “Agent DingDingDing”，或运行 `code --install-extension blanchexxxxxx.agent-dingdingding`。
- 从 `.vsix` 安装：

```
code --install-extension agent-dingdingding-<version>.vsix
```

需要 VS Code 1.90 或更高版本。扩展运行在 UI 端（`extensionKind: ui`），因此声音会在你当前所坐的这台机器上播放。

## 自定义提示音

命令面板：

- `Agent 叮叮叮: 选择「完成」提示音…`
- `Agent 叮叮叮: 选择「等你操作」提示音…`
- `Agent 叮叮叮: 试听「完成」提示音` / `Agent 叮叮叮: 试听「等你操作」提示音`
- `Agent 叮叮叮: 恢复默认提示音`
- `Agent 叮叮叮: 静音 / 取消静音`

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
| `agentDingDingDing.enabled` | `true` | 播放提示音。 |
| `agentDingDingDing.volume` | `70` | 音量，0–100。 |
| `agentDingDingDing.doneSound` | `""` | Claude 完成一轮回复时播放的音频文件。留空 = 内置提示音。用“选择「完成」提示音”命令设置最方便。 |
| `agentDingDingDing.waitingSound` | `""` | Claude 似乎在等你（权限确认、提问）时播放的音频文件。留空 = 内置“叮叮叮”。 |
| `agentDingDingDing.waitingAlert` | `true` | 回复过程中 Claude 似乎在等你时也响铃。 |
| `agentDingDingDing.waitingDelaySeconds` | `8` | 工具调用超过这么多秒仍无结果，就视为“在等你批准”（最小为 1）。长时间运行的命令误响时调大它。 |
| `agentDingDingDing.waitingIgnoreTools` | `Agent, Task, TaskOutput, Monitor, Read, Glob, Grep, TodoWrite, ToolSearch, Skill` | 从不请求权限（或本来就会跑很久）的工具，它们不会触发“等你操作”提示音。 |
| `agentDingDingDing.waitingSkipModes` | `bypassPermissions, dontAsk, auto` | Claude Code 不会弹出权限确认的权限模式；在这些模式下，慢的工具不会被误判为在等你。提问（AskUserQuestion / 计划审批）仍会响。 |
| `agentDingDingDing.scope` | `all` | 为哪些会话响铃。`all`：这台电脑上所有交互式 Claude Code 会话都响（开多个 VS Code 窗口时，每个事件也只响一次）。`thisWindow`：只为在本窗口打开的文件夹里启动的会话响铃。 |
| `agentDingDingDing.onlyWhenUnfocused` | `false` | 本 VS Code 窗口处于前台时不响。 |
| `agentDingDingDing.includeHeadless` | `false` | 无界面 / SDK 运行（`claude -p`、脚本、CI）也响铃。默认关闭，免得后台任务吵到你。 |

## 开发

```
npm test           # node --test, no dependencies
npm run sounds     # regenerate the synthesized default sounds
npm run package    # build the .vsix
```

## 许可证

MIT。与 Anthropic 无关联。“Claude”是 Anthropic 的商标。
