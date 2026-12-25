import test from "node:test"
import assert from "node:assert/strict"
import plugin from "../server.ts"
import {
  MAX_INPUT, bounds, display, estimate, findModel, folder, parseK, prepareChange, presets, scale,
} from "../gui/limits.ts"

const directory = "C:\\项目\\a"
const fast = { providerID: "openai", id: "gpt-6.3-astra-fast" }
const standard = { providerID: "openai", id: "gpt-6.3-astra" }
const local = { providerID: "local", id: "vendor/小模型:latest" }
const mirror = { providerID: "gateway", id: local.id }
const other = { providerID: "gateway", id: "chat" }
const unknown = { providerID: "local", id: "unreported" }

// Replay the transforms on a new catalog, as OpenCode does on model.reload().
async function host({ dir = directory, storage = new Map(), base = 272000 } = {}) {
  const original = [
    ...[standard, fast].map((ref) => ({
      ...ref, type: "chat", modelID: standard.id, limit: { input: base, context: base + 128000, output: 128000 },
    })),
    { ...local, limit: { context: 32768, output: 8192 }, capabilities: { output: ["text"] } },
    { ...mirror, type: "chat", limit: { input: 1048576, context: 1048576, output: 65536 } },
    { ...other, type: "chat", limit: { input: 200000, context: 128000, output: 16000 } },
    { ...unknown, limit: { context: 0, output: 4096 } },
    { ...fast, id: "disabled", enabled: false, type: "chat" },
    { ...fast, id: "image", type: "image" },
    { ...fast, id: "embed", type: "embedding" },
    { ...fast, id: "audio-only", capabilities: { output: ["audio"] } },
    { ...fast, id: "gpt-image-2.6-flare", capabilities: { output: ["text"] } },
    { ...fast, id: "image-alias", modelID: "vendor/gpt-image-2.6-sunburst", capabilities: { output: ["text"] } },
    { ...fast, id: "text-embedding-3-small", capabilities: { output: ["text"] } },
    { ...fast, id: "vision-image-chat", capabilities: { output: ["text", "image"] } },
  ].map((m) => ({
    enabled: true, modelID: m.id, limit: { context: 200000, output: 8192 },
    settings: { apiKey: "never-return-this-field" }, headers: { test: "never-leak" }, ...m,
  }))
  let data, transform, rpc, onPrompt
  const get = (ref) => findModel(data, ref)
  const reload = async () => {
    data = structuredClone(original)
    transform({
      get: (providerID, id) => get({ providerID, id }),
      update: (providerID, id, fn) => fn(get({ providerID, id })),
    })
  }
  await plugin.setup({
    location: { directory: dir },
    model: {
      transform: async (fn) => { transform = fn; await reload() },
      list: async () => ({ data }),
      reload,
    },
    storage: {
      get: async (key) => storage.get(key),
      set: async (key, value) => storage.set(key, structuredClone(value)),
      scan: async ({ prefix, after }) => {
        const keys = [...storage.keys()].filter(k => k.startsWith(prefix) && (!after || k > after)).sort()
        // One entry per page exercises migration across cursors.
        const entries = keys.slice(0, 1).map(key => ({ key, value: storage.get(key) }))
        return { entries, next: keys.length > 1 ? keys[0] : undefined }
      },
    },
    session: { hook: async (kind, fn) => { assert.equal(kind, "prompt"); onPrompt = fn } },
    rpc: { register: async (_, handlers) => { rpc = handlers } },
  })
  return {
    rpc, get, storage, reload,
    prompt: () => onPrompt(),
    apply: async (ref, input, expected) => {
      const entry = findModel((await rpc.status({})).models, ref)
      const change = { directory: dir, ...ref, input, expected }
      if (entry && typeof input === "number" && input > entry.defaultInput)
        change.confirmation = { input, defaultInput: entry.defaultInput }
      return rpc.apply(change)
    },
    entry: async (ref) => findModel((await rpc.status({})).models, ref),
  }
}

test("All enabled chat models appear, including aliases and models without a type", async () => {
  const h = await host()
  const { models } = await h.rpc.status({})
  assert.deepEqual(models.map(({ providerID, id }) => ({ providerID, id })),
    [standard, fast, local, mirror, other, unknown, { ...fast, id: "vision-image-chat" }])
  for (const m of models) {
    assert.deepEqual(Object.keys(m).sort(), ["custom", "defaultInput", "id", "input", "providerID"])
    assert.equal(m.defaultInput, m.input)
    assert.equal(m.custom, false)
  }
  assert.equal(h.storage.size, 0)
})

test("The same model ID on two providers has independent settings and output limits", async () => {
  const h = await host()
  await h.apply(local, 49152, 32768)
  assert.deepEqual(h.get(local).limit, { input: 49152, context: 49152, output: 8192 })
  assert.equal(h.get(mirror).limit.input, 1048576)
  await h.apply(mirror, 1500000, 1048576)
  await h.reload()
  assert.equal(h.get(local).limit.input, 49152)
  assert.deepEqual(h.get(mirror).limit, { input: 1500000, context: 1500000, output: 65536 })
  assert.equal((await h.entry(local)).defaultInput, 32768)
  await h.apply(local, null, 49152)
  assert.deepEqual(h.get(local).limit, { context: 32768, output: 8192 })
  assert.equal(h.get(mirror).limit.input, 1500000)
})

test("Existing input margins and aliases survive reloads", async () => {
  const h = await host()
  await h.apply(fast, 500000, 272000)
  await h.reload()
  assert.deepEqual(h.get(fast).limit, { input: 500000, context: 628000, output: 128000 })
  assert.equal(h.get(standard).limit.input, 272000)
  await h.apply(standard, 872000, 272000)
  assert.equal(h.get(standard).limit.context, 1000000)
  assert.equal(h.get(fast).limit.input, 500000)
})

test("Zero or conflicting provider input limits can be set and restored", async () => {
  const h = await host()
  assert.equal((await h.entry(other)).input, 128000)
  assert.equal((await h.entry(unknown)).input, 0)
  await h.apply(unknown, 64000, 0)
  assert.equal((await h.entry(unknown)).input, 64000)
  await h.apply(unknown, null, 64000)
  assert.equal((await h.entry(unknown)).input, 0)
})

test("Saved windows are directory-specific and reset follows the refreshed provider", async () => {
  const h = await host()
  await h.apply(fast, 510000, 272000)
  await h.apply(local, 64000, 32768)
  const b = await host({ dir: "C:\\项目\\b", storage: h.storage })
  assert.equal(b.get(fast).limit.input, 272000)
  const next = await host({ storage: h.storage, base: 390000 })
  assert.equal(next.get(fast).limit.input, 510000)
  await next.apply(fast, null, 510000)
  assert.deepEqual(await next.entry(fast), { ...fast, input: 390000, defaultInput: 390000, custom: false })
  assert.equal(next.get(local).limit.input, 64000)
})

test("v1 Astra values migrate from K once, and an explicit reset stays reset", async () => {
  const oldKey = (ref) => `v1/${encodeURIComponent(directory)}/${ref.id}`
  const storage = new Map([[oldKey(fast), 500], [oldKey(standard), 872]])
  const h = await host({ storage })
  assert.equal(h.get(fast).limit.input, 500000)
  assert.equal(h.get(standard).limit.input, 872000)
  await h.apply(fast, null, 500000)
  await h.apply(standard, null, 872000)
  const next = await host({ storage })
  assert.equal(next.get(fast).limit.input, 272000)
  assert.equal(next.get(standard).limit.input, 272000)
})

test("Reject malformed input, non-chat models, wrong location and concurrent stale writes", async () => {
  const h = await host()
  for (const n of [-1, 0, 0.5, MAX_INPUT + 1, "500", Infinity, undefined])
    assert.equal((await h.apply(fast, n, 272000)).error, "invalid")
  for (const id of ["disabled", "embed", "image", "audio-only", "image-alias", "gpt-image-2.6-flare",
    "text-embedding-3-small", "unknown", "__proto__"])
    assert.equal((await h.apply({ ...fast, id }, 500000, 200000)).error, "invalid")
  assert.equal((await h.rpc.apply({ directory: "other", ...fast, input: 400000, expected: 272000 })).error, "invalid")
  assert.equal(h.storage.size, 0)
  const [first, second] = await Promise.all([h.apply(fast, 500000, 272000), h.apply(fast, 872000, 272000)])
  assert.equal(first.error, undefined)
  assert.equal(second.error, "stale")
  assert.equal(h.get(fast).limit.input, 500000)
})

test("Storage failure restores the last confirmed registry and settings", async () => {
  const h = await host()
  await h.apply(fast, 420000, 272000)
  h.storage.set = () => { throw new Error("disk full") }
  assert.equal((await h.apply(fast, 872000, 420000)).error, "not-applied")
  assert.equal(h.get(fast).limit.input, 420000)
  assert.deepEqual([...h.storage.values()], [[{ ...fast, input: 420000 }]])
})

test("Precise input and slider ranges handle small, fractional K and large windows", () => {
  for (const [s, n] of [["8", 8000], [" 500K ", 500000], ["32.768k", 32768], ["1048.576", 1048576]])
    assert.equal(parseK(s), n)
  for (const s of ["", "0", "-1", "500.1234", "500000", "1e2", "100M", "0xFF", "500KB"])
    assert.equal(parseK(s), undefined)
  for (const n of [4096, 32768, 272000, 1048576, 2000000]) {
    const m = { input: n, defaultInput: n }
    const { min, max } = scale(m)
    assert.ok(min <= n && max >= n)
    assert.ok(presets(m).every((v) => v >= min && v <= max))
  }
  assert.match(estimate(500000), /425K/)
  assert.match(estimate(32768), /16.8K/)
  assert.deepEqual(presets({ defaultInput: 32768, input: 32768 }), [16000, 24000, 32000, 48000, 64000])
  assert.doesNotMatch(estimate(8192), /-\d/)
  assert.equal(display(2048000), "2.05M")
})

test("Windows drive and UNC aliases share settings while POSIX directories stay distinct", async () => {
  assert.equal(folder("D:\\Project\\Demo\\"), folder("d:/PROJECT/demo"))
  assert.equal(folder("\\\\Server\\Share\\Test"), folder("//server/share/test/"))
  assert.notEqual(folder("/work/Test"), folder("/work/test"))
  assert.equal(folder("/"), "/")
  const a = await host({ dir: "D:\\Project\\Demo" })
  const b = await host({ dir: "d:/project/DEMO/", storage: a.storage })
  await a.apply(fast, 500000, 272000)
  assert.equal((await b.entry(fast)).input, 500000)
  assert.equal((await b.apply(fast, 600000, 272000)).error, "stale")
  await b.apply(local, 64000, 32768)
  await a.prompt()
  assert.equal(a.get(local).limit.input, 64000)
  assert.equal(a.get(fast).limit.input, 500000)
  await b.apply(fast, null, 500000)
  assert.equal((await a.entry(fast)).input, 272000)
  assert.equal((await host({ dir: "D:\\PROJECT\\DEMO", storage: a.storage })).get(local).limit.input, 64000)
})

test("v2 settings survive opening a Windows folder under a different spelling first", async () => {
  const storage = new Map([
    ["v2/%broken", []],
    [`v2/${encodeURIComponent("D:\\Project\\Demo")}`, [{ ...fast, input: 500000 }]],
  ])
  const alias = await host({ dir: "D:\\PROJECT\\demo", storage })
  assert.equal(alias.get(fast).limit.input, 500000)
  await alias.apply(fast, null, 500000)
  const original = await host({ dir: "D:\\Project\\Demo", storage })
  assert.equal(original.get(fast).limit.input, 272000)
  assert.equal((await original.entry(fast)).custom, false)
})

test("Reject unsafe typed, RPC and persisted windows; keep smaller local defaults", async () => {
  const h = await host()
  for (const text of ["0.001", "0.5", "1", "31.999", "32768", "100000"])
    assert.equal(parseK(text, 272000), undefined)
  for (const n of [1, 500, 31999, 100000000])
    assert.equal((await h.apply(fast, n, 272000)).error, "invalid")
  assert.equal(h.storage.size, 0)
  assert.equal(parseK("32", 272000), 32000)
  assert.equal(parseK("8", 16384), 8000)
  assert.equal(parseK("4.096", 4096), 4096)
  assert.equal(parseK("4096", 4194304), 4096000)
  assert.equal(bounds(4194304).max, 4194304)
  const storage = new Map([[`v2/${encodeURIComponent(directory)}`, [
    { ...fast, input: 100000000 }, { ...standard, input: 1 }, { ...local, input: 8000 },
  ]]])
  const repaired = await host({ storage })
  assert.equal(repaired.get(fast).limit.input, 272000)
  assert.equal(repaired.get(standard).limit.input, 272000)
  assert.equal(repaired.get(local).limit.input, undefined)
})

test("A manual value beyond the initial track expands it and keeps a continuous drag", () => {
  const model = { input: 272000, defaultInput: 272000 }
  const initial = scale(model)
  const extended = scale(model, parseK("1500", model.defaultInput))
  assert.equal(initial.max, 1000000)
  assert.equal(extended.max, 2000000)
  assert.equal(scale(model, Math.max(extended.max, 1486000)).max, 2000000)
  assert.equal(scale({ ...model, input: 1500000 }).max, extended.max)
  assert.equal(scale({ input: 32768, defaultInput: 32768 }, 128000).max, 128000)
  assert.equal(scale(model, 100000000).max, MAX_INPUT)
})

test("Confirmation is per change, including unknown limits, and enforced on the server", async () => {
  const h = await host()
  const entry = await h.entry(fast)
  const cancel = async () => false
  const never = async () => assert.fail("Unnecessary confirmation")
  assert.equal(await prepareChange(directory, entry, 500000, cancel), undefined)
  assert.equal(await prepareChange(directory, await h.entry(unknown), 32000, cancel), undefined)
  assert.equal(await prepareChange(directory, entry, 1, never), undefined)
  assert.equal((await prepareChange(directory, entry, 128000, never)).confirmation, undefined)
  assert.equal((await prepareChange(directory, entry, null, never)).confirmation, undefined)
  const approved = await prepareChange(directory, entry, 500000, async opts => {
    assert.match(opts.body, /272K.*500K/)
    assert.match(opts.body, /gpt-6\.3-astra-fast/)
    return true
  })
  for (const confirmation of [undefined, { input: 600000, defaultInput: 272000 },
    { input: 500000, defaultInput: 300000 }]) {
    assert.equal((await h.rpc.apply({ ...approved, confirmation })).error, "confirmation-required")
  }
  assert.equal(h.storage.size, 0)
  assert.equal((await h.rpc.apply(approved)).error, undefined)
  assert.equal(h.get(fast).limit.input, 500000)
})
