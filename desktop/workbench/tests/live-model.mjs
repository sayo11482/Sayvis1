// Optional real-inference smoke test. It contacts ONLY the two loopback
// endpoints in the provider allowlist and writes into its own temporary dir.
// Set SAYVIS_LIVE_MODEL_ID to an exact local id (e.g. lmstudio|gguf-test-model)
// or to auto to opt in to routing after the task arrives. This never uses an
// online credential or model. Optional SAYVIS_LIVE_EXPECTED_ID verifies which
// exact local model was selected in auto mode.
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { WorkspaceStore } from '../core/store.mjs'
import { ProviderRegistry } from '../core/providers.mjs'
import { Workspace } from '../core/workspace.mjs'

const requested = process.env.SAYVIS_LIVE_MODEL_ID
const expected = process.env.SAYVIS_LIVE_EXPECTED_ID
if (!requested || (requested !== 'auto' && !/^(ollama|lmstudio)\|/.test(requested))) {
  throw new Error('Set SAYVIS_LIVE_MODEL_ID to auto or an explicitly chosen ollama|... or lmstudio|... model.')
}
if (expected && !/^(ollama|lmstudio)\|/.test(expected)) throw new Error('SAYVIS_LIVE_EXPECTED_ID must be a local model id.')
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-live-smoke-'))
const workspace = await new Workspace({ store: new WorkspaceStore(path.join(dir, 'state.json')),
  registry: new ProviderRegistry({ env: {} }) }).init()
try {
  if (requested !== 'auto') {
    const scan = await workspace.dispatch('models.scan')
    const model = scan.models.find(item => item.id === requested && item.kind === 'local')
    assert.ok(model, 'The explicitly selected local model was not discovered.')
    assert.equal(model.status, 'untested')
  }
  const started = Date.now()
  const task = process.env.SAYVIS_LIVE_TASK || 'برای آماده‌سازی یک جلسهٔ کاری کوچک، سه اقدام عملی کوتاه پیشنهاد کن.'
  const maxTokens = process.env.SAYVIS_LIVE_MAX_TOKENS ? Number(process.env.SAYVIS_LIVE_MAX_TOKENS) : 384
  // Auto intentionally starts without a prior scan, skill installation, or model test.
  await workspace.dispatch('job.start', { task, modelId: requested, maxTokens })
  await workspace.waitForIdle()
  const job = workspace.snapshot().job
  assert.ok(['done', 'needs_review'].includes(job.status), `Mission failed: ${job.error}`)
  assert.equal(job.routing.phase, 'selected')
  assert.equal(job.routing.mode, requested === 'auto' ? 'auto' : 'manual')
  const selected = job.routing.attempts.find(attempt => attempt.status === 'selected')
  assert.ok(selected && /^(ollama|lmstudio)\|/.test(selected.id), 'No verified local selection was recorded.')
  if (expected || requested !== 'auto') assert.equal(selected.id, expected || requested)
  assert.equal(job.steps.length, 4)
  for (const step of job.steps) {
    assert.equal(step.status, 'done')
    assert.ok(step.output.trim().length > 0, `${step.id}: no visible answer`)
    assert.ok(!/^<think>/i.test(step.output), `${step.id}: only reasoning was returned`)
  }
  const normalized = job.steps.map(step => step.output.normalize('NFC').replace(/\s+/gu, ' ').trim())
  const distinct = new Set(normalized).size
  const flagged = job.steps.filter(step => step.duplicateOf || step.repeatedListItems || step.repeatedPhrase).length
  assert.equal(job.status, flagged || job.contextWarning || job.outputWarning ? 'needs_review' : 'done')
  for (let i = 0; i < normalized.length; i++) {
    const exact = normalized.slice(0, i).indexOf(normalized[i])
    if (exact >= 0) {
      assert.equal(job.steps[i].duplicateOf, exact + 1)
      assert.equal(job.steps[i].duplicateKind, 'exact')
    } else if (job.steps[i].duplicateOf) {
      assert.equal(job.steps[i].duplicateKind, 'overlap')
      assert.ok(job.steps[i].duplicateOf <= i)
    }
  }
  console.log(`PASS: ${job.routing.mode} selection, real local code challenge and 4/4 inference calls via ${selected.id} in ${((Date.now() - started) / 1000).toFixed(1)}s.`)
  if (requested === 'auto') console.log(`Heuristic topic: ${job.routing.topic}; local candidates: ${job.routing.considered}; reason: ${job.routing.reason}`)
  console.log(`Visible response sizes: ${job.steps.map(step => step.output.length).join(', ')} characters; exactly distinct: ${distinct}/4; stages with repeated text: ${flagged}; output-limited stages: ${job.steps.filter(step => step.outputLimited).length}; status: ${job.status}.`)
  if (job.status === 'needs_review') {
    console.warn('WARNING: repeated text, limited output, or truncated context needs review; role differentiation has not been demonstrated.')
    if (process.env.SAYVIS_LIVE_REQUIRE_CLEAN === '1') process.exitCode = 2
  }
  if (process.env.SAYVIS_LIVE_SHOW_OUTPUT === '1') {
    job.steps.forEach(step => console.log(`\n--- ${step.id} ---\n${step.output}`))
  }
  console.log('Different text does not prove quality. No Windows/GPU or provider authenticity claim is implied.')
} finally {
  await workspace.close()
  await fs.rm(dir, { recursive: true, force: true })
}
