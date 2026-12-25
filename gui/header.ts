import ui from "@opencode/ui"
import { display, estimate, findModel, folder, prepareChange, scale, validInput } from "./limits"
import type { Change, Entry, ModelRef, Snapshot } from "./limits"

export function addHeader(
  ctx: WindowContext,
  request: (directory: string, change?: Change) => Promise<Snapshot>,
  open: (directory: string, ref: ModelRef) => void,
) {
  const server = ctx.GetService("Server")
  const sessions = ctx.GetService("Sessions")
  const composer = ctx.GetService("Composer")
  const dialog = ctx.GetService("Dialog")
  const toast = ctx.GetService("Toast")
  const changed = ctx.CreateSignal()
  let snapshot: Snapshot | undefined
  let draft: { key: string; input: number } | undefined
  let saving = false
  let generation = 0
  let lastSession = ""

  const routedDirectory = () => sessions.Routed()?.directory || composer.Directory()

  function update(data: Snapshot) {
    if (folder(routedDirectory()) !== folder(data.directory)) return
    generation++
    snapshot = data
    draft = undefined
    changed.Fire()
  }

  // Load the catalog once per location change, never from the render callback.
  function refresh() {
    const directory = routedDirectory()
    const ticket = ++generation
    if (!directory || !server.IsLocal()) return
    task.spawn(async () => {
      try {
        const data = await request(directory)
        if (ticket === generation) update(data)
      } catch {
        if (ticket !== generation) return
        snapshot = undefined
        changed.Fire()
      }
    })
  }

  function apply(directory: string, model: Entry, input: number, key: string) {
    if (saving || draft?.key !== key || draft.input !== input) return
    saving = true
    generation++
    changed.Fire()
    task.spawn(async () => {
      try {
        const change = await prepareChange(directory, model, input, (opts) => dialog.ConfirmAsync(opts))
        if (!change || draft?.key !== key) return
        const data = await request(change.directory, change)
        update(data)
        const actual = findModel(data.models, change)
        if (data.error || !actual || actual.input !== change.input)
          toast.Error("上限未更新", "请核对当前值，再重新调节。")
        else toast.Success(`上下文上限已设为 ${display(actual.input)}`, "下次模型请求时生效")
      } catch {
        toast.Error("无法确认保存结果", "请点「上限」或使用 /ctx 查看实际值。")
        refresh()
      } finally {
        saving = false
        draft = undefined
        changed.Fire()
      }
    })
  }

  sessions.RoutedChanged.Connect((session) => {
    const route = `${session?.serverId}:${session?.id}:${session?.directory}`
    if (route === lastSession) return
    lastSession = route
    draft = undefined
    changed.Fire()
    refresh()
  })
  server.Connected.Connect((live) => { if (live) refresh() })
  server.OnEvent("model.updated").Connect((event) => {
    if (!saving && (!event.directory || folder(event.directory) === folder(routedDirectory()))) refresh()
  })
  task.defer(refresh)

  ctx.AddSlot({
    id: "context", at: "session.header",
    render: (view, props) => {
      const session = props.sessionId ? sessions.Get(props.sessionId) : sessions.Routed()
      const model = composer.Model()
      const providerID = model?.providerId ?? session?.providerId
      const id = model?.modelId ?? session?.modelId
      const directory = props.directory || session?.directory || composer.Directory()
      if (!directory || !server.IsLocal() || !providerID || !id) return null
      const ref = { providerID, id }
      const catalog = snapshot && folder(snapshot.directory) === folder(directory) ? snapshot : undefined
      const entry = catalog && findModel(catalog.models, ref)
      if (catalog && !entry) return null
      const key = JSON.stringify([props.sessionId, catalog?.directory ?? directory, providerID, id, entry?.input])
      return view.Memo("context", `${key}:${props.compact}:${changed.Version()}`, () => {
        const details = view.Handler(() => open(directory, ref))
        if (!catalog || !entry || props.compact) return ui.iconButton({
          key: "context-settings", icon: "sliders", variant: "ghost", size: "small",
          label: "调节上下文长度", help: entry ? `输入上限 ${display(entry.input)}` : "调节上下文长度 · /ctx",
          onPress: details,
        })
        const input = draft?.key === key ? draft.input : entry.input
        const editing = input !== entry.input
        const range = scale(entry)
        const note = input < entry.input ? "缩小后长会话可能压缩" : "请确认服务端支持，长输入可能消耗更多额度"
        // Reserve the same width for both states so the slider stays put during a drag.
        return ui.row({ h: 26, align: "center", gap: 4 }, [
          ui.slider({
            key: "header-limit", w: 108, size: "small", ...range,
            value: Math.min(range.max, Math.max(range.min, input)), disabled: saving,
            help: `${providerID} / ${id} · 输入上限 ${display(input)} · 拖动后点应用`,
            onChange: view.Handler((event) => {
              const next = Math.round(event.numberValue ?? NaN)
              if (saving || !validInput(next, entry.defaultInput)) return
              draft = next === entry.input ? undefined : { key, input: next }
              changed.Fire()
            }),
          }),
          editing ? ui.row({ w: 104, align: "center", gap: 2 }, [
            ui.button({
              key: "apply", text: saving ? "保存中…" : `应用 ${display(input)}`, w: 78, variant: "primary", size: "small",
              disabled: saving, help: `${estimate(input)}。${note}。`,
              onPress: view.Handler(() => apply(catalog.directory, entry, input, key)),
            }),
            ui.iconButton({
              key: "cancel", icon: "close", variant: "ghost", size: "small", disabled: saving,
              label: "取消调整", help: `保留 ${display(entry.input)}`,
              onPress: view.Handler(() => { draft = undefined; changed.Fire() }),
            }),
          ]) : ui.button({
            key: "context-settings", text: `上限 ${display(entry.input)}`, icon: "sliders", w: 104,
            variant: "ghost", size: "small", help: "精确输入、选择预设或恢复默认 · /ctx", onPress: details,
          }),
        ])
      })
    },
  })
  return { update }
}
