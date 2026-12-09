# 给 pi 写了四个插件：汉化、启动页、额度、侧信道问答

用 pi 的时间久了，界面上的小毛病会一直硌人：英文界面里夹着看不太懂的状态行、启动页每次都刷一屏资源清单、额度快用完了才在报错里发现、想追问一句又不想把问答塞进上下文。这四件事我各写了一个插件，都放在同一个仓库，零第三方运行时依赖，只用 pi 自己的 API 和 Node 内置模块。

仓库：<https://github.com/s2cc6thm/pi-plugins>

| 插件 | 干什么 | 命令 |
| --- | --- | --- |
| `pi-cn` | 界面汉化，447 条词库，中英文随时切换 | `/cn`、`/language` |
| `pi-look` | 启动页精简成三行信息，保留彩色 logo | — |
| `pi-quota` | 页脚显示当前模型的额度与余额 | `/quota` |
| `btw` | 就当前会话追问，答案不进主对话 | `/btw` |

## pi-cn：把界面换成中文

汉化的做法和常见的「替换安装目录里的字符串」不一样：改动发生在 Node 的模块加载钩子里，pi 的代码从磁盘读进内存、还没执行时把文案换成中文，**磁盘上一个字节都不改**。

```
pi
 └─ NODE_OPTIONS=--import=…/loader/register.mjs
      └─ module.register(load hook)
           └─ 只处理 pi-coding-agent/dist/** 的模块源码 → 按词库替换字符串字面量
```

这样升级 pi 不会留下半中英混排的残局，关掉钩子立刻回到原版英文，也不会出现「插件已经删了、安装包还停在被改过」的状态。

词库 447 条，覆盖设置页全部 35 项标签与说明、斜杠命令描述、快捷键说明、页脚统计、各类选择器底部提示。几个细节：

- 只替换**完整的字符串字面量**，模板字面量里的 `${...}` 原样保留（包括带三元表达式的复杂插值）；
- 支持 `after` 上下文限定，例如 `{"source":"label","zh":"标签","after":"label:"}` 只替换 `label:"label"`，不会误伤会话树里 `entry.type === "label"` 这种判别值；
- 禁止翻译模型可见文本（工具 schema、工具描述、摘要提示词），`data/blocked.json` 里显式列出不译项；
- 译文只用中文，不做「English（中文）」双语并列——终端是定宽渲染，行宽翻倍就会被截断。

`/cn` 看状态（命中率、未命中清单、宽度检查），`/language` 切换中英文：写配置后自动重启并 `--session` 续上当前会话，1～2 秒完成。

第三方扩展里，`@juicesharp/rpiv-todo` 这类自带 i18n 接口但没有装 SDK 的包，用一个自实现的 shim 接管，译文同样放在本插件里，不改它的源码。

## pi-look：启动页只留必要信息

```
▀▀█   Pi v1.8.0
█▀ █  DeepSeek V4.1 Flash · OpenCode Go
      C:\Users\35145
```

左边是 pi 原本的彩色小标（珊瑚色 + 蓝底 + 黄色，颜色走终端色深，不硬编码 ANSI），右边三行：名称与版本、当前模型与服务商、当前目录。资源清单、模型范围、按键提示都不再占屏。

只有真的出问题才多一行 `⚠`：模型目录读取失败，或者当前服务商没配凭据。

需要 `settings.json` 里写 `"quietStartup": "header"`：它让 pi 不再渲染 `[Context]/[Skills]/[Prompts]/[Extensions]` 清单和「模型范围」通知，同时保留 header 位置交给插件接管。

## pi-quota：额度写进页脚

```
↑1.6M ↓195k 缓存28M 命中99.2% 上下文 33.2%/1.0M （自动）   deepseek-v4.1-flash • 高
        OpenCode Go · 5h 14% ⏳4h · 7d 28% ⏳4d · 30d 80% ⏳9d
```

右对齐显示在模型行下方，颜色按阈值走：<80% 绿、≥80% 黄、≥90% 或已限流红。数据来源：

- OpenCode Go：`GET /zen/go/v1/usage`，返回滚动（5h）/ 周 / 月三个窗口；
- DeepSeek 直连：`GET /user/balance`，显示账户余额。

`/quota` 打开详情面板：每个窗口的已用 / 剩余百分比、重置倒计时、限流状态、余额拆分、数据更新时间。刷新有 60 秒 TTL，失败保留上一次数据并加 `!` 标记，不会阻塞对话。

## btw：侧信道问答

`/btw` 把「关于这次会话的问题」送到侧信道：可以连续追问，答案流式渲染在浮层里，**永远不进主对话**，历史和主会话分开保存。问「刚才那个 400 是哪个头没带」「这个参数从哪传进来的」这类问题，不会再占用后续每一轮的 token，也不会重写 prompt 缓存。

## 安装

```bash
git clone https://github.com/s2cc6thm/pi-plugins.git
pi install ./pi-plugins/pi-cn
pi install ./pi-plugins/pi-look
pi install ./pi-plugins/pi-quota
pi install ./pi-plugins/btw/btw.ts   # 或 pi install ./pi-plugins/btw.ts
```

`pi install` 写的是**本地路径声明**（不复制文件），改完代码重启 pi 即生效；这样 `pi list` 和第三方面板也能看到它们，而不是散落在 `extensions/` 里只被加载、不被登记。

两个前置条件：

1. `pi-cn/tools/install-launcher.mjs` 会往 `~/.pi/agent/bin/pi`、`pi.cmd`、`pi.ps1` 注入一段带标记的环境变量块（`--import` 钩子 + `NODE_PATH`），幂等执行，`pi update` 覆盖后能自愈，也可以 `/cn install` 手动修复；
2. `pi-look` 需要 `"quietStartup": "header"`，想恢复完整启动清单把它改回 `false` 即可。

## 一点取舍

- **不写安装目录**：汉化、启动页、页脚全部走运行期，升级或卸载都不留残渣；
- **不依赖第三方包**：四个插件的运行时依赖为零，第三方扩展的中文走自实现 shim；
- **可回退**：不启动钩子就是原版 pi，删掉 `packages` 声明就是没装过。

仓库里还带测试：`pi-cn` 17 项、`pi-quota` 31 项，三个扩展 `tsc --strict` 通过。

---

仓库：<https://github.com/s2cc6thm/pi-plugins>
