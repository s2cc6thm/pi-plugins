# pi-cn

Pi 界面中文化。自包含、零依赖、不写安装目录：用 Node 的模块加载钩子在**内存里**把 Pi 本体（`@earendil-works/pi-coding-agent/dist`）的英文文案换成中文，磁盘上的文件一个字节都不改。

```
$ pi-cn
escape 中断 · ctrl+c/ctrl+d 清空/退出 · / 命令 · ! 运行命令 · ctrl+o 更多
Pi 能解释自身功能并查阅自己的文档。可以问它如何使用或扩展 Pi。
```

## 为什么不改文件

旧的汉化方案（`pi-cn`）直接改写 `install/releases/<ver>/.../chunk-*.js` 和第三方扩展的 `.ts` 源码：Pi 一升级 chunk 哈希变了就静默失效、残留中英混排、卸载后磁盘还停在改过的状态。这里改成启动期转换：

```
pi-cn
  └─ NODE_OPTIONS=--import=.../loader/register.mjs
       └─ module.register(hooks.mjs)          Node 官方 loader hooks
            └─ load() 拿到 pi 的 dist 模块源码 → 按词库替换字符串字面量 → 返回新源码
```

- 不联网、无第三方依赖，只用 Node 内置 `node:module` / `node:fs`。
- 只处理 `@earendil-works/pi-coding-agent/dist/`，其它包（包括第三方扩展）一律不碰。
- `pi` 原样启动时仍是英文；关掉钩子立刻回到英文，没有任何残留。

## 启动

```bash
pi-cn                 # 中文界面
pi-cn -c              # 参数和 pi 完全一致
PI_CN=off pi-cn      # 临时关闭
```

**普通 `pi` 也已经自动汉化**：安装器会给 `~/.pi/agent/bin/pi`、`pi.cmd`、`pi.ps1` 注入一段带标记的环境变量块（`--import` 钩子 + `NODE_PATH` shim），所以无论从 Git Bash、cmd、PowerShell 还是别的启动器运行 `pi`，都会走我们的 loader。块内先判断 `loader/register.mjs` 是否存在，插件删了也不会影响 pi 启动。

`pi update` 可能覆盖这几个启动器；`pi-cn` 每次启动都会自动重新注入（幂等），也可以手动 `/cn install` 或 `node tools/install-launcher.mjs` 修复，`/cn` 状态页会显示「启动器钩子：已注入 / 未注入」。

安装后的位置：

| 路径 | 作用 |
| --- | --- |
| `~/.pi/agent/bin/pi-cn` | 启动器（在 PATH 上），设置 `NODE_OPTIONS` / `NODE_PATH` / `PI_CN_HOME` 后 exec `pi` |
| `~/work/pi-plugins/pi-cn/` | 插件本体（Pi 自动发现，`/cn` 命令在这里注册） |
| `~/.bashrc` | `alias pi='pi-cn'`，让交互式 shell 里直接敲 `pi` 就是中文；`~/.bash_profile` 负责在登录 shell 里加载它 |

删除 `~/.bashrc` 里那行 alias（或整行注释掉）即恢复英文 `pi`；`PI_CN=off` 也能临时关闭。临时配置写在 `~/.pi/agent/pi-cn.json`（`/cn off` 生成 `{"enabled": false}`），运行记录写在 `~/.pi/agent/pi-cn-stats.json`。

## /language：随时切换中英文

```
/language
  中文
  English（原始界面）
```

选中后写入 `~/.pi/agent/pi-cn.json` 的 `locale`，并**自动重启 pi 保留当前会话**（用 `--session` 续上原会话文件），界面立刻变成所选语言。切换是「重启生效」而不是「热替换」——Pi 的文案在模块加载时就固化了，热替换做不到；自动重启是能做到的最快方式，通常 1～2 秒。

`/cn on` / `/cn off` 是同一机制的快捷方式。命令行也可直接指定：`PI_CN=off pi-cn` 临时英文。

## /cn

| 命令 | 作用 |
| --- | --- |
| `/cn` | 状态：是否已启用、词条数、本次命中率、耗时、未命中条数 |
| `/cn missing` | 未命中的英文原文（Pi 升级改了文案时看这里） |
| `/cn check` | 宽度检查：译文显示宽度超过原文的词条，附超出列数 |
| `/cn on` / `/cn off` | 切换中文 / 英文并自动重启 |

`/cn` 只读诊断数据，不改任何文件（`on`/`off`/`install` 除外）。弹出的面板带边框（`╭─╮ … ╰─╯`），不再像直接嵌进界面。

## 第三方扩展

装不了钩子的地方（Pi 用 jiti 加载扩展，绕过 Node loader），走扩展自己的 i18n 接口：`shims/@juicesharp/rpiv-i18n/` 是我们自己实现的最小 SDK（不依赖上游包），`scope(namespace)` 返回 `(key, fallback)`，译文来自本插件 `data/packages/<namespace>.json`。`bin/pi-cn` 把它加进 `NODE_PATH`，于是 `@juicesharp/rpiv-todo` 这类"有 i18n 但没有装 SDK"的扩展会直接用我们的中文：

```
/todos → 暂无任务。可以让 agent 添加一些！
```

新增一个包的汉化：把 `{ key: 中文 }` 写进 `data/packages/<namespace>.json`（namespace 里的 `/` 换成 `__`），无需改第三方源码。

## 词库

`data/strings.zh.json`：`{ source: 英文原文, zh: 中文 }`。

规则（`test/map.test.mjs` 强制）：

- **单语**：只写中文，不写 `English（中文）` 那种双语并列，避免行宽翻倍被截断。
- **整字面量匹配**：只替换完整的字符串字面量，不做子串替换；引号类型、转义、`${...}` 插值原样保留。
- **可限定上下文**：条目可带 `after`（例如 `{"source":"label","zh":"标签","after":"label:"}`），只有字面量紧跟在 `label:` 之后才替换，避免误译 `entry.type === "label"` 这类判别值。
- **禁止译模型可见文本**：`data/blocked.json` 记录不允许翻译的原文（例如摘要提示词），harvest 会跳过。工具 schema、工具结果、system prompt 这类文本不进入词库。
- **宽度预算**：`/cn check` 列出译文比原文宽的词条（中文占 2 列），单行标签建议改短。

## Pi 升级后

```bash
# 1. 从新的安装包重新收集候选译文对（需要一个"英文原文"来源）
node tools/harvest.mjs <被旧方案改过的 chunk.js> data/strings.zh.json

# 2. 补译 / 删掉不该译的条目（blocked.json），跑测试
node --test "test/*.test.mjs"

# 3. 用 pi-cn 启动，/cn missing 看还漏了哪些，/cn check 看宽度
```

`tools/harvest.mjs` 的输入是含 `English（中文）` 成对文案的旧 chunk（历史遗留副本），它用同一个词法扫描器拆出原文与译文，因此不会再把模板插值拆坏。没有旧 chunk 时，直接手写词库条目即可。

## 验证

```bash
node --test "test/*.test.mjs"
```

12 项：字面量扫描（跳过注释/正则、处理转义与模板插值）、整字面量替换与引号保留、词库完整性（唯一、单语、插值守恒、括号平衡）、以及对本机已安装 bundle 的实机回归（≥200 处替换且字面量数量不变）。

实测（Pi 1.8.0）：词库 425 条，覆盖设置页全部 35 个标签与说明、斜杠命令说明、快捷键说明、页脚统计文案；内存转换约 110ms，启动后 `chunk-*.js` 的 md5 与启动前一致。

## 与旧方案的区别

| | 旧 pi-cn | pi-cn |
| --- | --- | --- |
| 改哪里 | 直接重写安装包与第三方包源码 | 只在内存里转换，磁盘不动 |
| 失效方式 | 静默半汉化 | `/cn missing` 报出未命中 |
| 译文样式 | `English（中文）` 双语并列 | 只输出中文 |
| 模型可见文本 | 一起改（含摘要提示词） | `blocked.json` 明确禁止 |
| 回滚 | 靠 `.bak.<版本>` 文件名 | 不启动 pi-cn 即回滚 |
| 第三方扩展 | 改它的 `.ts` 源码 | 不碰，走它自己的 i18n |

## 页脚统计也中文化

Pi 自己的页脚用 `↑1.6M ↓195k R28M CH99.2%` 这种缩写，本插件把字母缩写换成中文词，箭头保留：

```
↑1.6M ↓195k 缓存28M 命中99.2% 上下文 33.2%/1.0M （自动）   deepseek-v4.1-flash • 高
```

内置页脚改的是模板字面量 `R${…}`→`缓存${…}`、`CH${…}%`→`命中${…}%`；实际页脚由 `pi-quota` 自绘，它读同一份 `pi-cn.json` 的 `locale` 并使用 `缓存/写入/命中/上下文/（自动）` 与中文思考档位。

## 刻意保持英文的部分

- 启动头里的 `[Context]` `[Skills]` `[Prompts]` `[Extensions]` 这类栏目名：专业术语，保持英文更好对照。
- 主题选项名 `system / automatic / dark / light`：它们是配置值，且列表按宽度对齐，中文化会破坏对齐；描述文字仍翻译。
- 键名（`ctrl+o`、`escape/ctrl+c`）、模型 id、skill/prompt 名、第三方扩展命令说明。

## 已知限制

- 只覆盖 Pi 本体文案；第三方扩展的中文由扩展自己负责（例如 `@juicesharp/rpiv-todo` 自带 `locales/zh.json`，配合 `@juicesharp/rpiv-i18n` 使用）。
- 通过 `NODE_OPTIONS` 注入，子 Node 进程也会带上钩子；钩子只匹配 Pi 的 dist 路径，其它模块直接放行。不想影响子进程就临时 `PI_CN=off`。
- 词库按**整字面量精确匹配**，上游改一个字就会漏译；这是有意的取舍——宁可少译一处，也不误伤代码。`/cn missing` 就是为此准备的。
- `-p`/JSON 模式只加载部分 bundle，统计里的"未命中"会比交互模式多几条，属正常现象。
