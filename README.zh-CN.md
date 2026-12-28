# OpenCode Context Slider · 上下文滑块

[English](README.md) · **简体中文** · [下载安装包](https://github.com/rjyzzzz/opencode-context-slider/releases/latest/download/opencode-context-slider.zip) · [版本说明](https://github.com/rjyzzzz/opencode-context-slider/releases/latest)

在 **OpenCode 桌面端**右上角拖动滑块，或输入 `/ctx 500`，就能给当前聊天模型设置 500K 的输入上限。插件按**目录、提供商和模型**分别保存设置，无需手动改 JSON。

![示例会话：把上限从 272K 拖到 500K，在确认框中选择「确认应用」，用量仍为 65K](docs/context-slider.gif)

图中左侧是**可用输入上限**，圆环旁是**已用量**。按默认压缩规则，上限从 272K 调到 500K，预计压缩点就从 231.2K 移至 425K。动图使用桌面端离线示例会话，实际可用上限取决于模型服务。

**适用环境：** OpenCode V2 桌面端，使用本机 OpenCode 服务。支持已启用的云端、自定义和本地聊天模型。已在 Windows 上使用 OpenCode 2.6.7 验证，桌面插件接口版本为 1.22。

## 安装

**用 ZIP 安装：** [下载插件](https://github.com/rjyzzzz/opencode-context-slider/releases/latest/download/opencode-context-slider.zip)，解压后把整个 `opencode-context-slider` 文件夹放入 `~/.config/opencode/plugins/`。Windows 默认路径是 `%USERPROFILE%\.config\opencode\plugins\opencode-context-slider\`，打开后应直接看到 `package.json`、`server.ts`、`storage.ts` 和 `gui/`。

**用 Git 安装：** 首次安装也可在 PowerShell、Bash 或 Zsh 中运行：

```sh
git clone --depth 1 https://github.com/rjyzzzz/opencode-context-slider.git "$HOME/.config/opencode/plugins/opencode-context-slider"
```

两种方式任选一种。运行时使用 OpenCode 自带的插件 SDK，无须安装 npm 依赖。打开 **设置 → 扩展 → 插件**，启用 **上下文滑块 · Context Slider**。首次启用和更新时可能需要确认 `server-rpc` 权限，用于在界面与本机插件服务间传递设置。

**从旧版升级：** 在原安装目录里更新全部文件，包括新增的 `storage.ts`，只保留一份安装。内部插件 ID 仍为 `astra-context`。v2.1 自动迁移 v1 和 v2.0 的设置，忽略超出新保护范围的旧值。Windows 盘符和 UNC 路径忽略大小写及分隔符差异；如果旧版按不同拼写保存过多份设置，首次迁移优先取当前路径原来的记录。常规 POSIX 路径仍区分大小写。

## 使用

1. 在会话**右上角的用量圆环左侧**拖动滑块。**上限** 表示当前输入预算，圆环旁的数字表示已用量。
2. 点 **应用** 保存，或点 **×** 取消。拖动只会预览。超过模型默认输入上限或无法获取默认值时，需再次确认。应用后的设置对同一目录内使用该提供商及模型的会话生效，正在执行的请求保留原设置。
3. 点 **上限** 或输入 `/ctx` 打开详细设置。选择提供商和模型后，可用预设或输入精确值。这里选择的是要编辑的模型，不会切换当前会话的模型。
4. 点 **恢复默认** 清除选中模型的自定义上限，重新使用 OpenCode 的当前默认值。

数字框以 K 为单位，1K = 1,000 个 token，支持三位小数。`/ctx 32.768` 可预填 32,768 个 token，`/ctx 500` 可预填 500,000 个 token。手动输入大于滑块当前量程的有效值会扩展刻度，例如从 1M 扩展到 2M 后，可以在 1.5M 附近继续微调。标题栏空间紧张时可点调节图标或直接用 `/ctx`。

![在详细设置中为本地聊天模型选择输入窗口](docs/settings.png)

## 窗口与费用

- 初装时沿用原值。插件调整 OpenCode 的 `limit.input` 和 `limit.context`，保留原输出上限和输入窗口以外的预留空间。列表会排除明确标记为非聊天的模型。若提供商省略模型类型，插件还会根据输出能力和常见图像、语音、嵌入模型的 ID 做过滤，无法保证识别所有自定义别名。
- 手动值的保护下限随默认输入窗口调整：默认小于 16K 时为 4K，16K 到不足 32K 时为 8K，32K 到不足 64K 时为 16K，其余情况为 32K。保护上限为 2,097,152 个 token；若模型默认输入上限更大，则以该默认值为上限。**恢复默认** 不受手动范围限制。
- **可调范围不代表服务端支持的长度。** 请输入提供商、账号和部署实际支持的值。超过上限可能导致请求被拒绝。长上下文可能增加费用、响应时间和额度消耗。
- 按 [OpenCode 默认压缩规则](https://opencode.ai/docs/compaction)预留 15%（至少 16K）估算，例如 500K 对应约 425K。自定义压缩设置会改变实际阈值。缩小窗口可能使长会话在下一次请求时被压缩，扩大窗口无法自动还原已经摘要化的内容。

## 常见问题

**没有看到滑块？** 选择本机服务和聊天模型，执行 `/reload`，然后检查 **设置 → 扩展 → 插件**。标题栏较窄时可用 `/ctx`。

**提示「未能应用设置」？** 在 OpenCode 2.6.7 中，配置文件或其他插件可能再次覆盖 `limit.input`、`limit.context`。请检查对应提供商和模型的 `limit` 设置。插件会回读结果，验证失败时撤销本次修改，不改写配置文件。

**调高后请求超限？** 使用 `/ctx` 调低数值或恢复默认。插件无法扩展提供商实际支持的上下文窗口。

## 工作方式与移除

服务端通过 `ctx.model.transform` 和 `ctx.model.reload()` 更新模型表，保存时校验目录、提供商、模型、确认值和回读值。Windows 下在读取、保存或提交提示词前同步同一目录的设置。界面只接收目录、模型标识、窗口值和设置状态。插件不编辑 `opencode.json`，不读取聊天内容，也不向模型服务发送测试请求。

关闭桌面插件开关只会隐藏界面。若要完全停用，移走安装目录并执行 `/reload`；要清除某个目录的已存设置，可先在该目录逐个恢复相关模型的默认值。

## 开发验证

在单独的源码目录中使用 Node.js 24。测试使用内存中的模型表和存储，无需 API 密钥。

```sh
npm ci --ignore-scripts
npm run check
npm test
```

欢迎[反馈问题](https://github.com/rjyzzzz/opencode-context-slider/issues)。请注明操作系统、OpenCode 版本、模型、期望上限和实际结果。不要上传 API 密钥、完整配置或私人聊天内容。
