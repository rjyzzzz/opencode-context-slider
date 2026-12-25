# OpenCode Astra Context

在 OpenCode 桌面端的会话右上角拖动滑块，调整 **GPT-6.3 Astra** 和 **Astra Fast** 的输入上限。范围为 **128K–872K**，每次可微调 1K。每个目录、每个模型单独保存。

| 当前上限 | 拖动后，确认再保存 |
| --- | --- |
| ![会话标题栏中，滑块位于用量圆环左侧，当前上限为 272K](docs/header.png) | ![拖动后显示应用 618K 和取消按钮](docs/adjust.png) |

截图来自 OpenCode 的示例会话。已在 Windows 上用 OpenCode 2.6.7 验证，使用桌面插件接口 1.22。

## 安装

使用已登录且能访问此仓库的 GitHub CLI，首次安装时运行：

```sh
gh repo clone rjyzzzz/opencode-astra-context "$HOME/.config/opencode/plugins/astra-context"
```

也可以从 GitHub 下载 ZIP，解压后将包含 `package.json`、`server.ts` 和 `gui/` 的目录重命名为 `astra-context`，放入 `~/.config/opencode/plugins/`。Windows 上的目标路径为 `%USERPROFILE%\.config\opencode\plugins\astra-context\`。

运行时使用 OpenCode 自带的插件 SDK，无须安装 npm 依赖。若插件未显示，执行 `/reload`，再查看 **设置 → 扩展 → 插件**。

## 使用

1. 首次启用时，在 **设置 → 扩展 → 插件** 中允许 **Astra 上下文** 使用 `server-rpc`。该权限用于调用本机的插件服务。
2. 在 Astra 会话**右上角的用量圆环左侧**拖动滑块。**上限 272K** 表示可用输入窗口，右侧圆环旁的数字表示已用量。
3. 拖动后，点 **应用 500K** 等按钮保存，点 **×** 取消。仅拖动不会修改设置。
4. 点 **上限** 打开详细设置，可以选择模型、预设或直接输入 128 至 872 的整数，然后点 **应用** 或按回车。1K 代表 1,000 个 token。

标题栏空间紧张时可点调节图标；没有显示会话标题栏时可从斜杠菜单选择 `/ctx`。用 `/ctx 500` 能预填 500K。应用后的设置对同一目录内使用该模型的会话生效，正在执行的请求保留原设置。

标准版与 Fast 分别保存。切换面板中的模型只改变编辑对象，不会切换聊天模型。**恢复默认** 会立即清除所选模型的覆盖值，跟随 OpenCode 的当前默认值。

## 窗口与费用

- 插件初装时沿用原值。所选值控制 OpenCode 的输入预算；总窗口按输入上限加原输出上限计算。输出上限、自动压缩规则和其他模型保持不变。
- 面板按默认预留 15% 估算压缩点，例如 500K 对应约 425K。自定义压缩设置会改变实际阈值。缩小窗口可能使已有长会话在下次请求时压缩，扩大窗口无法自动还原此前被摘要替换的细节。
- 选择较大窗口不会发送测试请求。实际使用长上下文可能更慢、消耗更多额度，服务端仍可能拒绝超限请求。872K 取自 [Codex 模型说明](https://developers.openai.com/codex/models)，不保证每个账号都能使用。遇到上限错误请降低数值或恢复默认。

## 工作方式与移除

只调整 `openai/gpt-6.3-astra` 和 `openai/gpt-6.3-astra-fast`。服务端使用 `ctx.model.transform` 和 `ctx.model.reload()` 更新模型表，保存时校验目录、模型和实际回读值。设置只写入插件存储，不编辑 `opencode.json`，不读取聊天内容，也不向模型服务发送请求。

关闭桌面插件开关只会隐藏界面。若要完全停用，移走安装目录并执行 `/reload`；要清除某个目录的已存设置，可先在该目录分别恢复两个模型的默认值。

## 开发验证

在单独的源码目录中使用 Node.js 24。测试使用内存中的模型表和存储，无需 API 密钥。

```sh
npm ci --ignore-scripts
npm run check
npm test
```
