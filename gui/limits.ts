export const PLUGIN = "astra-context"
export const STANDARD = "gpt-6.3-astra"
export const FAST = "gpt-6.3-astra-fast"
export const MIN_K = 128
export const MAX_K = 872
export const PRESETS = [128, 272, 400, 500, 700, 872]

export const display = (tokens: number) => `${Math.round(tokens / 100) / 10}K`
export const folder = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "")

export type ModelId = typeof STANDARD | typeof FAST
export type Entry = { id: ModelId; input: number; custom: boolean }
export type Snapshot = { directory: string; models: Entry[]; error?: string }
export type Change = { directory: string; id: ModelId; expected: number; inputK: number | null }

export function isAstra(id: unknown): id is ModelId {
  return id === STANDARD || id === FAST
}

export function validK(k: unknown): k is number {
  return typeof k === "number" && Number.isInteger(k) && k >= MIN_K && k <= MAX_K
}

// In this control, 1K always means 1,000 tokens. A slash argument only fills the dialog.
export function parseK(text: string): number | undefined {
  const digits = text.trim().replace(/[kK]$/, "")
  if (!/^[0-9]{3}$/.test(digits)) return
  const k = Number(digits)
  return validK(k) ? k : undefined
}
