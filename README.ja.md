<img src="media/icon.png" width="96" alt="">

# Agent DingDingDing

[English](README.md) | [简体中文](README.zh-CN.md) | **日本語**

Agent DingDingDing（UI 上の表示名は Agent ディンディンディン）は、Claude Code が 1 回の応答を終えたとき（「完了」）や、あなたの操作を待っていそうなとき（「操作待ち」：許可の確認、`AskUserQuestion`、プランの承認）に通知音を鳴らす VS Code 拡張機能です。

VS Code 標準の Claude Code パネルと、ターミナルの CLI の両方に対応しており、Windows、macOS、Linux で動作します。設定不要、実行時の依存ゼロです。`~/.claude/settings.json` は**変更しません**。UI は English、简体中文、日本語に対応しています（VS Code の表示言語に従います）。

## 作った理由

VS Code 拡張機能では、`Notification` フックと `PermissionRequest` フックが発火しません。この問題は何度も報告されています。例：

- https://github.com/anthropics/claude-code/issues/59718
- https://github.com/anthropics/claude-code/issues/57230
- https://github.com/anthropics/claude-code/issues/31285

また、Claude Code には通知音が組み込まれていません（機能リクエスト：[#48654](https://github.com/anthropics/claude-code/issues/48654)、[#65242](https://github.com/anthropics/claude-code/issues/65242)）。そのため、フックを使う通知ツールでは、パネル上の許可確認を見逃してしまいます。

この拡張機能はフックを使わず、代わりにセッションの transcript を監視します。

## 仕組み

- `~/.claude/projects/<project>/<session>.jsonl` にある Claude Code の transcript を追跡します（`CLAUDE_CONFIG_DIR` に対応）。
- `stop_reason: end_turn` を持つ assistant メッセージを**完了**とみなします。古い行（30 秒より前のもの。履歴の再生など）は無視します。
- `tool_use` に対して N 秒経っても `tool_result` がない場合は**操作待ち**とみなします。これはヒューリスティックです（「制限事項」を参照）。`AskUserQuestion` と `ExitPlanMode` はすぐに鳴らします。
- サブエージェント（sidechain）の transcript と、ヘッドレス / SDK セッション（entrypoint が `sdk-*`）は対象外です。ただし `includeHeadless` が有効な場合は対象になります。
- 承認ダイアログが表示されない権限モード（`bypassPermissions`、`dontAsk`、`auto`）では、時間のかかるツールを操作待ちとはみなしません。鳴るのは質問とプラン承認のみです。
- VS Code のウィンドウを複数開いている場合でも、各イベントで鳴るのは 1 回だけです。ウィンドウ同士が、OS の一時ディレクトリにあるアトミックなマーカーファイルでイベントを取り合います。

## 制限事項

- 操作待ちの通知はタイムアウトによるヒューリスティックです。`default` / `acceptEdits` モードでは、実行に時間のかかるコマンドで誤って鳴ることがあります。`waitingDelaySeconds` を大きくするか、そのツールを `waitingIgnoreTools` に追加してください。
- transcript の形式は公開 API ではないため、Claude Code のアップデートで変わる可能性があります。
- Windows：PowerShell の起動が必要なため、音が鳴り始めるまでに 1〜2 秒ほど遅れます。
- Linux：`paplay`（wav/ogg/flac）、または mp3 用の `ffplay` / `mpv` が必要です。`aplay` は最後に試します。
- プレーヤーが見つからない場合は、ステータスバーに短いメッセージが表示されます。

## インストール

- [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=blanchexxxxxx.agent-dingdingding)：拡張機能ビューで「Agent DingDingDing」を検索するか、`code --install-extension blanchexxxxxx.agent-dingdingding` を実行します。
- `.vsix` からインストールする場合：

```
code --install-extension agent-dingdingding-<version>.vsix
```

VS Code 1.90 以降が必要です。この拡張機能は UI 側（`extensionKind: ui`）で動作するため、いま手元で操作しているマシンで音が鳴ります。

## 通知音のカスタマイズ

コマンドパレット：

- `Agent ディンディンディン: 「完了」の通知音を選ぶ…`
- `Agent ディンディンディン: 「操作待ち」の通知音を選ぶ…`
- `Agent ディンディンディン: 「完了」の通知音を試聴` / `Agent ディンディンディン: 「操作待ち」の通知音を試聴`
- `Agent ディンディンディン: デフォルトの通知音に戻す`
- `Agent ディンディンディン: ミュート / ミュート解除`

選んだファイルは拡張機能のストレージにコピーされるため、元のファイルを移動または削除しても問題ありません。5 MB を超えるファイルは受け付けません。短いクリップを使ってください。

対応フォーマットは OS のプレーヤーによって異なります。

| OS | フォーマット |
| --- | --- |
| Windows | wav、mp3、wma（コーデックがあれば m4a/aac も可） |
| macOS | wav、mp3、m4a、aiff |
| Linux | `paplay` で wav、ogg、flac。`ffplay` / `mpv` で mp3 など |

再生は最大 10 秒で打ち切られます。

## 設定

| 設定 | デフォルト | 説明 |
| --- | --- | --- |
| `agentDingDingDing.enabled` | `true` | 通知音を鳴らす。 |
| `agentDingDingDing.volume` | `70` | 音量（0〜100）。 |
| `agentDingDingDing.doneSound` | `""` | Claude が応答を終えたときに鳴らす音声ファイル。空欄＝内蔵のチャイム。「「完了」の通知音を選ぶ」コマンドで設定するのが簡単です。 |
| `agentDingDingDing.waitingSound` | `""` | Claude があなたを待っているとき（許可の確認・質問）に鳴らす音声ファイル。空欄＝内蔵の「ディンディンディン」。 |
| `agentDingDingDing.waitingAlert` | `true` | 応答の途中で Claude があなたを待っているときにも鳴らす。 |
| `agentDingDingDing.waitingDelaySeconds` | `8` | ツール呼び出しがこの秒数を過ぎても結果がない場合、「承認待ち」とみなします（最小 1）。時間のかかるコマンドで誤って鳴る場合は大きくしてください。 |
| `agentDingDingDing.waitingIgnoreTools` | `Agent, Task, TaskOutput, Monitor, Read, Glob, Grep, TodoWrite, ToolSearch, Skill` | 許可を求めない（または正当に長時間実行される）ツール。これらは「操作待ち」の通知音を鳴らしません。 |
| `agentDingDingDing.waitingSkipModes` | `bypassPermissions, dontAsk, auto` | Claude Code が承認ダイアログを出さない権限モード。このモードでは時間のかかるツールを承認待ちと誤判定しません。質問（AskUserQuestion／プラン承認）は引き続き鳴ります。 |
| `agentDingDingDing.scope` | `all` | どのセッションで鳴らすか。`all`：このコンピューター上のすべての対話型 Claude Code セッションで鳴らします（VS Code ウィンドウを複数開いていても、1 つのイベントにつき 1 回だけ）。`thisWindow`：このウィンドウで開いているフォルダーで開始したセッションのみ鳴らします。 |
| `agentDingDingDing.onlyWhenUnfocused` | `false` | この VS Code ウィンドウがフォーカスされている間は鳴らさない。 |
| `agentDingDingDing.includeHeadless` | `false` | ヘッドレス／SDK 実行（`claude -p`、スクリプト、CI）でも鳴らす。バックグラウンド処理でうるさくならないよう、既定ではオフ。 |

## 開発

```
npm test           # node --test, no dependencies
npm run sounds     # regenerate the synthesized default sounds
npm run package    # build the .vsix
```

## ライセンス

MIT。Anthropic とは提携していません。「Claude」は Anthropic の商標です。
