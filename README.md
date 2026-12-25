# OpenCode Context Slider

Adjust the input window of any enabled chat model in OpenCode Desktop. Settings are saved separately for each directory, provider and model.

在 OpenCode 桌面端的会话右上角拖动滑块，调整当前聊天模型的上下文输入上限。支持所有已启用的聊天模型，包括自定义提供商和本地模型。**目录、提供商、模型 ID** 三者共同决定设置，同名模型也可以分别调整。

| 当前上限 | 拖动后，确认再保存 |
| --- | --- |
| ![会话标题栏中，滑块位于用量圆环左侧，当前上限为 272K](docs/header.png) | ![拖动后显示应用 658K 和取消按钮](docs/adjust.png) |

截图来自 OpenCode 的示例会话。已在 Windows 上用 OpenCode 2.6.7 验证，使用桌面插件接口 1.22。插件运行在本机 OpenCode 服务上，可连接云端或本地模型。

## 安装

首次安装可直接克隆仓库，在 PowerShell、Bash 或 Zsh 中运行：

```sh
git clone https://github.com/rjyzzzz/opencode-context-slider.git "$HOME/.config/opencode/plugins/opencode-context-slider"
```

也可以[下载 ZIP](https://github.com/rjyzzzz/opencode-context-slider/archive/refs/heads/main.zip)，将包含 `package.json`、`server.ts` 和 `gui/` 的目录重命名为 `opencode-context-slider`，放入 `~/.config/opencode/plugins/`。Windows 上的目标路径为 `%USERPROFILE%\.config\opencode\plugins\opencode-context-slider\`。

运行时使用 OpenCode 自带的插件 SDK，无须安装 npm 依赖。打开 **设置 → 扩展 → 插件**，启用 **上下文滑块 · Context Slider**。若插件未显示，执行 `/reload`。首次启用和更新时可能需要确认 `server-rpc` 权限。

**从 v1 升级：** 在原 `astra-context` 安装目录里更新文件，保留一份安装即可。内部插件 ID 仍为 `astra-context`，用于沿用旧版存储。首次加载时可读取以前保存的 Astra 和 Fast 设置。

## 使用

1. 在会话**右上角的用量圆环左侧**拖动滑块。**上限** 表示当前输入预算，圆环旁的数字表示已用量。
2. 点 **应用** 保存，或点 **×** 取消。拖动只会预览。应用后的设置对同一目录内使用该提供商及模型的会话生效，正在执行的请求保留原设置。
3. 点 **上限** 或输入 `/ctx` 打开详细设置。选择提供商和模型后，可用预设或输入精确值。这里选择的是要编辑的模型，不会切换当前会话的模型。
4. 点 **恢复默认** 清除选中模型的自定义上限，重新使用 OpenCode 的当前默认值。

滑块刻度会随模型窗口调整。数字框以 K 为单位，1K = 1,000 个 token，支持三位小数。`/ctx 32.768` 可预填 32,768 个 token，`/ctx 500` 可预填 500,000 个 token。标题栏空间紧张时可点调节图标或直接用 `/ctx`。

![在详细设置中为本地聊天模型选择输入窗口](docs/settings.png)

## 窗口与费用

- 初装时沿用原值。插件调整 OpenCode 的 `limit.input` 和 `limit.context`，保留原输出上限和输入窗口以外的预留空间。只处理聊天模型，跳过明确标记为图像、嵌入、语音等用途的模型。
- **可调范围不代表服务端支持的长度。** 请输入提供商、账号和部署实际支持的值。超过上限可能导致请求被拒绝。长上下文可能增加费用、响应时间和额度消耗。
- 按 [OpenCode 默认压缩规则](https://opencode.ai/docs/compaction)预留 15%（至少 16K）估算，例如 500K 对应约 425K。自定义压缩设置会改变实际阈值。缩小窗口可能使长会话在下一次请求时被压缩，扩大窗口无法自动还原已经摘要化的内容。

## 工作方式与移除

服务端通过 `ctx.model.transform` 和 `ctx.model.reload()` 更新模型表，保存时校验目录、提供商、模型和回读值。界面只接收目录、模型标识、窗口值和设置状态。插件不编辑 `opencode.json`，不读取聊天内容，也不向模型服务发送测试请求。

关闭桌面插件开关只会隐藏界面。若要完全停用，移走安装目录并执行 `/reload`；要清除某个目录的已存设置，可先在该目录逐个恢复相关模型的默认值。

## 开发验证

在单独的源码目录中使用 Node.js 24。测试使用内存中的模型表和存储，无需 API 密钥。

```sh
npm ci --ignore-scripts
npm run check
npm test
```
