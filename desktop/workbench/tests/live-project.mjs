// Optional real-inference project smoke test. Only a disposable synthetic
// project is changed. It neither installs dependencies nor runs project code.
// It contacts the same fixed loopback engines as the app; model servers may
// have their own logs or route requests elsewhere.
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { WorkspaceStore } from '../core/store.mjs'
import { ProviderRegistry } from '../core/providers.mjs'
import { Workspace } from '../core/workspace.mjs'

const requested = process.env.SAYVIS_LIVE_MODEL_ID
if (!requested || (requested !== 'auto' && !/^(ollama|lmstudio)\|/.test(requested))) {
  throw new Error('Set SAYVIS_LIVE_MODEL_ID to auto or an explicitly chosen ollama|... or lmstudio|... model.')
}
const expected = process.env.SAYVIS_LIVE_EXPECTED_ID
if (expected && !/^(ollama|lmstudio)\|/.test(expected)) throw new Error('SAYVIS_LIVE_EXPECTED_ID must be a local model id.')
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-project-live-'))
const project = path.join(dir, 'synthetic-website')
await fs.mkdir(project)
const original = '<!doctype html>\n<html><body><h1>Before</h1></body></html>\n'
await fs.writeFile(path.join(project, 'index.html'), original)
const workspace = await new Workspace({ store: new WorkspaceStore(path.join(dir, 'state.json')),
  registry: new ProviderRegistry({ env: {} }), selectProjectDirectory: async () => project }).init()
try {
  if (requested !== 'auto') {
    const scan = await workspace.dispatch('models.scan')
    assert.ok(scan.models.find(item => item.id === requested && item.kind === 'local' && !item.remote), 'The selected local model was not discovered.')
  }
  await workspace.dispatch('project.select', { approved: true })
  const start = Date.now()
  await workspace.dispatch('project.start', { task: 'Edit the existing index.html: change the heading text Before to After. Do not change anything else.',
    modelId: requested, mode: 'auto', approved: true })
  const deadline = Date.now() + 6 * 60 * 1000
  while (workspace.snapshot().webProject.run?.status === 'running' && Date.now() < deadline) {
    const pending = workspace.snapshot().webProject.run.pending
    // This smoke test never approves changes to important settings.
    if (pending) await workspace.dispatch('project.decide', { id: pending.id, accept: false, approved: true })
    await new Promise(resolve => setTimeout(resolve, 150))
  }
  if (workspace.snapshot().webProject.run?.status === 'running') {
    await workspace.dispatch('project.cancel')
    await workspace.waitForIdle()
    throw new Error('Project smoke test exceeded its six-minute deadline.')
  }
  await workspace.waitForIdle()
  const { run } = workspace.snapshot().webProject
  const actual = await fs.readFile(path.join(project, 'index.html'), 'utf8')
  console.log(`Project status: ${run.status}; selected model: ${run.routing.id || 'none'}; elapsed: ${((Date.now() - start) / 1000).toFixed(1)}s.`)
  console.log(`Actions: ${run.actions.map(item => `${item.action}:${item.result}`).join(', ') || 'none'}.`)
  if (run.warning) console.warn(`Review warning: ${run.warning}`)
  if (run.error) console.warn(`Project error: ${run.error}`)
  if (process.env.SAYVIS_LIVE_SHOW_OUTPUT === '1') console.log(`\nPlan: ${run.plan}\nSummary: ${run.summary}\nSynthetic file:\n${actual}`)
  assert.ok(['done', 'needs_review'].includes(run.status), 'The real model could not finish the project workflow.')
  if (expected || requested !== 'auto') assert.equal(run.routing.id, expected || requested)
  assert.ok(run.actions.some(item => item.action === 'write' && item.path === 'index.html' && item.result === 'updated'), 'No actual update to the synthetic file was recorded.')
  assert.ok(actual.includes('After') && !actual.includes('Before'), 'The synthetic heading was not changed as requested.')
  console.log('PASS: real model produced a recorded edit of the synthetic file; this is not a security or quality guarantee.')
} finally {
  await workspace.close()
  await fs.rm(dir, { recursive: true, force: true })
}
