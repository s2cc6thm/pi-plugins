# pi-btw · 在会话旁边问一句

**一条 `/btw` 命令，把「关于这次会话的问题」送到侧信道上：可以连续追问，答案永远不进主对话。**

> A read-only side channel for pi. A side chat that never enters the conversation.

![btw 浮层](btw-assets/overlay.png)

## 它解决什么问题

长会话里总会出现这类问题：刚才那个报错到底是什么意思、你为什么改了这个参数、这条路由是谁调用的。正常做法是再发一条消息去问，代价是问题、答案，以及模型可能顺手触发的工具调用，全部留在上下文里。往后每一轮都要为它们付 token，prompt 缓存也要重写一次。

`/btw` 把这类问答挪到一个只读侧信道：

- 模型拿到当前会话的**副本**，看不到工具、文件系统、shell；
- 回答流式渲染在一个浮层里，可以追问，随手滚、随手关；
- 关闭后主会话、上下文、缓存都和提问前一样，侧信道的问答单独存在自己的历史里。

## 用法

```text
/btw 这个项目为什么用 vite 而不是 webpack？
/btw                                   # 打开空面板再输入，可以连续追问
```

`alt+/` 是同一个东西的快捷键，适合手上没离开键盘的时候。

面板里：

| 按键 / 操作 | 行为 |
| --- | --- |
| `enter` | 发送当前问题；回答中再按会等这一轮结束 |
| `esc` / `ctrl+c` | 关闭面板，未完成的请求一并中止 |
| `↑` `↓` | 正文逐行滚动 |
| `PgUp` `PgDn` | 正文整页滚动 |
| `ctrl+home` / `ctrl+end` | 跳到开头 / 回到跟随末尾 |
| 鼠标滚轮 | 滚正文，不会穿透去滚主会话 |
| 拖动标题行 | 移动面板位置 |
| `/clear` | 清空这个面板的问答和历史文件 |

面板宽度取 `min(96, 终端列数 - 2)`，正文区高度是终端行数减去边框、标题、输入框和提示行（4 到 22 行），高度固定，流式输出时不会跳。

## 多轮与历史

- 追问时，面板里之前的问答会作为上下文一起发给模型，所以「那它为什么要这样」这类指代能接上；主会话仍然一行都不多。
- 问答保存在 `~/.pi/agent/btw/<sessionId>.json`，每轮结束或出错时写一次。关掉面板再打开、甚至重启 pi 用 `--session` 续上同一会话，历史都会自动恢复。
- 历史按 session 隔离：换一个会话就是新的面板。
- `/clear` 删除当前会话的历史文件；写盘失败只在面板底部提示 `history not saved: ...`，不影响问答。

## 安装

单文件扩展，塞进 pi 的扩展目录即可：

```bash
mkdir -p ~/.pi/agent/extensions
cp btw.ts ~/.pi/agent/extensions/
```

Windows 放到 `%USERPROFILE%\.pi\agent\extensions\btw.ts`。然后重启 pi，或在会话里 `/reload`。

不需要 `npm install`，`@earendil-works/pi-*` 这些依赖由 pi 本体提供。

## 一次请求里到底有什么

![请求流程](btw-assets/flow.png)

| 字段 | 值 | 原因 |
| --- | --- | --- |
| system | 固定的只读提示 | 明确告诉模型没有工具、文件、shell，不能声称查过东西；并说明历史问答属于同一个侧信道对话 |
| messages | 当前会话（含 compaction 摘要）+ 本面板之前的问答 + 这一次的问题 | 问题要基于真实上下文回答，追问要能接上前面的话 |
| maxTokens | 1500 | 侧信道问答，一屏之内够用 |
| sessionId | 每次一个新的 `uuidv7()` | opencode 系 provider 只在带 `x-opencode-session` 头时接受请求，这个头由 `sessionId` 决定；用一次性 ID 就不把侧信道问答挂到真实会话的服务端状态上 |
| cacheRetention | `none` | 不复用主会话的 prompt 缓存，也不因这次请求改写它 |
| disableContinuation | `true` | 不让服务端把这次请求续写成对话 |

请求走完之后，浮层只负责显示。`/btw` 不写入任何会话记录，也不会把答案喂回主对话。

## 什么时候不该用它

![和直接提问的对比](btw-assets/compare.png)

- 需要模型接着动手（改文件、跑命令、查文档）：直接发消息。
- 问到的东西要影响后续实现：写进对话，否则下一轮模型不知道。
- 想跨会话翻旧账：历史按 sessionId 存，不会跟着你换会话。

## 限制与已知行为

- 只在 TUI 模式下工作，`-p` / `--mode rpc` 下命令不可用，会给出提示。
- 必须已经选中模型，否则同样只提示不弹窗。
- 鼠标事件只在全屏渲染器里存在（`tuiMode: "fullscreen"`，也就是新版的默认滚动模式）；常规模式下滚轮和拖动不可用，键盘滚动照常。
- 历史是明文 JSON，内容来自会话本身；共用机器时注意 `~/.pi/agent/btw/` 的权限。
- 如果 provider 不接受没有 session 头的请求（opencode / opencode-go），必须保留 `sessionId: uuidv7()` 那一行，否则会直接返回 `MissingSessionID`。

## 许可

MIT
