# pi-look

把 Pi 的启动页精简成一行式信息块：左边一个 π 标记，右边三行——程序名与版本、当前模型与服务商、当前目录。默认不再列出 `[Context] [Skills] [Prompts] [Extensions]`、模型清单和按键提示；只有真的出问题（模型目录读不到、当前服务商没配凭据）才在下面补一行 `⚠` 警告。

```
▀▀█   Pi v1.8.0
█▀ █  DeepSeek V4.1 Flash · OpenCode Go
      C:\Users\35145
```

左边沿用 Pi 自带的彩色小标（珊瑚色 + 蓝色底 + 黄色的 `▀▀█ / █▀ █`，颜色取 `getTerminalColorMode()` 与 `rgbColor`，和内置头完全一致），右边三行分别是名称+版本、模型+服务商、当前目录。

## 安装

就在 `~/.pi/agent/extensions/pi-look/`，Pi 自动发现，无需登记。`pi update` 不会动扩展。

## 行为

| 项目 | 说明 |
| --- | --- |
| 第一行 | `Pi v<版本>`，版本读 `~/.pi/agent/install/current-version` |
| 第二行 | 当前模型的显示名 + 服务商显示名（来自 `ctx.modelRegistry`） |
| 第三行 | 当前目录，家目录收缩成 `~` |
| 警告 | 仅在 `modelRegistry.getError()` 有值、或当前模型的服务商未配置凭据时出现 |
| 宽度 | 窄终端里右侧文字按 `truncateToWidth` 截断，logo 保持完整 |

模型切换（`/model`、Ctrl+P）后通过 `model_select` 事件重新渲染。

## 依赖的设置

`~/.pi/agent/settings.json` 需要 `"quietStartup": "header"`（安装时已写入，备份 `settings.json.bak.20261209-look`）：

- `shouldShowStartupDetails()` 在 `quietStartup !== false` 时返回 false，于是 Pi 不再渲染 `[Context]/[Skills]/[Prompts]/[Extensions]` 资源清单和「模型范围：…」通知；
- `shouldShowStartupHeader()` 在 `quietStartup !== true` 时仍为 true，所以 header 位置还在，正好被本插件接管。

去掉这一项就会退回 Pi 的完整启动清单。

## 已知限制

- 只替换 `headerContainer` 里的 header 组件；那两条清单本身是 Pi 按设置渲染的，必须靠 `quietStartup: "header"` 关掉，扩展 API 无法单独移除。
- 扩展/skill 加载失败的告警由 Pi 自己打印在工作区（不受本插件影响），本插件只在能拿到的数据（模型目录错误、凭据缺失）上补 `⚠`。
