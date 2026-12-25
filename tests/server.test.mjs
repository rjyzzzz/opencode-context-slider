import test from "node:test"
import assert from "node:assert/strict"
import plugin from "../server.ts"
import { STANDARD, FAST, parseK } from "../gui/limits.ts"

// Minimal model registry: just like OpenCode, replay registered transforms on a
// fresh copy each time. No service, credential, or model request is needed.
async function host(directory = "C:\\项目\\a", storage = new Map(), defaultInput = 272000) {
  const original = [STANDARD, FAST, "gpt-6.2-sol", FAST].map((id, i) => ({
    id, modelID: i === 2 ? id : STANDARD, providerID: i === 3 ? "other" : "openai",
    enabled: true, limit: { input: defaultInput, context: defaultInput + 128000, output: 128000 },
    settings: { apiKey: "never-return-this-field" },
  }))
  let data, transform, rpc
  const get = (provider, id) => data.find((m) => m.providerID === provider && m.id === id)
  const reload = async () => {
    data = structuredClone(original)
    transform({ get, update: (provider, id, fn) => fn(get(provider, id)) })
  }
  await plugin.setup({
    location: { directory },
    model: {
      transform: async (fn) => { transform = fn; await reload() },
      list: async () => ({ data }),
      reload,
    },
    storage: {
      get: async (k) => storage.get(k),
      set: async (k, v) => storage.set(k, v),
      remove: async (k) => storage.delete(k),
    },
    rpc: { register: async (_, handlers) => { rpc = handlers } },
  })
  return {
    rpc, get, storage, reload,
    apply: (inputK, id = FAST, expected = defaultInput) => rpc.apply({ directory, id, expected, inputK }),
  }
}

test("No override at startup; model metadata never leaves the plugin", async () => {
  const h = await host()
  assert.deepEqual((await h.rpc.status({})).models, [
    { id: STANDARD, input: 272000, custom: false },
    { id: FAST, input: 272000, custom: false },
  ])
  assert.equal(h.storage.size, 0)
})

test("An override survives a catalog refresh and preserves other limits", async () => {
  const h = await host()
  assert.equal((await h.apply(500)).error, undefined)
  await h.reload()
  assert.deepEqual(h.get("openai", FAST).limit, { input: 500000, context: 628000, output: 128000 })
  assert.equal(h.get("openai", STANDARD).limit.input, 272000)
  assert.equal(h.get("other", FAST).limit.input, 272000)
  assert.equal(h.get("openai", "gpt-6.2-sol").limit.input, 272000)
  await h.apply(872, STANDARD)
  assert.equal(h.get("openai", STANDARD).limit.context, 1000000)
  await h.apply(128, FAST, 500000)
  assert.equal(h.get("openai", FAST).limit.input, 128000)
})

test("Saved windows are directory-specific; reset follows a changed upstream default", async () => {
  const h = await host()
  await h.apply(510)
  const other = await host("C:\\项目\\b", h.storage)
  assert.equal(other.get("openai", FAST).limit.input, 272000)
  const next = await host(undefined, h.storage, 390000)
  assert.equal(next.get("openai", FAST).limit.input, 510000)
  const reset = await next.apply(null, FAST, 510000)
  assert.deepEqual(reset.models.find(m => m.id === FAST), { id: FAST, input: 390000, custom: false })
  assert.equal(h.storage.size, 0)
})

test("Reject out-of-range, wrong location, invalid model and stale writes", async () => {
  const h = await host()
  for (const k of [127, 873, 500.1, 0, "500", Infinity, undefined])
    assert.equal((await h.apply(k)).error, "invalid")
  assert.equal((await h.apply(400, "gpt-6.2-sol")).error, "invalid")
  assert.equal((await h.rpc.apply({ directory: "other", id: FAST, inputK: 400, expected: 272000 })).error, "invalid")
  assert.equal(h.storage.size, 0)
  const [first, second] = await Promise.all([h.apply(500), h.apply(872)])
  assert.equal(first.error, undefined)
  assert.equal(second.error, "stale")
  assert.equal(h.get("openai", FAST).limit.input, 500000)
})

test("A storage error rolls the registry back to its previous state", async () => {
  const h = await host()
  await h.apply(420)
  h.storage.set = () => { throw new Error("disk full") }
  assert.equal((await h.apply(872, FAST, 420000)).error, "not-applied")
  assert.equal(h.get("openai", FAST).limit.input, 420000)
  assert.deepEqual([...h.storage.values()], [420])
})

test("Field and slash input use integer thousands only", () => {
  for (const [s, n] of [["128", 128], [" 500K ", 500], ["872k", 872], ["631", 631]])
    assert.equal(parseK(s), n)
  for (const s of ["", "127", "873", "500.1", "500000", "1e2", "100M", "0xFF", "500KB"])
    assert.equal(parseK(s), undefined)
})
