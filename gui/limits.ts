// OpenCode scopes storage by this stable ID. Changing it would strand existing settings.
export const PLUGIN = "astra-context"
export const MAX_INPUT = 100_000_000
export const folder = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "")

export type ModelRef = { providerID: string; id: string }
export type Entry = ModelRef & { input: number; defaultInput: number; custom: boolean }
export type Snapshot = { directory: string; models: Entry[]; error?: string }
export type Change = ModelRef & { directory: string; expected: number; input: number | null }

export function findModel(models: Entry[], ref?: ModelRef) {
  return ref && models.find((m) => m.providerID === ref.providerID && m.id === ref.id)
}

export function validInput(input: unknown): input is number {
  return typeof input === "number" && Number.isSafeInteger(input) && input >= 1 && input <= MAX_INPUT
}

// Store integer tokens, even when a catalog value like 32,768 is shown as 32.768K.
export function parseK(text: string): number | undefined {
  const value = text.trim().replace(/[kK]$/, "")
  if (!/^\d{1,6}(\.\d{1,3})?$/.test(value)) return
  const input = Math.round(Number(value) * 1000)
  return validInput(input) ? input : undefined
}

export function display(input: number): string {
  if (!input) return "未知"
  if (input < 1000) return `${input}`
  if (input >= 1_000_000) return `${Math.round(input / 10_000) / 100}M`
  return `${Math.round(input / 100) / 10}K`
}

// The slider scale is a UI convenience, not a claim about the provider's capacity.
export function scale(model: Entry) {
  const base = model.defaultInput || model.input || 1_000_000
  const step = base < 1000 ? 1 : base < 16000 ? 100 : 1000
  // Give small local windows useful increments instead of squashing them into 1M.
  const span = base < 128000
    ? 2000 * 2 ** Math.ceil(Math.log2(base / 1024))
    : 1_000_000
  const ceiling = Math.max(base, model.input, span, step * 2)
  return { min: step, max: Math.min(MAX_INPUT, Math.ceil(ceiling / step) * step), step }
}

export function presets(model: Entry): number[] {
  const { min, max, step } = scale(model)
  if (max === 1_000_000) return [128, 256, 500, 750, 872, 1000].map((k) => k * 1000)
  const values = [0.125, 0.25, 0.375, 0.5, 0.75, 1].map((f) => Math.max(min, Math.round(max * f / step) * step))
  return values.filter((n, i) => values.indexOf(n) === i)
}

export function estimate(input: number): string {
  const trigger = input - Math.max(16000, Math.ceil(input * 0.15))
  return trigger > 0 ? `约在 ${display(trigger)} 时自动压缩` : "窗口很小，可能很快触发压缩或超限"
}
