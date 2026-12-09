# pi-plugins

给 [Pi](https://pi.dev/) 用的四个自写扩展，全部零第三方运行时依赖（只用 Pi 自己的 API 和 Node 内置模块）。

| 插件 | 作用 | 命令 |
| --- | --- | --- |
| [`pi-cn`](pi-cn/README.md) | 界面汉化：运行期内存替换 Pi 的英文文案，词库 447 条；`/language` 切中英文（自动重启续会话） | `/cn` · `/language` |
| [`pi-look`](pi-look/README.md) | 启动页美化：保留彩色 logo，右侧三行（名称+版本 / 模型+服务商 / 当前目录），只有真出问题才显示 `⚠` | — |
| [`pi-quota`](pi-quota/README.md) | 页脚额度：OpenCode Go 的 5h/周/月窗口、DeepSeek 余额，右对齐显示在模型行下方 | `/quota` |
| [`btw`](btw.md) | 侧信道问答：`/btw` 就当前会话追问，答案不进主对话，历史单独保存 | `/btw` |

## 介绍文章

<https://blog.sixone.top/pi-plugins>

## 安装

```bash
pi install ~/work/pi-plugins/pi-cn
pi install ~/work/pi-plugins/pi-look
pi install ~/work/pi-plugins/pi-quota
pi install ~/work/pi-plugins/btw.ts
```

安装的是**本地路径声明**（写进 `~/.pi/agent/settings.json` 的 `packages`，不复制文件），所以改完代码重启 Pi 即生效，`pi list` 和第三方面板（如 CC Switch 的 pi 插件列表）也能看到它们。

## 两个前置条件

1. **pi-cn 的 loader 需要注入 Node 启动参数**。`pi-cn/tools/install-launcher.mjs` 会往 `~/.pi/agent/bin/pi`、`pi.cmd`、`pi.ps1` 注入一段带 `>>> pi-cn >>>` 标记的环境变量块（`--import` 钩子 + `NODE_PATH`），每次 Pi 启动都会幂等重跑，`pi update` 覆盖后能自愈。也可以用 `/cn install` 手动修复。
2. **pi-look 需要 `"quietStartup": "header"`**（写进 `~/.pi/agent/settings.json`）。它让 Pi 不再渲染 `[Context]/[Skills]/[Prompts]/[Extensions]` 资源清单和「模型范围」通知，同时保留 header 位置交给 pi-look 接管。想恢复完整启动清单，把这项改回 `false` 即可。

## 开发

```bash
cd pi-cn && node --test "test/*.test.mjs"      # 17 项
cd pi-quota && node --test "test/*.test.ts"    # 31 项
```

三个 `index.ts` 都可以用 `tsc --strict --noEmit` 做类型检查（`@earendil-works/*` 的类型来自 Pi 安装目录）。

## License

MIT © 2026 SixOne
