import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import { promises as fs } from 'node:fs'
import { pullRecommendedModel } from '../core/model-download.mjs'
import { WorkspaceStore } from '../core/store.mjs'
import { ProviderRegistry } from '../core/providers.mjs'
import { Workspace } from '../core/workspace.mjs'

const modelId = 'qwen2.5-coder:1.5b'
const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
const streamResponse = chunks => new Response(new ReadableStream({ start(controller) {
  for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
  controller.close()
} }))
async function fixture(fetcher, extra = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-pull-'))
  const workspace = await new Workspace({ store: new WorkspaceStore(path.join(dir, 'state.json')),
    registry: new ProviderRegistry({ fetcher, env: {} }), ...extra }).init()
  return { workspace, async close() { await workspace.close(); await fs.rm(dir, { recursive: true, force: true }) } }
}

test('Ollama pull parses bounded fragmented progress and requires an explicit success', async () => {
  const requests = [], progress = []
  await pullRecommendedModel({ modelId, endpoint: 'http://127.0.0.1:11434',
    fetcher: async (url, options) => { requests.push({ url, options }); return streamResponse([
      '{"status":"pulling a', 'bc","total":100,"completed":40}\n{"status":"verifying sha256 digest"}\n', '{"status":"success"}\n',
    ]) }, onProgress: item => progress.push(item) })
  assert.equal(requests[0].url, 'http://127.0.0.1:11434/api/pull')
  assert.deepEqual(JSON.parse(requests[0].options.body), { model: modelId, stream: true })
  assert.equal(requests[0].options.redirect, 'error')
  assert.deepEqual(progress[0], { stage: 'pulling', total: 100, completed: 40 })
  assert.equal(progress.at(-1).stage, 'success')
  await assert.rejects(pullRecommendedModel({ modelId, endpoint: 'http://local.invalid', fetcher: async () => streamResponse(['{"status":"pulling"}\n']) }), /موفق/)
  await assert.rejects(pullRecommendedModel({ modelId, endpoint: 'http://local.invalid', fetcher: async () => streamResponse(['x'.repeat(17000)]) }), /بیش از حد/)
  await assert.rejects(pullRecommendedModel({ modelId, endpoint: 'http://local.invalid', fetcher: async () => streamResponse(['{"error":"not found"}\n']) }), /ناموفق/)
  await assert.rejects(pullRecommendedModel({ modelId: 'unknown:latest', endpoint: 'http://local.invalid', fetcher: async () => { throw new Error('must not run') } }), /معتبر/)
})

test('workspace downloads only with owner approval, locks missions, and rescans after reported success', async () => {
  const calls = []
  let bodyController
  const fetcher = async (url, options = {}) => {
    calls.push({ url, options })
    if (url.endsWith('/api/pull')) {
      const stream = new ReadableStream({ start(controller) { bodyController = controller } })
      return new Response(stream)
    }
    if (url.endsWith('/api/tags')) return json({ models: [{ name: modelId }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    throw new Error('unexpected endpoint')
  }
  const f = await fixture(fetcher)
  try {
    await assert.rejects(f.workspace.dispatch('models.pull', { modelId }), /تأیید/)
    await assert.rejects(f.workspace.dispatch('models.pull', { modelId: 'other', approved: true }), /معتبر/)
    assert.equal(calls.length, 0)
    const started = await f.workspace.dispatch('models.pull', { modelId, approved: true })
    assert.equal(started.modelPull.status, 'running')
    await assert.rejects(f.workspace.dispatch('company.start', { task: 'x' }), /دریافت/)
    await assert.rejects(f.workspace.dispatch('models.scan'), /دریافت/)
    bodyController.enqueue(new TextEncoder().encode('{"status":"pulling layer","total":100,"completed":55}\n'))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(f.workspace.snapshot().modelPull.completed, 55)
    bodyController.enqueue(new TextEncoder().encode('{"status":"success"}\n'))
    bodyController.close()
    await f.workspace.waitForIdle()
    const state = f.workspace.snapshot()
    assert.equal(state.modelPull.status, 'done')
    assert.equal(state.modelPull.warning, '')
    assert.ok(state.models.some(model => model.id === `ollama|${modelId}` && model.status === 'untested'))
    assert.ok(calls.every(({ url }) => url.startsWith('http://127.0.0.1:')))
  } finally { await f.close() }
})

test('cancellation and preview never claim a successful download', async () => {
  const f = await fixture(async (_url, options) => new Response(new ReadableStream({ start(controller) {
    options.signal.addEventListener('abort', () => controller.error(new Error('aborted')), { once: true })
  } })))
  try {
    await f.workspace.dispatch('models.pull', { modelId, approved: true })
    await f.workspace.dispatch('models.pull.cancel')
    await f.workspace.waitForIdle()
    assert.equal(f.workspace.snapshot().modelPull.status, 'cancelled')
    assert.match(f.workspace.snapshot().modelPull.error, /ممکن است/)
  } finally { await f.close() }
  let calls = 0
  const preview = await fixture(async () => { calls++; throw new Error('unexpected') }, { preview: true })
  try {
    for (const method of ['models.pull', 'models.pull.cancel']) await assert.rejects(preview.workspace.dispatch(method, { modelId, approved: true }), /پیش‌نمایش/)
    assert.equal(calls, 0)
  } finally { await preview.close() }
})
