import { Plugin, Rpc } from "@opencode/plugin"
import { FAST, MAX_K, MIN_K, PLUGIN, STANDARD, isAstra, validK } from "./gui/limits.ts"
import type { Change, Entry, ModelId, Snapshot } from "./gui/limits.ts"

const modelID = { type: "string", enum: [STANDARD, FAST] } as const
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
        required: ["id", "input", "custom"],
        additionalProperties: false,
        properties: { id: modelID, input: { type: "integer" }, custom: { type: "boolean" } },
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
        required: ["directory", "id", "expected", "inputK"],
        additionalProperties: false,
        properties: {
          directory: { type: "string" },
          id: modelID,
          expected: { type: "integer", minimum: 1 },
          inputK: { anyOf: [{ type: "integer", minimum: MIN_K, maximum: MAX_K }, { type: "null" }] },
        },
      },
      output,
    },
  },
  events: {},
})

export default Plugin.define({
  id: PLUGIN,
  async setup(ctx) {
    const directory = ctx.location.directory
    // Plugin storage can be shared across locations. Never key solely by model.
    const key = (id: ModelId) => `v1/${encodeURIComponent(directory)}/${id}`
    const saved = new Map<ModelId, number>()
    for (const id of [STANDARD, FAST] as const) {
      const k = await ctx.storage.get(key(id))
      if (validK(k)) saved.set(id, k)
    }

    await ctx.model.transform((editor) => {
      for (const [id, k] of saved) {
        const original = editor.get("openai", id)
        if (!original || !isAstra(original.modelID)) continue
        editor.update("openai", id, (draft) => {
          draft.limit.input = k * 1000
          draft.limit.context = draft.limit.input + draft.limit.output
        })
      }
    })

    // Project only the numeric limits. Never serialize model settings or credentials.
    async function status(): Promise<Snapshot> {
      const { data } = await ctx.model.list()
      const models: Entry[] = []
      for (const m of data) {
        if (m.providerID !== "openai" || !m.enabled || !isAstra(m.id) || !isAstra(m.modelID)) continue
        const input = Math.min(m.limit.input ?? m.limit.context, m.limit.context)
        models.push({ id: m.id, input, custom: saved.has(m.id) })
      }
      return { directory, models }
    }

    async function apply(change: Change): Promise<Snapshot> {
      const { id, inputK } = change
      const before = await status()
      const current = before.models.find((m) => m.id === id)
      if (!isAstra(id) || (inputK !== null && !validK(inputK)) || change.directory !== directory)
        return { ...before, error: "invalid" }
      if (!current || current.input !== change.expected) return { ...before, error: "stale" }

      // OpenCode replays transforms on a fresh catalog. Removing the override therefore
      // follows the actual provider default, even if a future release changes it.
      const previous = saved.get(id)
      if (inputK === null) saved.delete(id)
      else saved.set(id, inputK)
      try {
        await ctx.model.reload()
        const after = await status()
        const effective = after.models.find((m) => m.id === id)
        if (!effective || (inputK !== null && effective.input !== inputK * 1000))
          throw new Error("override not effective")
        if (inputK === null) await ctx.storage.remove(key(id))
        else await ctx.storage.set(key(id), inputK)
        return after
      } catch {
        if (previous === undefined) saved.delete(id)
        else saved.set(id, previous)
        await ctx.model.reload()
        return { ...(await status()), error: "not-applied" }
      }
    }

    // Do not let another window read a provisional value or race a write.
    let pending: Promise<void> = Promise.resolve()
    function serialize(fn: () => Promise<Snapshot>) {
      const result = pending.then(fn)
      pending = result.then(() => {}, () => {})
      return result
    }
    await ctx.rpc.register(rpc, {
      status: () => serialize(status),
      apply: (input) => serialize(() => apply(input as Change)),
    })
  },
})
