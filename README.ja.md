<img src="media/icon.png" width="96" alt="">

# Agent DingDingDong

[English](README.md) | [简体中文](README.zh-CN.md) | **日本語**

Agent DingDingDong（UI 上の表示名は Agent ディンディンドン）は、エージェント（Claude Code、OpenAI Codex、Cline、Roo Code）が 1 回の応答を終えたとき（「完了」）や、あなたの操作を待っていそうなとき（「操作待ち」：許可の確認、質問、プランの承認）に通知音を鳴らす VS Code 拡張機能です。

Claude Code（VS Code のパネルと CLI）、OpenAI Codex（VS Code 拡張機能、デスクトップアプリ、CLI）、Cline、Roo Code に対応しており、Windows、macOS、Linux で動作します。設定不要、実行時の依存ゼロです。どのエージェントの設定ファイルやフックファイルも**変更しません**（例：`~/.claude/settings.json`）。読み取るのはローカルのセッションファイルだけです。UI は English、简体中文、日本語に対応しています（VS Code の表示言語に従います）。

## 作った理由

VS Code 拡張機能では、`Notification` フックと `PermissionRequest` フックが発火しません。この問題は何度も報告されています。例：

- https://github.com/anthropics/claude-code/issues/59718
- https://github.com/anthropics/claude-code/issues/57230
- https://github.com/anthropics/claude-code/issues/31285

また、Claude Code には通知音が組み込まれていません（機能リクエスト：[#48654](https://github.com/anthropics/claude-code/issues/48654)、[#65242](https://github.com/anthropics/claude-code/issues/65242)）。そのため、フックを使う通知ツールでは、パネル上の許可確認を見逃してしまいます。

この拡張機能はフックを使わず、代わりにセッションの transcript を監視します。

## 仕組み

| エージェント | 読み取るファイル | 「完了」 | 「操作待ち」 |
| --- | --- | --- | --- |
| Claude Code | `~/.claude/projects/<project>/<session>.jsonl`（`CLAUDE_CONFIG_DIR` に対応） | ターンの終了 | ツール呼び出しに `waitingDelaySeconds` を過ぎても結果がない場合。質問・プラン承認はすぐに鳴らす |
| OpenAI Codex | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`（`CODEX_HOME` に対応） | `task_complete` | エスカレーション権限を要求したコマンドに `waitingDelaySeconds` を過ぎても結果がない場合（承認が Codex の自動レビュアーに回る場合や、承認ポリシーが `never` の場合は除く）。`request_user_input` はすぐに鳴らす |
| Cline（クラシック版 bundle）と Roo Code | `<VS Code globalStorage>/<extension id>/tasks/<task>/ui_messages.json` | `completion_result` | 承認や質問のプロンプトが表示されたとき（表示から約 1.5 秒後） |
| Cline 4.x SDK bundle | `~/.cline/data/sessions/<id>/<id>.json` | セッション状態が running → idle | 非対応（Cline は承認待ちをメモリ上に保持するため） |

- 古いイベント（30 秒より前のもの。履歴の再生など）は無視します。
- 以下は対象外です：サブエージェントの transcript（Claude Code の sidechain、Codex の subagent・auto-review スレッド）、およびヘッドレス / SDK 実行（Claude の entrypoint が `sdk-*`、`codex exec`）。ただし `includeHeadless` が有効な場合は対象になります。
- Claude Code で、承認ダイアログが表示されない権限モード（`bypassPermissions`、`dontAsk`、`auto`）では、時間のかかるツールを操作待ちとはみなしません。鳴るのは質問とプラン承認のみです。
- VS Code のウィンドウを複数開いている場合でも、各イベントで鳴るのは 1 回だけです。ウィンドウ同士が、OS の一時ディレクトリにあるアトミックなマーカーファイルでイベントを取り合います。

## 制限事項

- 操作待ちの通知はタイムアウトによるヒューリスティックです。Claude Code の `default` / `acceptEdits` モードでは、実行に時間のかかるコマンドで誤って鳴ることがあります。`waitingDelaySeconds` を大きくするか、そのツールを `waitingIgnoreTools` に追加してください。
- セッションファイルの形式は公開 API ではないため、どのエージェントのアップデートでも変わる可能性があります。
- Cline 4.x の新しい SDK bundle は「操作待ち」を通知できません。
- Kilo Code は非対応です（新バージョンではこれらのファイルを書き出さなくなったため）。
- GitHub Copilot Chat は非対応です（公開された信号がないため）。ただし VS Code 自体は、組み込みの設定 `chat.notifyWindowOnConfirmation` と `chat.notifyWindowOnResponseReceived` で通知できます。
- Windows：PowerShell の起動が必要なため、音が鳴り始めるまでに 1〜2 秒ほど遅れます。
- Linux：`paplay`（wav/ogg/flac）、または mp3 用の `ffplay` / `mpv` が必要です。`aplay` は最後に試します。
- プレーヤーが見つからない場合は、ステータスバーに短いメッセージが表示されます。

## インストール

- [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=blanchexxxxxx.agent-dingdingdong)：拡張機能ビューで「Agent DingDingDong」を検索するか、`code --install-extension blanchexxxxxx.agent-dingdingdong` を実行します。
- `.vsix` からインストールする場合：

```
code --install-extension agent-dingdingdong-<version>.vsix
```

VS Code 1.90 以降が必要です。この拡張機能は UI 側（`extensionKind: ui`）で動作するため、いま手元で操作しているマシンで音が鳴ります。

## 通知音のカスタマイズ

コマンドパレット：

- `Agent ディンディンドン: 「完了」の通知音を選ぶ…`
- `Agent ディンディンドン: 「操作待ち」の通知音を選ぶ…`
- `Agent ディンディンドン: 「完了」の通知音を試聴` / `Agent ディンディンドン: 「操作待ち」の通知音を試聴`
- `Agent ディンディンドン: デフォルトの通知音に戻す`
- `Agent ディンディンドン: ミュート / ミュート解除`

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
| `agentDingDingDong.enabled` | `true` | 通知音を鳴らす。 |
| `agentDingDingDong.volume` | `70` | 音量（0〜100）。 |
| `agentDingDingDong.agents` | `{ claude, codex, cline, roo: true }` | 通知を受け取るエージェント。個別に `false` にすると、そのエージェントは鳴らなくなります。 |
| `agentDingDingDong.doneSound` | `""` | エージェントが応答を終えたときに鳴らす音声ファイル。空欄＝内蔵のチャイム。「「完了」の通知音を選ぶ」コマンドで設定するのが簡単です。 |
| `agentDingDingDong.waitingSound` | `""` | エージェントがあなたを待っているとき（許可の確認・質問）に鳴らす音声ファイル。空欄＝内蔵の「ディンディンディン」。 |
| `agentDingDingDong.waitingAlert` | `true` | 応答の途中でエージェントがあなたを待っているときにも鳴らす。 |
| `agentDingDingDong.waitingDelaySeconds` | `8` | ツール呼び出しがこの秒数を過ぎても結果がない場合、「承認待ち」とみなします（最小 1）。Claude Code と Codex に適用されます。時間のかかるコマンドで誤って鳴る場合は大きくしてください。 |
| `agentDingDingDong.waitingIgnoreTools` | `Agent, Task, TaskOutput, Monitor, Read, Glob, Grep, TodoWrite, ToolSearch, Skill` | 許可を求めない（または正当に長時間実行される）ツール。これらは「操作待ち」の通知音を鳴らしません。 |
| `agentDingDingDong.waitingSkipModes` | `bypassPermissions, dontAsk, auto` | Claude Code が承認ダイアログを出さない権限モード。このモードでは時間のかかるツールを承認待ちと誤判定しません。質問（AskUserQuestion／プラン承認）は引き続き鳴ります。 |
| `agentDingDingDong.scope` | `all` | どのセッションで鳴らすか。`all`：このコンピューター上のすべての対話型セッションで鳴らします（VS Code ウィンドウを複数開いていても、1 つのイベントにつき 1 回だけ）。`thisWindow`：このウィンドウで開いているフォルダーで開始したセッションのみ鳴らします。 |
| `agentDingDingDong.onlyWhenUnfocused` | `false` | この VS Code ウィンドウがフォーカスされている間は鳴らさない。 |
| `agentDingDingDong.includeHeadless` | `false` | ヘッドレス／SDK 実行（`claude -p`、`codex exec`、スクリプト、CI）でも鳴らす。バックグラウンド処理でうるさくならないよう、既定ではオフ。 |

## 開発

```
npm test           # node --test, no dependencies
npm run sounds     # regenerate the synthesized default sounds
npm run package    # build the .vsix
```

## ライセンス

MIT。Anthropic、OpenAI、Cline とは提携していません。「Claude」「Codex」「Cline」は各所有者の商標です。
