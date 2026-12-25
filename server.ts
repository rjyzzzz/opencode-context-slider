import { Plugin, Rpc } from "@opencode/plugin"
import { MIN_INPUT, PLUGIN, findModel, folder, validInput, windowsPath } from "./gui/limits.ts"
import type { Change, Entry, Snapshot } from "./gui/limits.ts"
import { key, loadOverrides, overrides, storageKey } from "./storage.ts"

const modelRef = {
  providerID: { type: "string", minLength: 1 },
  id: { type: "string", minLength: 1 },
} as const
const output = {
  type: "object",
  required: ["directory", "models"],
  additionalProperties: false,
  properties: {
    directory: { type: "string" },
    error: { type: "string" },
    models: {
      type: "array",
      items: {
        type: "object",
        required: ["providerID", "id", "input", "defaultInput", "custom"],
        additionalProperties: false,
        properties: {
          ...modelRef,
          input: { type: "integer" },
          defaultInput: { type: "integer" },
          custom: { type: "boolean" },
        },
      },
    },
  },
} as const

const rpc = Rpc.define({
  id: PLUGIN,
  methods: {
    status: { input: { type: "object", additionalProperties: false }, output },
    apply: {
      input: {
        type: "object",
        required: ["directory", "providerID", "id", "expected", "input"],
        additionalProperties: false,
        properties: {
          directory: { type: "string" },
          ...modelRef,
          expected: { type: "integer", minimum: 0 },
          input: { anyOf: [{ type: "integer", minimum: MIN_INPUT }, { type: "null" }] },
          confirmation: {
            type: "object", additionalProperties: false, required: ["input", "defaultInput"],
            properties: { input: { type: "integer" }, defaultInput: { type: "integer" } },
          },
        },
      },
      output,
    },
  },
  events: {},
})

// Some compatible endpoints omit type and give every entry the default text
// output capability. Only match distinctive model families, not words like "vision".
const nonChatFamily = /^(?:gpt-image-\d|chatgpt-image-latest|dall-e-\d|imagen-\d|sora-\d|text-embedding-(?:ada|\d)|whisper-\d|tts-\d|gpt-4o(?:-mini)?-(?:tts|transcribe))(?:[.\-_:]|$)/i

function isChat(model: {
  id: string; modelID?: string; enabled: boolean; type?: string; capabilities?: { output?: readonly string[] }
}) {
  if (!model.enabled || (model.type && model.type !== "chat")) return false
  const output = model.capabilities?.output
  if (output?.length && !output.includes("text")) return false
  if (model.type === "chat") return true
  return ![model.id, model.modelID].some((id) => id && nonChatFamily.test(id.slice(id.lastIndexOf("/") + 1)))
}

function windowSize(limit: { input?: number; context: number }): number {
  const input = limit.input ?? 0
  if (input > 0 && limit.context > 0) return Math.min(input, limit.context)
  return Math.max(0, input, limit.context)
}

export default Plugin.define({
  id: PLUGIN,
  async setup(ctx) {
    const directory = ctx.location.directory
    const store = storageKey(directory)
    let saved = await loadOverrides(ctx.storage, directory)

    const defaults = new Map<string, number>()
    await ctx.model.transform((editor) => {
      defaults.clear()
      for (const [modelKey, { providerID, id, input }] of saved) {
        const original = editor.get(providerID, id)
        if (!original || !isChat(original)) continue
        const base = windowSize(original.limit)
        if (!validInput(input, base)) continue
        defaults.set(modelKey, base)
        // Some providers include the output budget in the total; others report
        // input == context. Keep each model's original margin and output limit.
        const margin = Math.max(0, original.limit.context - base)
        editor.update(providerID, id, (draft) => {
          draft.limit.input = input
          draft.limit.context = Math.max(input + margin, draft.limit.output)
        })
      }
    })

    // Never serialize provider settings, headers, credentials or request bodies.
    async function status(): Promise<Snapshot> {
      const { data } = await ctx.model.list()
      const models: Entry[] = []
      for (const m of data) {
        if (!isChat(m)) continue
        const input = windowSize(m.limit)
        const modelKey = key(m)
        models.push({
          providerID: m.providerID, id: m.id, input,
          defaultInput: defaults.get(modelKey) ?? input, custom: defaults.has(modelKey),
        })
      }
      return { directory, models }
    }

    async function apply(change: Change): Promise<Snapshot> {
      const { providerID, id, input } = change
      const before = await status()
      const current = findModel(before.models, change)
      if (!current || folder(change.directory) !== folder(directory) ||
          (input !== null && !validInput(input, current.defaultInput)))
        return { ...before, error: "invalid" }
      if (current.input !== change.expected) return { ...before, error: "stale" }
      if (input !== null && input > current.defaultInput &&
          (change.confirmation?.input !== input || change.confirmation.defaultInput !== current.defaultInput))
        return { ...before, error: "confirmation-required" }

      // OpenCode replays transforms on a fresh catalog. Removing the override therefore
      // follows the actual provider default, even if a future release changes it.
      const modelKey = key(change)
      const previous = saved.get(modelKey)
      if (input === null) saved.delete(modelKey)
      else saved.set(modelKey, { providerID, id, input })
      try {
        await ctx.model.reload()
        const after = await status()
        const effective = findModel(after.models, change)
        if (!effective || (input !== null && effective.input !== input))
          throw new Error("override not effective")
        await ctx.storage.set(store, Array.from(saved.values()))
        return after
      } catch {
        if (previous === undefined) saved.delete(modelKey)
        else saved.set(modelKey, previous)
        await ctx.model.reload()
        return { ...(await status()), error: "not-applied" }
      }
    }

    // Two Windows spellings can have separate live OpenCode locations even
    // though they share plugin storage. Refresh before reads, writes and prompts.
    async function sync() {
      if (!windowsPath(directory)) return
      const latest = overrides(await ctx.storage.get(store))
      if (latest.size === saved.size && [...latest].every(([k, v]) => saved.get(k)?.input === v.input)) return
      const previous = saved
      saved = latest
      try {
        await ctx.model.reload()
      } catch (error) {
        saved = previous
        throw error
      }
    }

    let pending: Promise<void> = Promise.resolve()
    function serialize<T>(fn: () => Promise<T>) {
      const result = pending.then(sync).then(fn)
      pending = result.then(() => {}, () => {})
      return result
    }
    if (windowsPath(directory)) {
      // No prompt contents are needed. A storage error must not block a chat.
      await ctx.session.hook("prompt", () => serialize(() => Promise.resolve()).catch(() => {}))
    }
    await ctx.rpc.register(rpc, {
      status: () => serialize(status),
      apply: (input) => serialize(() => apply(input as Change)),
    })
  },
})
