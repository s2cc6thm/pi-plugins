# pi-quota

在 Pi 页脚模型行的正下方、右对齐显示当前模型的额度用量：OpenCode Go 的 5 小时 / 每周 / 每月滚动窗口，或 DeepSeek 账户余额。

```
C:\temp
0.0%/1.0M                          (opencode-go) deepseek-v4.1-flash • high
             OpenCode Go · 5h 15% ⏳3m · 7d 28% ⏳4d 16h · 30d 81% ⏳9d
```

数字含义：平台名 + 窗口标签 + 已用百分比 + 距重置的剩余时间（`⏳`）。百分比颜色：<80% 绿色，≥80% 黄色，≥90% 或已被限流红色。余额高于 1 元绿色，≤1 元黄色，为 0 或账户不可用红色。

## 安装与卸载

扩展目录已被 Pi 自动发现，无需在 `settings.json` 登记：

- 安装：把 `pi-quota/` 放到 `~/.pi/agent/extensions/pi-quota/`（当前位置）。
- 卸载：删除该目录。
- 只在某次启动时启用：`pi -e ~/.pi/agent/extensions/pi-quota/index.ts`。

API Key 直接复用 Pi 的 provider 凭据（`ctx.modelRegistry.getApiKeyForProvider`），不在扩展里保存任何密钥。支持 `models.json` 里自定义的 `baseUrl`，因此走代理或自建网关同样可用。

## 数据来源

| Provider | 端点 | 认证 | 展示内容 |
| --- | --- | --- | --- |
| `opencode-go` | `GET {baseUrl}/usage` | `Authorization: Bearer <Go API Key>` | `usage.rolling / weekly / monthly` 的 `percent`、`status`、`resetsAt` |
| `deepseek` | `GET <baseUrl 去掉 /v1>/user/balance` | `Authorization: Bearer <DeepSeek Key>` | `balance_infos`（优先 CNY）的 `total_balance`、`granted_balance`、`topped_up_balance`、`is_available` |

其它 provider 不查询、不显示，页脚保持原样。OpenCode Go 的 Zen 余额目前没有公开接口（`/zen/v1/balance` 等均 404），因此该 provider 只显示订阅窗口；需要余额时用 `deepseek` 这类按量计费的服务商。

## 刷新策略

- `session_start` / 模型切换：立即查询（强制）。
- 每轮回答结束：查询，但 60 秒 TTL 内不重复请求。
- 网络失败：保留上一次成功的数据，行首加 `!` 表示可能过期；从未成功过则显示 `OC Go 额度不可用 /quota`。
- 请求带 8 秒超时，全部 fire-and-forget，不阻塞回答流。

## 命令

`/quota`：强制刷新并弹出带边框的详情面板，包含每个窗口的已用 / 剩余百分比、重置剩余时间、限流状态、余额拆分、数据更新时间；`esc`、`enter`、`q` 关闭。

## 设计说明

- 页脚行通过 `ctx.ui.setFooter()` 替换内置页脚实现：Pi 的布局顺序是「编辑器 → 组件 → 页脚」，页脚是最后一行，只有替换页脚才能把内容画在模型行下方。
- `src/footer.ts` 复刻了内置页脚的两行（目录、↑↓/R/W/CH/费用/上下文、模型与思考档位、`setStatus()` 状态行），并追加右对齐的额度行。已知差异：内置页脚的「(auto)」自动压缩标记和虚拟模型路由后缀（`→ xxx`）没有复刻，因为扩展拿不到这两项状态。
- 额度行按宽度降级：完整信息 → 去掉重置倒计时 → 只保留最紧张窗口 → 整行隐藏，不会截断出半截乱码。
- `src/quota.ts` 只依赖 `fetch`，测试可注入假 fetch 和假时钟；`src/render.ts` 不引用 Pi 运行时，便于单元测试。

## 验证

```bash
cd ~/.pi/agent/extensions/pi-quota
node --test "test/*.test.ts"
```

覆盖端点拼接、上游 JSON 解析、HTTP/超时错误映射、TTL 与并发防护、过期数据保留、宽度降级、颜色阈值与详情行。交互渲染通过真实 Pi 会话核对（`PI_TUI_WRITE_LOG` 抓取页脚帧）。

## 参考

- `v587d/pi-ocgo-usage`：OpenCode Go 的使用端点与窗口语义（旧版本需要浏览器 cookie，现在 API Key 直连 `/zen/go/v1/usage` 即可）。
- `satas20/pi-usage-bar`、`J3pf/piQuota`、`ReStranger/pi-usage-core`：Pi 页脚/状态行的额度展示思路。
