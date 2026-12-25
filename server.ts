import { Plugin, Rpc } from "@opencode/plugin"
import { MAX_INPUT, PLUGIN, findModel, validInput } from "./gui/limits.ts"
import type { Change, Entry, ModelRef, Snapshot } from "./gui/limits.ts"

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
          input: { anyOf: [{ type: "integer", minimum: 1, maximum: MAX_INPUT }, { type: "null" }] },
        },
      },
      output,
    },
  },
  events: {},
})

type Override = ModelRef & { input: number }
const key = ({ providerID, id }: ModelRef) => JSON.stringify([providerID, id])

function isChat(model: { enabled: boolean; type?: string; capabilities?: { output?: readonly string[] } }) {
  if (!model.enabled) return false
  // OpenAI-compatible and local models may omit type in the v2 catalog.
  if (model.type) return model.type === "chat"
  const output = model.capabilities?.output
  return !output?.length || output.includes("text")
}

function windowSize(limit: { input?: number; context: number }): number {
  const input = limit.input ?? 0
  if (input > 0 && limit.context > 0) return Math.min(input, limit.context)
  return Math.max(0, input, limit.context)
}

function isOverride(value: unknown): value is Override {
  if (!value || typeof value !== "object") return false
  const ref = value as Partial<Override>
  return typeof ref.id === "string" && !!ref.id &&
    typeof ref.providerID === "string" && !!ref.providerID && validInput(ref.input)
}

export default Plugin.define({
  id: PLUGIN,
  async setup(ctx) {
    const directory = ctx.location.directory
    const scope = encodeURIComponent(directory)
    const storageKey = `v2/${scope}`
    const saved = new Map<string, Override>()
    const stored = await ctx.storage.get(storageKey)
    if (Array.isArray(stored)) {
      for (const record of stored) {
        if (isOverride(record)) saved.set(key(record), record)
      }
    } else if (stored === undefined) {
      // v1 stored two OpenAI overrides in thousands of tokens. An empty v2 list
      // represents an explicit reset and must not revive those legacy settings.
      for (const id of ["gpt-6.3-astra", "gpt-6.3-astra-fast"]) {
        const k = await ctx.storage.get(`v1/${scope}/${id}`)
        if (typeof k !== "number" || !Number.isInteger(k) || k < 128 || k > 872) continue
        const record = { providerID: "openai", id, input: k * 1000 }
        saved.set(key(record), record)
      }
    }

    const defaults = new Map<string, number>()
    await ctx.model.transform((editor) => {
      defaults.clear()
      for (const [modelKey, { providerID, id, input }] of saved) {
        const original = editor.get(providerID, id)
        if (!original || !isChat(original)) continue
        const base = windowSize(original.limit)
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
          defaultInput: defaults.get(modelKey) ?? input, custom: saved.has(modelKey),
        })
      }
      return { directory, models }
    }

    async function apply(change: Change): Promise<Snapshot> {
      const { providerID, id, input } = change
      const before = await status()
      const current = findModel(before.models, change)
      if (!current || (input !== null && !validInput(input)) || change.directory !== directory)
        return { ...before, error: "invalid" }
      if (current.input !== change.expected) return { ...before, error: "stale" }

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
        await ctx.storage.set(storageKey, Array.from(saved.values()))
        return after
      } catch {
        if (previous === undefined) saved.delete(modelKey)
        else saved.set(modelKey, previous)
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
