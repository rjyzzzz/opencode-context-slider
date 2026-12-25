// OpenCode scopes storage by this stable ID. Changing it would strand existing settings.
export const PLUGIN = "astra-context"
export const MIN_INPUT = 4_000
export const MAX_INPUT = 2_097_152

export function windowsPath(path: string) {
  return /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/])/i.test(path)
}

// Apply Windows case folding only to drive and UNC paths. Keep POSIX names distinct.
export function folder(path: string) {
  if (!path) return ""
  const normalized = windowsPath(path) ? path.replace(/\\/g, "/").toLowerCase() : path
  return normalized.replace(/\/+$/, "") || "/"
}

export type ModelRef = { providerID: string; id: string }
export type Entry = ModelRef & { input: number; defaultInput: number; custom: boolean }
export type Snapshot = { directory: string; models: Entry[]; error?: string }
export type Change = ModelRef & {
  directory: string; expected: number; input: number | null
  confirmation?: { input: number; defaultInput: number }
}

export function findModel(models: Entry[], ref?: ModelRef) {
  return ref && models.find((m) => m.providerID === ref.providerID && m.id === ref.id)
}

// Safety rails for manual values only. Never change the provider's own default.
export function bounds(base: number) {
  const min = !base || base >= 64000 ? 32000 : base >= 32000 ? 16000 : base >= 16000 ? 8000 : MIN_INPUT
  return { min, max: Math.max(MAX_INPUT, base) }
}

export function validInput(input: unknown, base?: number): input is number {
  const { min, max } = base === undefined ? { min: MIN_INPUT, max: MAX_INPUT } : bounds(base)
  return typeof input === "number" && Number.isSafeInteger(input) && input >= min && input <= max
}

// Store integer tokens, even when a catalog value like 32,768 is shown as 32.768K.
export function parseK(text: string, base?: number): number | undefined {
  const value = text.trim().replace(/[kK]$/, "")
  if (!/^\d{1,12}(\.\d{1,3})?$/.test(value)) return
  const input = Math.round(Number(value) * 1000)
  return validInput(input, base) ? input : undefined
}

export function display(input: number): string {
  if (!input) return "未知"
  if (input < 1000) return `${input}`
  if (input >= 1_000_000) return `${Math.round(input / 10_000) / 100}M`
  return `${Math.round(input / 100) / 10}K`
}

// The slider scale is a UI convenience, not a claim about the provider's capacity.
export function scale(model: Entry, draft = 0) {
  const limits = bounds(model.defaultInput)
  const base = model.defaultInput || model.input || 1_000_000
  const step = base < 16000 ? 100 : 1000
  // Give small local windows useful increments instead of squashing them into 1M.
  const span = base < 128000
    ? 2000 * 2 ** Math.ceil(Math.log2(base / 1024))
    : 1_000_000
  const needed = Math.max(base, model.input, draft)
  let max = Math.ceil(Math.max(span, limits.min + step) / step) * step
  // Extend by whole intervals: 1.5M belongs three-quarters along a 2M track.
  while (max < needed && max < limits.max) max *= 2
  return { min: limits.min, max: Math.min(limits.max, max), step }
}

export function presets(model: Entry): number[] {
  const { min, max, step } = scale(model)
  if (max === 1_000_000) return [128, 256, 500, 750, 872, 1000].map((k) => k * 1000)
  const values = [0.125, 0.25, 0.375, 0.5, 0.75, 1].map((f) =>
    Math.min(max, Math.max(min, Math.round(max * f / step) * step)))
  return values.filter((n, i) => values.indexOf(n) === i)
}

export function estimate(input: number): string {
  const trigger = input - Math.max(16000, Math.ceil(input * 0.15))
  return trigger > 0 ? `约在 ${display(trigger)} 时自动压缩` : "窗口很小，可能很快触发压缩或超限"
}

// Both entry points use this gate before sending an apply request. Bind approval
// to the exact token count and default, rather than a persistent opt-out flag.
export async function prepareChange(
  directory: string, model: Entry, input: number | null,
  confirm: (opts: { title: string; body: string; confirmLabel: string; cancelLabel: string }) => Promise<boolean>,
): Promise<Change | undefined> {
  const { providerID, id, defaultInput, input: expected } = model
  if (input !== null && !validInput(input, defaultInput)) return
  const change: Change = { directory, providerID, id, input, expected }
  if (input !== null && input > defaultInput) {
    const baseline = defaultInput ? `${defaultInput / 1000}K` : "未知"
    const ok = await confirm({
      title: defaultInput ? "确认超出默认上限？" : "确认自定义输入上限？",
      body: `${providerID} / ${id}\n默认上限：${baseline}，将设为 ${input / 1000}K。\n请确认服务端支持该长度。长输入可能增加费用或被拒绝。`,
      confirmLabel: "确认应用", cancelLabel: "取消",
    })
    if (!ok) return
    change.confirmation = { input, defaultInput }
  }
  return change
}
