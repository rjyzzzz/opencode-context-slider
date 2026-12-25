import type { Plugin } from "@opencode/plugin"
import { MIN_INPUT, folder, windowsPath } from "./gui/limits.ts"
import type { ModelRef } from "./gui/limits.ts"

type Storage = Plugin.Context["storage"]
export type Override = ModelRef & { input: number }
export const key = ({ providerID, id }: ModelRef) => JSON.stringify([providerID, id])
export const storageKey = (directory: string) => `v3/${encodeURIComponent(folder(directory))}`

export function overrides(rows: unknown) {
  const saved = new Map<string, Override>()
  if (!Array.isArray(rows)) return saved
  for (const row of rows) {
    if (!row || typeof row !== "object") continue
    const { id, providerID, input } = row
    if (typeof id !== "string" || !id || typeof providerID !== "string" || !providerID) continue
    // The per-model bounds are checked against the fresh catalog in the transform.
    if (!Number.isSafeInteger(input) || input < MIN_INPUT) continue
    saved.set(key({ providerID, id }), { providerID, id, input })
  }
  return saved
}

// Old releases keyed by the raw directory. Check the exact spelling first, then
// look for aliases so opening C:\MYAPP first can migrate C:\MyApp's settings.
export async function loadOverrides(storage: Storage, directory: string) {
  const target = storageKey(directory)
  const current = await storage.get(target)
  if (Array.isArray(current)) return overrides(current)

  const scope = encodeURIComponent(directory)
  let previous = await storage.get(`v2/${scope}`)
  const legacy = new Map<string, number>()
  if (!Array.isArray(previous) && windowsPath(directory)) {
    let after: string | undefined
    do {
      const page = await storage.scan({ prefix: "v", limit: 100, after })
      for (const row of page.entries) {
        const [version, path, id] = row.key.split("/")
        if (!path || (version !== "v1" && version !== "v2")) continue
        try {
          if (folder(decodeURIComponent(path)) !== folder(directory)) continue
        } catch {
          continue
        }
        if (version === "v2" && Array.isArray(row.value)) {
          previous = row.value
          break
        }
        if (version === "v1" && id && typeof row.value === "number") legacy.set(id, row.value)
      }
      after = page.next
    } while (after && !Array.isArray(previous))
  }
  // An empty v2 list represents an explicit reset; never revive v1 in that case.
  const saved = overrides(previous)
  if (!Array.isArray(previous)) {
    for (const id of ["gpt-6.3-astra", "gpt-6.3-astra-fast"]) {
      const k = (await storage.get(`v1/${scope}/${id}`)) ?? legacy.get(id)
      if (typeof k !== "number" || !Number.isInteger(k) || k < 128 || k > 872) continue
      const record = { providerID: "openai", id, input: k * 1000 }
      saved.set(key(record), record)
    }
  }
  if (saved.size || Array.isArray(previous)) await storage.set(target, [...saved.values()])
  return saved
}
