# prompt-history

Claude Code 右侧停靠一个输入历史面板，列出你每一轮发给 Claude 的输入；点一条，对话就滚回那轮输入的位置。

## 安装

```bash
/plugin install prompt-history --marketplace yizhishang/prompt-history
```

提示 `Add marketplace?` 时按 `y`，再选安装范围（scope）。

## 它做什么

- 每次你按 Enter 提交消息（终端输入，或 Remote Control 手机端），面板记下原文、时间和它所在的会话。
- 面板只列**当前对话**的输入，按时间倒序，最新在上；按日期分组，日期行显示当天条数，每条只显示时分。同一对话隔了几天再打开（`/resume` 等），往日记录仍在；即使 Claude Code 续接时换了会话 id，也按消息 uuid 认回旧会话里的记录。别的对话的记录不显示，也不能点过去。
- 默认展开最近 3 天（今天及前 2 天）的记录；更早的日期折叠成一行 `▸ 更早 · N 条（M 天）`，点一下展开，再点收起。每次进入会话/换会话都回到默认折叠。
- 只记你自己的输入：插件注入的提醒、后台任务通知、其他 agent 的消息都不进历史。
- 记录存在插件自己的 store 里，最多 400 条；`/clear`、`/resume`、`/branch` 换会话后自动换成新会话的历史。

## 停在终端右侧

会话一开始（默认显示时）用 `$.ui.open({ id, title, columns: 34 })` 打开一个停靠面板，从窗口顶端铺到底部，宽度 34 列（引擎上限是终端宽度的 45%，下限 24 列）。列表放在 `overflowY="scroll"` 的盒子里，滚轮和上下键都能翻。

之所以不用浮动小面板：`BesidePrompt` 的浮动层高度预算只有 `floatRows`（实测 8 行）、且以输入框为锚点往上数，**到不了窗口顶部**；更要命的是那个单元格只允许放 `Box`/`Text`/`Client`，放不了按钮，行点击只能走 `Client` 的 `ui.message`，引擎把它的来源记成 `client`（"on nobody's behalf"），滚动 transcript 一律 `deny: not person-initiated`——点下去只会把文字回显到输入框。停靠面板里的行是真按钮，按下算人的操作，才能真的滚动定位。

## 点一条会怎样

1. 滚到那条输入（`$.ui.scroll({ to: { requestId: <行 id> }, block: 'center' })`）。
2. 定位不了（早期记录没存行 id）：把这轮输入填回输入框，并弹提示说明。

## 操作

- 点击一行：跳转。
- 点击「更早」开关：展开 / 收起超过最近 3 天的记录。
- 滚轮 / 上下键：翻历史。
- `/prompt-history`：显示 / 隐藏面板，只动当前会话。
- `/prompt-history on` / `/prompt-history off`：设默认值，下个会话生效。
- 面板右上角的 `✕`：关闭面板，本会话不再自动弹回；用 `/prompt-history` 可再打开。

面板**默认隐藏**，要它自己开，用 `/prompt-history on` 设成默认显示。

## 限制

- 终端窄于 144 列时，面板打开但不显示；`/prompt-history` 会告诉你原因。
- 只显示当前对话的输入；同一项目的其他对话也不显示。
