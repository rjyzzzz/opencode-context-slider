# OpenCode Context Slider

**English** · [简体中文](README.zh-CN.md) · [Download ZIP](https://github.com/rjyzzzz/opencode-context-slider/releases/latest/download/opencode-context-slider.zip) · [Release notes](https://github.com/rjyzzzz/opencode-context-slider/releases/latest)

**Change a chat model’s input limit from the OpenCode Desktop session header.** Drag the slider or type `/ctx 500` to preview a 500K window. Save a different limit for each directory, provider and model without editing JSON.

![In an offline OpenCode Desktop demo, the user drags the limit from 272K to 500K, confirms the change, and sees 500K beside 65K of usage.](docs/context-slider.gif)

The slider sets the **limit**. The ring shows **usage**. With OpenCode’s default 15% reserve, changing the limit from 272K to 500K moves the estimated compaction point from 231.2K to 425K. The demo uses a sample session; the provider still decides what it can accept.

**Compatibility:** OpenCode V2 Desktop with its local OpenCode service. Works with enabled chat models from hosted, local and custom providers. Tested on Windows with OpenCode 2.6.7 and GUI contract 1.22. The plugin controls are in Chinese; the guide below maps each label.

## Install

Choose **one** method. OpenCode supplies the runtime SDK, so you can skip `npm install`.

**ZIP:** [Download the plugin](https://github.com/rjyzzzz/opencode-context-slider/releases/latest/download/opencode-context-slider.zip), extract it and place the `opencode-context-slider` folder inside `~/.config/opencode/plugins/`. On Windows, the parent folder is `%USERPROFILE%\.config\opencode\plugins\`. Check that `package.json`, `server.ts`, `storage.ts` and `gui/` are directly inside `opencode-context-slider/`.

**Git:** In PowerShell, Bash or Zsh, run:

```sh
git clone --depth 1 https://github.com/rjyzzzz/opencode-context-slider.git "$HOME/.config/opencode/plugins/opencode-context-slider"
```

In **Settings → Extensions → Plugins**, enable **上下文滑块 · Context Slider**. Approve `server-rpc` so the controls can read and save limits through the local plugin. OpenCode may prompt again after an update.

## Use it

| Control | What it does |
| --- | --- |
| Slider beside the usage ring | Drag to preview a limit. Click **应用** (Apply) to save or **×** to cancel. |
| **上限** (Limit) or `/ctx` | Pick a provider and model, choose a preset, or enter a precise value. This leaves the model in your chat unchanged. |
| `/ctx 32.768` | Prefill 32,768 tokens. Values use decimal K: 1K = 1,000 tokens, with up to three decimal places. |
| **确认应用** (Confirm) | Confirm a limit above the default, or a custom value when the default is unknown. |
| **恢复默认** (Restore default) | Clear the override for this directory, provider and model immediately. |

Sessions sharing the same directory, provider and model use the new setting on their next model request. A request already in progress keeps the previous setting.

<details>
<summary>See the precise input field and compaction estimate</summary>

![Settings for a sample local model showing a 32.768K input window, presets and an estimated 16.8K compaction point](docs/settings.png)

</details>

## How much context should I use?

Start with the model’s default. If a long task compacts too early, check your provider’s supported input length and pricing before raising it. Larger requests can cost more, take longer or be rejected. Lowering the limit may cause compaction on the next request. Raising it later cannot recover details already summarized.

The preview uses [OpenCode’s default reserve](https://opencode.ai/docs/compaction#window) of 15%, with a 16K minimum. Custom compaction settings change the actual trigger. The slider expands as you type a larger valid value.

| Default input window | Minimum manual setting |
| --- | ---: |
| Below 16K | 4K |
| 16K to under 32K | 8K |
| 32K to under 64K | 16K |
| 64K or more, or unknown | 32K |

The manual ceiling is 2,097,152 tokens or the model’s default input limit, whichever is higher. These are UI safeguards. **The plugin cannot increase a provider’s hard limit.** Restoring the default always remains available for a saved override.

## Troubleshooting

- **Missing slider?** Select a chat model on your local OpenCode service. Try `/reload` and check **Settings → Extensions → Plugins**. In a narrow header, use the sliders icon or `/ctx`.
- **“上限未更新” or “未能应用设置” (change did not apply)?** Check for explicit `limit.input` or `limit.context` values in the provider configuration. On OpenCode 2.6.7 those values or another plugin can override a change. Context Slider checks the result and rolls back an unsuccessful update.
- **Request too long?** Lower the value or restore the default in `/ctx`. Confirm the limit for the exact provider, deployment and account you use.
- **Model missing or misclassified?** The list filters disabled and non-chat entries. When providers omit the model type, it uses output capabilities and known image, audio and embedding model IDs. Custom aliases can be ambiguous.

## Updates, storage and removal

Update files in the existing installation directory, including `storage.ts`. Keep only one copy. The internal plugin ID stays `astra-context` so v2.1 can migrate v1 and v2.0 settings. It ignores saved limits outside the new safeguards. Windows drive and UNC paths share settings across capitalization and slash changes. If several old entries match, migration prefers the current spelling. Ordinary POSIX paths remain case-sensitive.

The plugin adjusts `limit.input` and `limit.context` while preserving the output limit. Overrides live in OpenCode’s plugin storage. The server sends the UI only directory and model identifiers, limits and setting status. It never reads chat contents, edits `opencode.json` or sends a test prompt to your provider.

The desktop switch hides the UI. For a full uninstall, restore any overrides you want to clear, move the plugin folder out of `plugins/` and run `/reload`.

## Development

Use Node.js 24 in a separate source checkout. Tests use a mock model catalog and storage, with no API keys.

```sh
npm ci --ignore-scripts
npm run check
npm test
```

[Report an issue](https://github.com/rjyzzzz/opencode-context-slider/issues) with your OS, OpenCode version, model, expected limit and observed result. Omit API keys, private paths, full configuration files and chat logs.
