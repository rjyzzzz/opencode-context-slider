import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import { PLUGIN, bounds, display, estimate, findModel, folder, parseK, prepareChange, presets, scale } from "./limits"
import type { Change, Entry, ModelRef, Snapshot } from "./limits"
import { addHeader } from "./header"

export default plugin.defineWindow((ctx) => {
  const server = ctx.GetService("Server")
  const sessions = ctx.GetService("Sessions")
  const composer = ctx.GetService("Composer")
  const dialog = ctx.GetService("Dialog")
  const toast = ctx.GetService("Toast")
  const changed = ctx.CreateSignal()
  const field = ctx.CreateEditor()
  const dialogID = "window"

  let directory = ""
  let selectedRef: ModelRef | undefined
  let state: Snapshot | undefined
  let error = ""
  let busy = false
  let attempt = 0
  let dragCeiling = 0

  function selected() {
    return state && findModel(state.models, selectedRef)
  }

  function choose(model: Entry) {
    selectedRef = { providerID: model.providerID, id: model.id }
    dragCeiling = 0
    error = ""
    field.SetText(model.input ? String(model.input / 1000) : "")
    changed.Fire()
  }

  async function request(target: string, change?: Change): Promise<Snapshot> {
    const result = await server.RpcAsync(PLUGIN, change ? "apply" : "status", change ?? {},
      { directory: target, server: "local", timeout: 12 })
    const data = result.json?.output ?? result.json
    if (!result.ok || !data || !Array.isArray(data.models) || typeof data.directory !== "string")
      throw new Error("rpc")
    // Reject a response for a fallback server location, even if it has the same models.
    if (folder(target) !== folder(data.directory)) throw new Error("location")
    return data
  }

  function load(prefill?: string) {
    const ticket = ++attempt
    busy = true
    state = undefined
    error = ""
    changed.Fire()
    task.spawn(async () => {
      try {
        const data = await request(directory)
        if (ticket !== attempt) return
        header.update(data)
        state = data
        const model = selected()
        if (!model) {
          if (data.models.length) {
            choose(data.models[0])
            error = "当前会话的模型不可用，请先确认提供商和模型。"
          } else {
            error = "当前目录没有已启用的聊天模型。请先连接提供商。"
          }
        } else {
          choose(model)
          if (prefill) field.SetText(prefill)
        }
      } catch {
        if (ticket === attempt) error = "无法读取当前目录的窗口设置。请检查本机服务和插件状态后重试。"
      } finally {
        if (ticket === attempt) {
          busy = false
          changed.Fire()
        }
      }
    })
  }

  function open(input?: string, target?: { directory: string; ref: ModelRef }) {
    if (!server.IsLocal()) {
      toast.Error("请切换到本机 OpenCode 服务")
      return
    }
    const session = sessions.Routed()
    directory = target?.directory || session?.directory || composer.Directory()
    if (!directory) {
      toast.Info("请先打开一个项目或会话")
      return
    }
    const model = composer.Model()
    const providerID = model?.providerId ?? session?.providerId
    const id = model?.modelId ?? session?.modelId
    selectedRef = target?.ref ?? (providerID && id ? { providerID, id } : undefined)
    load(input?.trim())
    dialog.Open(dialogID)
  }

  function save(reset: boolean) {
    const model = selected()
    if (busy || !state || !model) return
    const input = reset ? null : parseK(field.Text(), model.defaultInput)
    if (input === undefined) return
    if (input === null ? !model.custom : input === model.input) return
    const target = state.directory
    const ticket = ++attempt
    busy = true
    error = ""
    changed.Fire()
    task.spawn(async () => {
      try {
        const change = await prepareChange(target, model, input, (opts) => dialog.ConfirmAsync(opts))
        if (!change || ticket !== attempt) return
        const data = await request(change.directory, change)
        header.update(data)
        if (ticket !== attempt) return
        state = data
        const actual = selected()
        if (data.error || !actual || (input !== null && actual.input !== input)) {
          error = data.error === "stale"
            ? "窗口已在别处更改，请核对当前值后再应用。"
            : "未能应用设置，请重新读取窗口并检查模型限制。"
          return
        }
        toast.Success(`${actual.providerID} / ${actual.id} · ${display(actual.input)}`,
          reset ? "已恢复当前目录的默认值" : "已保存，下次模型请求时生效")
        dialog.Close()
      } catch {
        if (ticket === attempt) {
          state = undefined
          error = "未能确认保存结果，请重新读取当前值。"
        }
      } finally {
        if (ticket === attempt) {
          busy = false
          changed.Fire()
        }
      }
    })
  }

  const hint = (text: string) => ui.text(text, { color: "text-base", size: 12, wrap: true })

  function controls(view: View, model: Entry, models: Entry[]) {
    const input = parseK(field.Text(), model.defaultInput)
    const limits = bounds(model.defaultInput)
    const range = scale(model, Math.max(dragCeiling, input ?? 0))
    const providers = Array.from(new Set(models.map((m) => m.providerID)))
    const choices = models.filter((m) => m.providerID === model.providerID)
    return ui.col({ w: "full", gap: 14 }, [
      ui.row({ align: "center", gap: 8, w: "full" }, [
        ui.select({
          key: "provider", grow: 1, minW: 0, value: model.providerID, disabled: busy || providers.length === 1,
          options: providers.map((p) => ({ value: p, label: p })),
          onChange: view.Handler((e) => {
            const next = models.find((m) => m.providerID === e.value && m.id === model.id)
              ?? models.find((m) => m.providerID === e.value)
            if (next && !busy) choose(next)
          }),
        }),
        ui.badge({ text: `${model.custom ? "当前" : "默认"} ${display(model.input)}`, variant: "subtle" }),
      ]),
      ui.select({
        key: "model", w: "full", value: model.id, disabled: busy || choices.length === 1, help: model.id,
        options: choices.map((m) => ({ value: m.id, label: m.id })),
        onChange: view.Handler((e) => {
          const next = choices.find((m) => m.id === e.value)
          if (next && !busy) choose(next)
        }),
      }),
      ui.col({ gap: 9, w: "full" }, [
        ui.row({ align: "center", gap: 8 }, [
          ui.text("上下文输入上限", { weight: "medium", size: 14 }),
          ui.text(`滑块 ${range.min / 1000}–${range.max / 1000}K`, { color: "text-weak", size: 12 }),
          ui.spacer({ grow: 1 }),
          ui.field({
            key: "amount", editor: field, w: 112, mono: true, disabled: busy,
            label: "输入上限，单位 K", invalid: input === undefined,
            onSubmit: view.Handler(() => save(false)),
          }),
          hint("K tokens"),
        ]),
        ui.slider({
          key: "limit", w: "full", help: "拖动滑块或在数字框输入精确值", ...range,
          value: Math.min(range.max, Math.max(range.min, input ?? model.input)), disabled: busy,
          onChange: view.Handler((e) => {
            if (e.numberValue === undefined || busy) return
            // Keep the expanded scale fixed while the user drags back from a
            // typed value larger than the initial slider maximum.
            dragCeiling = range.max
            field.SetText(String(Math.round(e.numberValue) / 1000))
          }),
        }),
        ui.row({ w: "full", gap: 5, wrap: true }, presets(model).map((n) => ui.button({
          key: `k${n}`, text: display(n), help: `${n} tokens`, size: "small", grow: 1, disabled: busy,
          variant: input === n ? "primary" : "outline",
          onPress: view.Handler(() => field.SetText(String(n / 1000))),
        }))),
      ]),
      ui.col({ w: "full", fill: "surface-1", border: "border-weak", borderWidth: 1, radius: 8, pad: 12, gap: 6 }, [
        input === undefined
          ? ui.text(`请输入 ${limits.min / 1000}K 至 ${limits.max / 1000}K，最多三位小数。`, { color: "status-danger", size: 13, wrap: true })
          : ui.text(estimate(input), { weight: "medium", size: 13 }),
        hint(`默认输入上限 ${display(model.defaultInput)} · 1K = 1,000 tokens · 预计预留 15%（至少 16K）`),
        input !== undefined && input > model.defaultInput && ui.text("超过默认值可能增加用量或被服务端拒绝。请确认提供商支持该长度。", {
          color: "status-warning", size: 12, wrap: true,
        }),
        input !== undefined && input < model.input && hint("调低后，较长的会话可能在下一次请求时被压缩。"),
      ]),
      !!error && ui.text(error, { color: "status-danger", wrap: true, size: 12 }),
      ui.row({ align: "center", gap: 8 }, [
        ui.button({
          text: "恢复默认", icon: "reset", variant: "ghost", disabled: busy || !model.custom,
          help: "立即清除此模型的自定义窗口。长会话下次请求时可能压缩。",
          onPress: view.Handler(() => save(true)),
        }),
        ui.spacer({ grow: 1 }),
        ui.button({ text: "取消", variant: "outline", disabled: busy, onPress: view.Handler(() => dialog.Close()) }),
        ui.button({
          text: busy ? "保存中…" : "应用", variant: "primary",
          disabled: busy || input === undefined || input === model.input,
          onPress: view.Handler(() => save(false)),
        }),
      ]),
    ])
  }

  field.Changed.Connect(() => changed.Fire())
  ctx.AddDialog({
    id: dialogID, title: "调节上下文长度", size: "normal",
    onDismiss: () => { attempt++ },
    render: (view) => view.Memo("window", `${changed.Version()}:${field.Version()}`, () => {
      const model = selected()
      return ui.col({ w: "full" }, [
        ui.dialogHeader({ title: "调节上下文长度", description: "选择要设置的提供商和模型。此操作不会切换聊天模型。" }),
        ui.col({ w: "full", px: 16, pb: 16, gap: 12 }, [
          ui.text(directory, { color: "text-base", size: 12, truncate: true, help: directory }),
          model && state ? controls(view, model, state.models) : ui.col({ gap: 12 }, [
            hint(busy ? "正在读取模型窗口…" : error),
            !busy && ui.button({ text: "重新读取", onPress: view.Handler(() => load()) }),
          ]),
        ]),
      ])
    }),
  })
  ctx.AddCommand({
    id: "open", title: "调节上下文长度", keywords: "context slider tokens ctx 上下文",
    slash: { name: "ctx", arguments: true },
    run: (input) => open(input),
  })
  const header = addHeader(ctx, request, (directory, ref) => open(undefined, { directory, ref }))
})
