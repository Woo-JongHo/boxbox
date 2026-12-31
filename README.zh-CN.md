# BoxBox

[English](README.md) | [한국어](README.ko.md) | [简体中文](README.zh-CN.md)

**读取文件的函数来自哪个模块？**

BoxBox 可以在 Codex 和 Claude Code 中对齐代码。试着在以下四行导入语句中找到 `readFileSync`。这些代码来自 [BoxBox 更新程序](https://github.com/Woo-JongHo/boxbox/blob/v0.3.1/product/engine/operations/update.ts#L1-L5)。

**对齐前 · 导入的名字越多，`from` 就越靠右。**

```typescript
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
```

**对齐后 · 模块名排成一列。**

```typescript
import      { spawnSync                } from "node:child_process" ;
import      { existsSync, readFileSync } from "node:fs"            ;
import      { homedir                  } from "node:os"            ;
import      { pathToFileURL            } from "node:url"           ;
```

第二行显示，`readFileSync` 来自 `node:fs`。我们用 BoxBox 0.3.1 单独对齐了这四行，只调整了空格。

**用自己的代码试试。** 在 Codex 或 Claude Code 中指定要检查的文件，然后这样问。

> 用 BoxBox 预览这个文件里的 import 语句对齐后的效果，先不要修改文件。

[安装与更新](#install-the-plugin) · [首次检查](docs/user/modes.md#first-check-and-alignment) · [设置进度说明](docs/user/modes.md#conversation-preferences) · [发行说明](CHANGELOG.md) · [文档目录](docs/README.md)

<a id="install-the-plugin"></a>

## 安装插件

准备好 Node.js 22.22.3 或更高版本、npm 和 Codex 或 Claude Code CLI 后，在终端运行以下命令。

```sh
npx boxbox-plugin
```

安装器会为检测到的每个宿主安装插件和本地引擎。只想安装到其中一个时，在命令末尾加上 `--codex` 或 `--claude`。在 Windows PowerShell 中请使用 `npx.cmd`。

重启宿主。请在 Codex 的 `/hooks` 或 Claude Code 的钩子设置中查看 BoxBox 命令，只允许你信任的命令运行。

## 动手试试 · 只改空格，能看出差异吗？

其中一个请求的超时时间是另外两个的十倍。`After` 是 BoxBox 的实际输出。

```typescript
// Before
const loginTimeoutMs = 3000;
const imageUploadTimeoutMs = 30000;
const searchTimeoutMs = 3000;

// After
const loginTimeoutMs       = 3000  ;
const imageUploadTimeoutMs = 30000 ;
const searchTimeoutMs      = 3000  ;
```

在空文件夹中新建 `sample.ts`，只保存 `Before` 下的三行声明。**在 Codex 或 Claude Code 中打开该文件夹**，把下面的话粘贴到新对话中。

> 用 BoxBox 检查 `sample.ts`，让我看看三个超时时间对齐后的效果。先别改文件。

看看数字是否像 `After` 那样排成一列。满意后，再提出下面的请求。

> 应用刚才的对齐方案，再检查一次。确认数字都没变。

在这个例子中，剩余需要对齐的组数应为零。想先预览自己的代码？把第一句话中的文件名换成自己的即可。[首次检查指南](docs/user/modes.md#first-check-and-alignment)

## 日常开发中怎么用？

| 想做什么 | 可以这样问 |
| --- | --- |
| 审查代码 | “找出这个文件里不容易比较的设置项，先别修改。” |
| 添加功能 | “为支付请求设置 5 秒超时，和现有设置对齐。” |
| 理解修改 | “哪些行放在一起对齐了？为什么其他行没有参与？” |

也可以照常提出代码修改请求。默认 Auto 模式只对齐本次直接编辑涉及的已批准组，然后重新检查文件。检测到项目格式化工具时，Auto 只做检查。要关闭自动对齐，请告诉智能体“把这个项目的 BoxBox 切换到 Check 模式”。

**BoxBox 0.3.1 支持检查** TypeScript、Python、JSON、YAML 和 CSS。默认的 10 条对齐规则适用于 TypeScript 和 Python。JSON、YAML 和 CSS 对齐需要项目批准。Java 仅在开发版中提供。

<details>
<summary>更新和排查安装问题</summary>

[官方 npm 包](https://www.npmjs.com/package/boxbox-plugin)名为 `boxbox-plugin`。运行 `npx boxbox-plugin@latest` 更新后，重启宿主并审核有变化的钩子。检查 Python 需要 `python3`。

- 编辑后没有反馈？[查看钩子运行情况](docs/user/modes.md#check-hook-activity)
- 只安装了市场插件？[补齐本地引擎](product/installer/README.md#if-you-added-the-marketplace-first)
- 保存后对齐消失了？[配合格式化工具使用](docs/user/modes.md#formatter-projects-and-multiple-files)
- [Windows 安装与宿主选项](product/installer/README.md)

详细指南主要使用英语。

</details>

## 简化、对齐、验证

### 1. 简化结构

技能会引导智能体检查重复的行及使用它们的代码。智能体会提出建议，消除不必要的包装、重复的表达式，或让表格变宽的实现细节。结构性修改仍由智能体和人共同决定。

### 2. 对齐可比较的行

确定性引擎会将支持的连续结构分组，并对齐其语法边界。空行、缩进和不兼容的行结构构成分组边界。每组都有自己的最小列宽。

支持的模式包括声明、赋值、导入、对象条目和部分调用。覆盖范围取决于语言和模式；引擎不会对所有可能的结构进行分类。

### 3. 写入前验证修改

对齐阶段只修改空白字符。替换文件之前，它会检查内容保留情况并比较解析器诊断结果。无法确定的结构分解、不可用的解析器和不安全的文件状态，都可能导致它拒绝写入。

公开的 `format` 命令要求完整的人工批准证据。如果项目配置了格式化器，它会先运行该格式化器，再验证解析结果、检查规则批准情况并执行对齐。未配置格式化器时，它会直接对齐已批准的模式。整个流程运行两遍，以验证结果达到不动点，随后仅替换目标文件一次。外部格式化器所做的修改不属于对齐阶段“仅修改空白字符”的保证范围。

## 编写、重构、对齐与检查

BoxBox 区分智能体工作流程与引擎修改范围。

- **Write — 编写：** 智能体参考已批准的编写指导，实现所请求的功能。
- **Refactor — 重构：** 智能体改进现有结构，并单独验证行为以及相关性能。
- **Align — 对齐：** 引擎只调整已批准的水平布局空白，不换行、不改变缩进，也不运行外部格式化器。
- **Check — 检查：** 检查现有代码而不修改它。未检测到分组不代表整个文件的风格已通过验证。

`guide --file <file> --authoring --json` 为现有文件、空文件或尚未创建的文件提供已批准的指导；
示例是编写指导，不是该文件的写入批准证据。`align --file <file> --dry-run --json` 预览对齐结果，
`align --file <file> --json` 应用对齐。Write 和 Refactor 由宿主智能体执行，不是 CLI 代码生成命令。
预览不会修改目标；现有的 `format` 流程仍是独立操作。
Check 和 Format 还支持重复的 `--file` 或有界递归 `--directory` 选择。配置格式化器后，Check 在工作副本上
验证“格式化器之后再运行 BoxBox”的最终字节，并区分原始源码检查结果与 `canonical` 验证。批量格式化对每个
文件分别原子执行；其他文件失败时，仍报告此前已完成的写入。Align 会应用可独立处理的已批准分组，并报告跳过的范围。
会话钩子默认使用 `auto`。在 0.3.1 中，Auto 仅对齐本次直接编辑涉及的已批准组，然后重新检查文件。
Quiet 仅记录结果。用 `boxbox mode check` 仅检查，`boxbox mode off` 关闭检查，`boxbox mode align` 对齐整个文件的已批准组。
参见[工作流程选择与验证限制](docs/user/modes.md)。

开发版 CLI 可以检查 TypeScript、Python、Java、严格 JSON、YAML 1.2 和 CSS，并将语法状态报告为 valid、invalid 或
parser error。JSON/YAML 对齐范围刻意限制为：
同一层级中至少三个相邻的单行标量映射条目。引擎会单独报告不支持的行，并保持其原样。
YAML 块标量、锚点、别名、标签、复杂键、流式集合、序列、指令和文档标记不在本次对齐范围内。
结构化文档的 Align 引擎路径已经实现，但推荐预设仍只授权下述 TypeScript 和 Python 规则写入；
JSON/YAML 写入需要完整的本地批准证据或未来单独批准的预设规则。

开发版的 Java Check 使用 `java-parser` 将同一作用域内连续至少三行的同类代码分组。
例如，方法参数、记录组件、带参数的枚举常量和 switch 规则都可以形成分组。
Java Align 只调整[选定标记](docs/user/modes.md#java-declarations)前的空白。
每种上下文都需单独获得项目批准。默认预设不含 Java 规则。

CSS Check 检测同一块、相同缩进中至少三个相邻的单行声明。注释、空行、混合缩进、
多行声明和嵌套节点会分隔候选组。自定义属性会被报告并保持不变；
CSS-in-JS 和预处理器文件不属于 `.css` 发现范围。CSS Align 只改变声明冒号前的空白，并需要完整且适用的
项目批准证据；默认没有 CSS 写入批准。

## 如何调整进度说明？

启动 Codex 或 Claude Code 前设置 `BOXBOX_COMMUNICATION`。默认的 `normal` 会让智能体用你的语言说明下一步并总结已验证的结果。选择 `silent` 仅接收必要提醒，`brief` 简述开始和结果，`detailed` 加入已验证的示例，`learning` 进一步解释规则的原因。这项设置不会改变文件写入权限。

## BoxBox 重吗？

0.3.1 的 [npm 安装包](https://www.npmjs.com/package/boxbox-plugin/v/0.3.1) 为 670,783 字节。
npm 显示解压后共有 48 个文件，占 939,972 字节。每个宿主还会安装包含 TypeScript 的本地运行时。
在一台 macOS arm64 设备上，按版本安装目录下的普通文件合计，**每个宿主占 30.31 MiB**。
此统计排除了符号链接、宿主缓存和 npm 缓存。其他平台可能有所不同。

## 会消耗多少 AI token？

引擎检查和钩子不调用模型。宿主模型读取钩子传入的上下文时仍可能消耗 token。
Write 和 Refactor 使用宿主模型，Claude 的可选检查器会运行独立的只读智能体。
费用取决于任务、读取的参考文档和提示缓存。[检查器试验](docs/development/reviews/2026-10-22-inspector-model-pilot/RESULTS.md)
未能证明普遍的成本节省。请查看[会话用量报告](docs/user/modes.md#inspect-session-usage)了解实际用量。

SessionStart 最多每 24 小时检查一次 GitHub release tag，并且不会发送源代码内容。可通过
`BOXBOX_UPDATE_CHECK=0` 禁用该探测。Monitor 报告保留在本地，不包含 transcript、命令或源代码内容。

## 在哪里可以运行？

npm 安装器正式支持 **Codex 和 Claude Code**。开发安装器可以把与智能体无关的技能暴露给 ZCode
以及 Pi / Oh My Pi，其他 harness 也可以直接调用 Node CLI。但这些路径尚未拥有与两个正式宿主相同的
lifecycle hook、trust 和原生验收矩阵。包裹 Codex 或 Claude 的 wrapper 只要保留该宿主的插件环境和
事件即可工作；Gajae Code、Pi 或其他 orchestrator 的直接集成仍需要一个薄 adapter，负责 discovery、
plugin data、编辑事件映射和 Stop 行为。参见[可移植性契约](docs/development/agent-portability.md)。

## 开发 BoxBox

产品源码位于 `product/`；开发工具、研究和证据位于 `development/`。
`plugin/` 由产品模板生成，`dist/` 存放生成的包。
`docs/` 保存公开的用户和贡献者文档。测试、构建工具及这些文档即使不包含在安装包中，也应保留在源码仓库里；个人工作记录单独管理。
请参阅[开发指南](development/README.md)和[目录布局契约](docs/development/layout.md)。

```sh
bun install
bun run check
./development/install.sh codex
bun product/packages/cli/entry.ts check --file path/to/file.ts --json
```

开发版技能支持 Claude Code、Codex、ZCode 和 pi。默认的链接安装会跟随产品源码的实时变化；
`--copy` 则创建受管理的副本。开发创作钩子需要在宿主中单独注册。

## 语言覆盖范围

| 范围 | 覆盖情况 |
| --- | --- |
| 已实现的检出版本 CLI Check/Align 引擎 | TypeScript、Python、Java（`.java`）、严格 JSON、YAML 1.2（`.yaml`/`.yml`）和 CSS（`.css`） |
| 默认预设写入授权 | 9 条 TypeScript 规则和 1 条 Python 赋值规则 |
| 开发版对齐引擎 | 与上述相同的六种语言（其他行引擎语言已于 2026-10-22 移除） |
| TypeScript 检测 | TypeScript 7 AST 工具和表格类型注册表 |
| JSON/YAML 检测 | 同一层级中至少三个相邻的单行标量映射条目 |
| Python 检测 | 按文档进行 CPython AST/令牌分析，再交给共享行引擎和有界行配置 |
| Java 检测 | `java-parser` 检查支持的声明、注解参数、赋值语句、调用和 switch 规则，每组使用 `name`、`equals`、`open-paren` 或 `arrow` 中的一个轴 |
| CSS 检测 | PostCSS 8.5.34；至少三个相邻单行声明，使用 `colon` 轴 |

默认预设的写入授权仅覆盖 TypeScript 和 Python。Java、JSON、YAML 和 CSS 写入需要完整且适用的批准证据。写入前的检查需要相应的解析器工具。各语言的具体边界请参阅[实现映射](docs/development/implementation.md)。

## 项目设置与规则

项目配置位于 `.boxbox/`。配置按 Base → Preset → User → Project 的层级解析；安全不变条件始终是强制要求。

推荐预设包含 10 条已批准的规则、20 个合成示例和 10 条决策记录。在 `.ts` 文件中，支持部分顶层声明（相同函数调用、其他调用、空调用和简单值）、块内普通声明及部分调用声明，以及以分号结尾的单行具名导入（结构相同且至少 2 行）。函数声明中每行一个的参数按有无默认值分为两条规则，至少需要 3 行。Python 简单赋值也至少需要 3 行。研究候选规则单独保存，不会自动获得批准。当前规则请参阅[可读性契约](product/rules/references/readability-contract.md)，智能体工作流程请参阅[插件技能](product/plugin/skills/boxbox/SKILL.md)。

## 开发状态

[0.3.1 发行检查](https://github.com/Woo-JongHo/boxbox/actions/runs/52705939132)在 Linux x64、Windows x64 和 macOS arm64 上使用同一个安装包验证了引擎和启动器。更新后，请在自己的宿主中检查钩子的信任状态和运行记录。

已验证的行为和剩余工作请参阅[发布准备状态](docs/development/status.md)、[发布契约](docs/development/release-contract.md)和[计划](docs/development/plan.md)。历史命名及迁移详情见[命名记录](docs/development/reviews/2026-10-16-boxbox-rename.md)。

## 参与贡献

请先阅读[维护者文档](docs/development/README.md)，了解架构、检查阶段、存储契约和可重复使用的修改模式。

```bash
bun install
bun run check
```

`check` 会运行产品标识与依赖检查、测试套件、TypeScript 类型检查，以及开发安装器的 Shell 语法检查。贡献和创作规则请遵循 [AGENTS.md](AGENTS.md)。BoxBox 以 [MIT 许可证](LICENSE)发布；安装器包和引擎包也声明 `MIT` 并随附许可证文件。二十个合成预设示例单独标记为 CC0-1.0。

产品命名由 [`product.json`](product.json) 管理；请参阅[重命名流程与代码长度边界](docs/development/product-identity.md)。
