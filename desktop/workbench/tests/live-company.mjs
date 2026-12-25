// Optional real-inference company smoke test. Contacts ONLY the provider
// loopback allowlist and writes to a disposable directory. It does not install,
// start, download or impersonate a model service. Response quality is not tested.
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { COMPANY_IDS } from '../core/company.mjs'
import { WorkspaceStore } from '../core/store.mjs'
import { ProviderRegistry } from '../core/providers.mjs'
import { Workspace } from '../core/workspace.mjs'

const requested = process.env.SAYVIS_LIVE_MODEL_ID
if (!requested || (requested !== 'auto' && !/^(ollama|lmstudio)\|/.test(requested))) {
  throw new Error('Set SAYVIS_LIVE_MODEL_ID to auto or an explicitly chosen ollama|... or lmstudio|... model.')
}
const expected = process.env.SAYVIS_LIVE_EXPECTED_ID
if (expected && !/^(ollama|lmstudio)\|/.test(expected)) throw new Error('SAYVIS_LIVE_EXPECTED_ID must be a local model id.')
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-company-live-'))
const workspace = await new Workspace({ store: new WorkspaceStore(path.join(dir, 'state.json')),
  registry: new ProviderRegistry({ env: {} }) }).init()
try {
  if (requested !== 'auto') {
    const scan = await workspace.dispatch('models.scan')
    assert.ok(scan.models.find(item => item.id === requested && item.kind === 'local'), 'The selected local model was not discovered.')
  }
  const started = Date.now()
  const task = process.env.SAYVIS_LIVE_TASK || 'برای یک کسب‌وکار کوچک، پیشنهادهای کوتاه و هماهنگ برای سایت، شبکه، هوش مصنوعی، عکس و اینستاگرام بده.'
  const maxTokens = process.env.SAYVIS_LIVE_MAX_TOKENS ? Number(process.env.SAYVIS_LIVE_MAX_TOKENS) : 384
  await workspace.dispatch('company.start', { task, scope: 'all', modelId: requested, maxTokens })
  await workspace.waitForIdle()
  const { job, company } = workspace.snapshot()
  assert.ok(['done', 'needs_review'].includes(job.status), `Company mission failed (${job.phase}): ${job.error}`)
  assert.equal(job.phase, 'finished')
  assert.deepEqual(job.specialists, COMPANY_IDS)
  assert.deepEqual(job.steps.map(step => step.agent), [...COMPANY_IDS, 'instagram', 'arena'])
  assert.ok(job.steps.every(step => step.status === 'done' && step.output.trim() && step.model), 'Some roles did not return text.')
  assert.ok(company.specialists.every(agent => agent.memory.length === 1), 'Expected one excerpt per specialist.')
  for (const id of [...COMPANY_IDS, 'arena']) {
    const route = job.routes[id]
    assert.equal(route.phase, 'selected')
    assert.match(route.id, /^(ollama|lmstudio)\|/)
    assert.ok(route.attempts.some(attempt => attempt.status === 'selected'))
    if (expected || requested !== 'auto') assert.equal(route.id, expected || requested)
  }
  assert.equal(job.status, job.warning || job.contextWarning || job.outputWarning || job.memoryWarning ? 'needs_review' : 'done')
  const ids = COMPANY_IDS.map(id => job.routes[id].id)
  console.log(`PASS: 5 specialists, review and manager returned 7/7 real local inferences in ${((Date.now() - started) / 1000).toFixed(1)}s.`)
  console.log(`Selected specialist models: ${ids.join(', ')}; unique: ${new Set(ids).size}/5.`)
  console.log(`Visible response sizes: ${job.steps.map(step => step.output.length).join(', ')} characters; limited: ${job.steps.filter(step => step.outputLimited).length}; repetition flags: ${job.steps.filter(step => step.duplicateOf || step.repeatedListItems || step.repeatedPhrase).length}; status: ${job.status}.`)
  if (job.status === 'needs_review') {
    console.warn('WARNING: repeated text, output/context limitations or a memory write require review.')
    if (process.env.SAYVIS_LIVE_REQUIRE_CLEAN === '1') process.exitCode = 2
  }
  if (process.env.SAYVIS_LIVE_SHOW_OUTPUT === '1') job.steps.forEach(step => console.log(`\n--- ${step.id} ---\n${step.output}`))
  console.log('Received text is not a quality, independence, Windows, GPU or provider-authenticity guarantee.')
} finally {
  await workspace.close()
  await fs.rm(dir, { recursive: true, force: true })
}
