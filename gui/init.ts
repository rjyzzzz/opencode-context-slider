import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import { FAST, MAX_K, MIN_K, PLUGIN, PRESETS, STANDARD, display, folder, parseK } from "./limits"
import type { Change, Entry, ModelId, Snapshot } from "./limits"
import { addHeader } from "./header"

const name = (id: ModelId) => id === FAST ? "Astra Fast" : "Astra 标准版"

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
  let id: ModelId = FAST
  let state: Snapshot | undefined
  let error = ""
  let busy = false
  let attempt = 0

  function selected() {
    return state?.models.find((m) => m.id === id)
  }

  function choose(model: Entry) {
    id = model.id
    error = ""
    field.SetText(String(model.input / 1000))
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
        const model = selected() ?? data.models[0]
        if (!model) {
          error = "当前目录没有可用的 OpenAI GPT-6.3 Astra。请先连接 OpenAI。"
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

  function open(input?: string, target?: { directory: string; id: ModelId }) {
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
    const current = target?.id ?? composer.Model()?.modelId ?? session?.modelId
    id = current === STANDARD ? STANDARD : FAST
    load(input?.trim())
    dialog.Open(dialogID)
  }

  function save(reset: boolean) {
    const model = selected()
    const inputK = reset ? null : parseK(field.Text())
    if (busy || !state || !model || inputK === undefined) return
    if (inputK === null ? !model.custom : inputK * 1000 === model.input) return
    const change = { directory: state.directory, id, expected: model.input, inputK }
    const ticket = ++attempt
    busy = true
    error = ""
    changed.Fire()
    task.spawn(async () => {
      try {
        const data = await request(change.directory, change)
        header.update(data)
        if (ticket !== attempt) return
        state = data
        const actual = selected()
        if (data.error || !actual || (inputK !== null && actual.input !== inputK * 1000)) {
          error = data.error === "stale"
            ? "窗口已在别处更改，请核对当前值后再应用。"
            : "未能应用设置，请重新读取窗口并检查模型限制。"
          return
        }
        toast.Success(`${name(id)} · ${display(actual.input)}`,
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
    const k = parseK(field.Text())
    const current = model.input / 1000
    const shrinking = k !== undefined && k < current
    return ui.col({ w: "full", gap: 14 }, [
      ui.row({ align: "center", justify: "between", gap: 8 }, [
        models.length > 1 ? ui.segmented({
          value: id, showLabels: true,
          items: models.map((m) => ({ id: m.id, label: name(m.id) })),
          onChange: view.Handler((e) => {
            const next = models.find((m) => m.id === e.value)
            if (next && !busy) choose(next)
          }),
        }) : ui.text(name(model.id), { weight: "medium" }),
        ui.badge({ text: `${model.custom ? "当前" : "默认"} ${display(model.input)}`, variant: "subtle" }),
      ]),
      ui.col({ gap: 9, w: "full" }, [
        ui.row({ align: "center", gap: 8 }, [
          ui.text("上下文输入上限", { weight: "medium", size: 14 }),
          ui.spacer({ grow: 1 }),
          ui.field({
            key: "amount", editor: field, w: 80, mono: true, disabled: busy,
            label: "输入上限，单位 K", invalid: k === undefined,
            onSubmit: view.Handler(() => save(false)),
          }),
          hint("K tokens"),
        ]),
        ui.slider({
          key: "limit", w: "full", help: "按 1K 调节输入上限", min: MIN_K, max: MAX_K, step: 1,
          value: Math.min(MAX_K, Math.max(MIN_K, k ?? current)), disabled: busy,
          onChange: view.Handler((e) => {
            if (e.numberValue !== undefined && !busy) field.SetText(String(Math.round(e.numberValue)))
          }),
        }),
        ui.row({ w: "full", gap: 5, wrap: true }, PRESETS.map((n) => ui.button({
          key: `k${n}`, text: `${n}K`, size: "small", grow: 1, disabled: busy,
          variant: k === n ? "primary" : "outline",
          onPress: view.Handler(() => field.SetText(String(n))),
        }))),
      ]),
      ui.col({ w: "full", fill: "surface-1", border: "border-weak", borderWidth: 1, radius: 8, pad: 12, gap: 6 }, [
        k === undefined
          ? ui.text(`请输入 ${MIN_K} 至 ${MAX_K} 之间的整数。`, { color: "status-danger", size: 13 })
          : ui.text(`约在 ${display(k * 850)} 时自动压缩`, { weight: "medium", size: 13 }),
        hint("按默认预留 15% 估算。1K = 1,000 tokens，输出上限保持不变。"),
        k !== undefined && k > 272 && ui.text("超过 272K 可能消耗更多额度，实际可用长度取决于服务端。", {
          color: "status-warning", size: 12, wrap: true,
        }),
        shrinking && hint("调低后，较长的会话可能在下一次请求时被压缩。"),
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
          disabled: busy || k === undefined || k === current,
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
        ui.dialogHeader({ title: "调节上下文长度", description: "GPT-6.3 · 同一目录中使用所选模型的会话共享设置" }),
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
    id: "open", title: "Astra：调节上下文长度", keywords: "context tokens ctx 上下文",
    slash: { name: "ctx", arguments: true },
    run: (input) => open(input),
  })
  const header = addHeader(ctx, request, (directory, id) => open(undefined, { directory, id }))
})
