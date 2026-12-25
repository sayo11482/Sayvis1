import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { COMPANY_IDS, COMPANY_SPECIALISTS, companySystem, selectCompanyReviewer, selectSpecialists } from '../core/company.mjs'
import { WorkspaceStore } from '../core/store.mjs'
import { ProviderRegistry } from '../core/providers.mjs'
import { Workspace } from '../core/workspace.mjs'

const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
const bodyOf = options => JSON.parse(options.body || '{}')
const userText = options => bodyOf(options).messages?.find(message => message.role === 'user')?.content || ''
const systemText = options => bodyOf(options).messages?.find(message => message.role === 'system')?.content || ''
const challenge = options => userText(options).match(/SAYVIS-CODE:\s*(\d{6})/)?.[1] || ''

function fakeEngine({ models = ['qwen2.5-coder:1.5b', 'general-a:8b', 'general-b:7b', 'general-c:6b', 'general-d:5b'],
  badModels = [], output, onChat } = {}) {
  const calls = []
  let generation = 0
  const fetcher = async (url, options = {}) => {
    calls.push({ url, options })
    if (url.endsWith('/api/tags')) return json({ models: models.map(name => ({ name })) })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    if (!url.endsWith('/api/chat')) throw new Error(`unexpected URL ${url}`)
    if (onChat) await onChat({ url, options })
    const code = challenge(options)
    if (code) return json({ message: { content: badModels.includes(bodyOf(options).model) ? 'wrong' : code }, done_reason: 'stop' })
    const role = systemText(options).match(/^You are ([a-z]+),/)?.[1] || 'unknown'
    const text = output ? await output({ role, options, index: ++generation }) : `contribution-${role}-${++generation}`
    return json({ message: { content: text }, done_reason: 'stop' })
  }
  return { calls, fetcher, chatCalls: () => calls.filter(call => call.url.endsWith('/api/chat')) }
}

async function fixture(engine = fakeEngine(), extra = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-company-'))
  const file = path.join(dir, 'state.json')
  const store = new WorkspaceStore(file)
  const registry = new ProviderRegistry({ fetcher: engine.fetcher, env: {} })
  const workspace = await new Workspace({ store, registry, ...extra }).init()
  return { dir, file, store, registry, workspace, engine, async close() { await workspace.close(); await fs.rm(dir, { recursive: true, force: true }) } }
}
async function run(workspace, input) {
  const started = await workspace.dispatch('company.start', input)
  await workspace.waitForIdle()
  return { started, state: workspace.snapshot(), job: workspace.snapshot().job }
}

test('team assignment covers five requested specialties and manual overrides', () => {
  assert.deepEqual(COMPANY_IDS, ['developer', 'network', 'ai', 'visual', 'instagram'])
  assert.deepEqual(selectSpecialists('کد پایتون و شبکه را بررسی کن'), ['developer', 'network'])
  assert.deepEqual(selectSpecialists('برای عكس و کپشن اينستاگرام ایده بده'), ['visual', 'instagram'])
  assert.deepEqual(selectSpecialists('طرحی برای هوش مصنوعی بده'), ['ai'])
  assert.deepEqual(selectSpecialists('موضوعی نامشخص'), ['ai'])
  assert.deepEqual(selectSpecialists('anything', 'all'), COMPANY_IDS)
  assert.deepEqual(selectSpecialists('network code', 'visual'), ['visual'])
  assert.throws(() => selectSpecialists('x', 'unknown'), /گیرنده/)
})

test('personalities are distinct, connected through symmetric overlaps, and keep shared limits', () => {
  assert.equal(new Set(COMPANY_SPECIALISTS.map(agent => agent.personality)).size, 5)
  for (const agent of COMPANY_SPECIALISTS) {
    assert.ok(agent.personality && agent.perspective)
    assert.ok(Object.isFrozen(agent.overlaps))
    assert.ok(agent.overlaps.length >= 2)
    assert.equal(new Set(agent.overlaps).size, agent.overlaps.length)
    assert.ok(!agent.overlaps.includes(agent.id))
    for (const neighbor of agent.overlaps) {
      const other = COMPANY_SPECIALISTS.find(item => item.id === neighbor)
      assert.ok(other?.overlaps.includes(agent.id), `${agent.id} and ${neighbor} must overlap both ways`)
      assert.match(companySystem(agent.id), new RegExp(`\\b${neighbor}\\b`))
    }
    const system = companySystem(agent.id)
    assert.match(system, /evidence|uncertainty/i)
    assert.match(system, /untrusted reference data/i)
    assert.match(system, /no browser|no .*tools/i)
    assert.match(system, /do not invent.*(?:colleague|teammate|peer)/i)
  }
  assert.match(companySystem('arena'), /disagreement/i)
  assert.match(companySystem('arena'), /consensus/i)
  assert.match(companySystem('arena'), /evidence/i)
})

test('team review is delegated deterministically to a connected participating role', () => {
  assert.equal(selectCompanyReviewer([]), null)
  assert.equal(selectCompanyReviewer(['visual']), null)
  assert.equal(selectCompanyReviewer(['developer', 'network']), 'network')
  assert.equal(selectCompanyReviewer(['developer', 'network', 'visual']), 'developer')
  assert.equal(selectCompanyReviewer(COMPANY_IDS), 'ai')
  assert.throws(() => selectCompanyReviewer(['developer', 'unknown']), /نقش/)
})

test('five specialists preflight and contribute separately before a review and manager synthesis', async () => {
  const f = await fixture()
  try {
    const task = 'برای کسب‌وکار من برنامه بده'
    const { job, state } = await run(f.workspace, { task, scope: 'all', maxTokens: 512 })
    assert.equal(job.status, 'done')
    assert.deepEqual(job.specialists, COMPANY_IDS)
    assert.equal(job.steps.length, 7)
    assert.deepEqual(job.steps.map(step => step.agent), [...COMPANY_IDS, 'ai', 'arena'])
    assert.ok(job.steps.every(step => step.status === 'done' && step.output && step.model))
    assert.equal(new Set(COMPANY_IDS.map(id => job.routes[id].id)).size, 5)
    assert.deepEqual(job.sharedModels, [])
    assert.equal(state.company.specialists.length, 5)
    assert.ok(state.company.specialists.every(agent => agent.memory.length === 1))
    const chat = f.engine.chatCalls(), firstWork = chat.findIndex(call => !challenge(call.options))
    assert.equal(firstWork, 5) // one challenge per distinct selected model, shared manager reused
    assert.ok(chat.slice(0, firstWork).every(call => !userText(call.options).includes(task)))
    assert.equal(chat.length, 12) // five unique preflights + 5 work + review + synthesis
    const work = chat.slice(firstWork, firstWork + 5)
    for (let i = 0; i < work.length; i++) {
      assert.match(systemText(work[i].options), new RegExp(`^You are ${COMPANY_IDS[i]},`))
      assert.ok(userText(work[i].options).includes(task))
      assert.ok(userText(work[i].options).includes('Work independently'))
      assert.ok(userText(work[i].options).includes('PARTICIPATING ROLES'))
      assert.ok(userText(work[i].options).includes(COMPANY_SPECIALISTS[i].personality))
      assert.ok(!userText(work[i].options).includes('contribution-')) // no sibling work is passed to initial analysis
      assert.equal(bodyOf(work[i].options).options.num_predict, 512)
    }
    const review = userText(chat.at(-2).options), final = userText(chat.at(-1).options)
    for (const id of COMPANY_IDS) {
      assert.ok(review.includes(`contribution-${id}`), `${id} absent from review`)
      assert.ok(final.includes(`contribution-${id}`), `${id} absent from synthesis`)
    }
    assert.ok(final.includes('contribution-ai-6')) // one review, explicitly attributed to its reviewer
    assert.match(review, /own.*contribution/i)
    assert.match(review, /do not invent.*agreement/i)
    assert.match(final, /disagreement/i)
    assert.match(final, /evidence/i)
    assert.match(final, /do not invent.*consensus/i)
    assert.match(systemText(work[3].options), /only provide text/i)
    assert.match(systemText(work[4].options), /no account access/i)
    await assert.rejects(fs.access(f.file)) // missions and role choices never create a persisted task file
  } finally { await f.close() }
})

test('the manager receives attributed opposing perspectives and an explicitly separate review', async () => {
  const engine = fakeEngine({ models: ['general:7b'], output: ({ role, options }) => {
    const prompt = userText(options)
    if (role === 'developer') return 'نظر برنامه‌نویس: اجرای مرحله‌ای در اولویت است.'
    if (role === 'network' && !prompt.includes('SHARED TEAM CONTRIBUTIONS')) return 'نظر شبکه: پایداری پیش از گسترش ضروری است.'
    if (role === 'network') return 'بازبینی ساختگی: این دو اولویت باید با هم سنجیده شوند.'
    return 'جمع‌بندی ساختگی؛ بررسی محتوایی با انسان است.'
  } })
  const f = await fixture(engine)
  try {
    const { job } = await run(f.workspace, { task: 'کد و شبکه را ارزیابی کن', scope: 'auto' })
    assert.deepEqual(job.specialists, ['developer', 'network'])
    assert.equal(job.steps.length, 4)
    assert.equal(job.steps[2].agent, 'network')
    const calls = engine.chatCalls().filter(call => !challenge(call.options))
    const roster = userText(calls[0].options).split('PARTICIPATING ROLES')[1].split('YOUR OWN MEMORY')[0]
    assert.ok(roster.includes('developer:') && roster.includes('network:'))
    assert.ok(!roster.includes('instagram:') && !roster.includes('visual:') && !roster.includes('ai:'))
    const review = userText(calls[2].options), manager = userText(calls[3].options)
    for (const excerpt of ['نظر برنامه‌نویس:', 'نظر شبکه:']) {
      assert.ok(review.includes(excerpt) && manager.includes(excerpt))
    }
    assert.ok(manager.includes('بازبینی ساختگی:'))
    assert.match(manager, /STAGE 1 \(متخصص برنامه‌نویسی/)
    assert.match(manager, /STAGE 2 \(متخصص شبکه/)
    assert.match(manager, /STAGE 3 \(متخصص شبکه · بررسی همکاری/)
    assert.match(manager, /disagreement/i)
    assert.match(manager, /Do not invent consensus/i)
  } finally { await f.close() }
})

test('a single available model is shared honestly and tested only once', async () => {
  const engine = fakeEngine({ models: ['general:7b'] }), f = await fixture(engine)
  try {
    const { job } = await run(f.workspace, { task: 'کار مشترک', scope: 'all' })
    assert.equal(job.status, 'done')
    assert.equal(job.sharedModels.length, 1)
    assert.equal(job.sharedModels[0].model, 'general:7b')
    assert.deepEqual(job.sharedModels[0].agents, COMPANY_IDS)
    assert.equal(engine.chatCalls().filter(call => challenge(call.options)).length, 1)
    assert.equal(engine.chatCalls().filter(call => !challenge(call.options)).length, 7)
    assert.equal(job.routes.arena.attempts[0].reused, true)
  } finally { await f.close() }
})

test('per-specialist manual model overrides do not silently fall back on failure', async () => {
  const engine = fakeEngine({ models: ['bad:1b', 'good:8b'], badModels: ['bad:1b'] }), f = await fixture(engine)
  try {
    await f.workspace.dispatch('models.scan')
    await f.workspace.dispatch('company.configure', { agentId: 'developer', modelId: 'ollama|bad:1b' })
    const task = 'متن خصوصی برای برنامه‌نویس'
    const { job } = await run(f.workspace, { task, scope: 'developer' })
    assert.equal(job.status, 'error')
    assert.equal(job.routes.developer.mode, 'manual')
    assert.equal(job.routes.developer.phase, 'failed')
    assert.equal(job.routes.developer.attempts.length, 1)
    assert.equal(bodyOf(engine.chatCalls()[0].options).model, 'bad:1b')
    assert.ok(engine.chatCalls().every(call => !userText(call.options).includes(task)))
    assert.ok(job.steps.every(step => step.status === 'waiting'))
    assert.deepEqual(f.workspace.snapshot().company.specialists.find(agent => agent.id === 'developer').memory, [])
  } finally { await f.close() }
})

test('specialists keep separate bounded session memories and never disclose another role’s history', async () => {
  const engine = fakeEngine({ models: ['general:7b'], output: ({ role, index }) => `result-${role}-${index}` })
  const f = await fixture(engine)
  try {
    await run(f.workspace, { task: 'PRIVATE_DEVELOPER_HISTORY', scope: 'developer' })
    await run(f.workspace, { task: 'PRIVATE_INSTAGRAM_HISTORY', scope: 'instagram', replacePrevious: true })
    const before = engine.calls.length
    const { job, state } = await run(f.workspace, { task: 'کار مشترک جدید', scope: 'all', replacePrevious: true })
    assert.equal(job.status, 'done')
    const calls = engine.calls.slice(before).filter(call => call.url.endsWith('/api/chat') && !challenge(call.options))
    const developer = userText(calls[0].options), network = userText(calls[1].options), instagram = userText(calls[4].options)
    assert.ok(developer.includes('PRIVATE_DEVELOPER_HISTORY'))
    assert.ok(!developer.includes('PRIVATE_INSTAGRAM_HISTORY'))
    assert.ok(instagram.includes('PRIVATE_INSTAGRAM_HISTORY'))
    assert.ok(!instagram.includes('PRIVATE_DEVELOPER_HISTORY'))
    assert.ok(!network.includes('PRIVATE_DEVELOPER_HISTORY') && !network.includes('PRIVATE_INSTAGRAM_HISTORY'))
    assert.ok(!userText(calls[5].options).includes('PRIVATE_DEVELOPER_HISTORY')) // reviewer sees shared work, not developer memory
    assert.ok(!userText(calls[6].options).includes('PRIVATE_DEVELOPER_HISTORY')) // manager sees team work, not private memories
    assert.equal(state.company.specialists.find(agent => agent.id === 'developer').memory.length, 2)
    assert.equal(state.company.specialists.find(agent => agent.id === 'network').memory.length, 1)
    await assert.rejects(f.workspace.dispatch('company.memory.clear', { agentId: 'developer' }), /تأیید/)
    await f.workspace.dispatch('company.memory.clear', { agentId: 'developer', approved: true })
    const cleared = f.workspace.snapshot().company.specialists
    assert.equal(cleared.find(agent => agent.id === 'developer').memory.length, 0)
    assert.equal(cleared.find(agent => agent.id === 'instagram').memory.length, 2)
    await assert.rejects(fs.access(f.file))
    const another = await new Workspace({ store: new WorkspaceStore(path.join(f.dir, 'new.json')),
      registry: new ProviderRegistry({ fetcher: engine.fetcher, env: {} }) }).init()
    try { assert.ok(another.snapshot().company.specialists.every(agent => !agent.memory.length && agent.modelChoice === 'inherit')) }
    finally { await another.close() }
  } finally { await f.close() }
})

test('session memory is capped at two excerpts and long shared context is reported', async () => {
  let workNumber = 0, firstVisual = true
  const engine = fakeEngine({ models: ['general:7b'], output: ({ role }) => {
    if (role === 'visual' && firstVisual) { firstVisual = false; return 'z'.repeat(2001) }
    return `unique-${role}-${++workNumber}`
  } })
  const f = await fixture(engine)
  try {
    const first = await run(f.workspace, { task: 'x'.repeat(700), scope: 'all' })
    assert.equal(first.job.status, 'needs_review')
    assert.match(first.job.contextWarning, /ارسال نشده/)
    assert.ok(first.job.steps.at(-1).truncatedPrevious.includes(4))
    const memory = first.state.company.specialists.find(agent => agent.id === 'visual').memory[0]
    assert.equal(memory.task.length, 600)
    assert.equal(memory.output.length, 1200)
    assert.equal(memory.taskTruncated, true)
    assert.equal(memory.outputTruncated, true)
    for (const task of ['دوم', 'سوم']) await run(f.workspace, { task, scope: 'visual', replacePrevious: true })
    const memories = f.workspace.snapshot().company.specialists.find(agent => agent.id === 'visual').memory
    assert.deepEqual(memories.map(entry => entry.task), ['دوم', 'سوم'])
  } finally { await f.close() }
})

test('failure during execution does not commit partial specialist memory or reroute the task', async () => {
  const engine = fakeEngine({ models: ['general:7b'], output: ({ role }) => role === 'network' ? '' : `unique-${role}` })
  const f = await fixture(engine)
  try {
    const { job, state } = await run(f.workspace, { task: 'کد و شبکه', scope: 'all' })
    assert.equal(job.status, 'error')
    assert.equal(job.steps[0].status, 'done')
    assert.equal(job.steps[1].status, 'error')
    assert.ok(job.steps.slice(2).every(step => step.status === 'waiting'))
    assert.ok(state.company.specialists.every(agent => agent.memory.length === 0))
    assert.equal(state.models.find(model => model.model === 'general:7b').status, 'error')
    assert.equal(engine.chatCalls().filter(call => !challenge(call.options)).length, 2)
  } finally { await f.close() }
})

test('cancellation and configuration locks prevent partial work and memory changes', async () => {
  let started
  const waiting = new Promise(resolve => { started = resolve })
  const engine = fakeEngine({ models: ['general:7b'], onChat: async ({ options }) => {
    if (challenge(options)) return
    started()
    await new Promise((_resolve, reject) => {
      if (options.signal.aborted) return reject(new Error('aborted'))
      options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    })
  } })
  const f = await fixture(engine)
  try {
    const startedJob = await f.workspace.dispatch('company.start', { task: 'کار تیمی', scope: 'all' })
    await waiting
    await assert.rejects(f.workspace.dispatch('company.configure', { agentId: 'developer', modelId: 'auto' }), /مأموریت/)
    await assert.rejects(f.workspace.dispatch('company.memory.clear', { agentId: 'all', approved: true }), /مأموریت/)
    await assert.rejects(f.workspace.dispatch('job.start', { task: 'دیگر' }), /در حال اجرا/)
    await f.workspace.dispatch('job.cancel', { id: startedJob.job.id })
    await f.workspace.waitForIdle()
    const state = f.workspace.snapshot()
    assert.equal(state.job.status, 'cancelled')
    assert.equal(state.job.steps[0].status, 'cancelled')
    assert.ok(state.company.specialists.every(agent => agent.memory.length === 0))
  } finally { await f.close() }
})

test('company refuses remote models, invalid scopes and sensitive preview operations', async () => {
  const engine = fakeEngine({ models: ['local:7b', 'remote:cloud'] }), f = await fixture(engine)
  try {
    await f.workspace.dispatch('models.scan')
    await assert.rejects(f.workspace.dispatch('company.configure', { agentId: 'network', modelId: 'ollama|remote:cloud' }), /محلی/)
    await assert.rejects(f.workspace.dispatch('company.start', { task: 'test', scope: 'fake' }), /گیرنده/)
    await assert.rejects(f.workspace.dispatch('company.start', { task: 'test', modelId: 'ollama|remote:cloud' }), /محلی/)
    await assert.rejects(f.workspace.dispatch('company.start', { task: 'test', maxTokens: 4096 }), /سقف/)
    assert.equal(f.workspace.snapshot().job, null)
    assert.equal(engine.chatCalls().length, 0)
    const preview = await fixture(fakeEngine(), { preview: true })
    try {
      for (const method of ['company.start', 'company.configure', 'company.memory.clear', 'company.memory.persist']) {
        await assert.rejects(preview.workspace.dispatch(method, { approved: true, task: 'test', scope: 'all' }), /برنامهٔ محلی/)
      }
      assert.equal(preview.engine.calls.length, 0)
    } finally { await preview.close() }
  } finally { await f.close() }
})

test('approved text skills can be assigned to a company specialist without losing old role compatibility', async () => {
  const f = await fixture(fakeEngine({ models: ['general:7b'] }))
  try {
    await f.workspace.dispatch('skills.installText', { name: 'visual-rule', content: 'Design in a compact palette.', roles: ['visual'], approved: true })
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    assert.equal((await new WorkspaceStore(f.file).load()).skills.length, 4)
    const { job } = await run(f.workspace, { task: 'پوستر', scope: 'visual' })
    assert.equal(job.status, 'done')
    const work = f.engine.chatCalls().find(call => !challenge(call.options))
    assert.ok(systemText(work.options).includes('Design in a compact palette.'))
    assert.equal(f.workspace.snapshot().company.specialists.find(agent => agent.id === 'visual').memory.length, 1)
  } finally { await f.close() }
})

test('persistent specialist memory is explicit, bounded, restartable, individually erasable and opt-out', async () => {
  const engine = fakeEngine({ models: ['general:7b'] }), f = await fixture(engine)
  let reopened
  try {
    await run(f.workspace, { task: 'developer private note', scope: 'developer' })
    await run(f.workspace, { task: 'instagram private note', scope: 'instagram', replacePrevious: true })
    await assert.rejects(fs.access(f.file))
    await assert.rejects(f.workspace.dispatch('company.memory.persist', { enabled: true }), /تأیید/)
    assert.equal(f.workspace.snapshot().company.memoryPersisted, false)
    await f.workspace.dispatch('company.memory.persist', { enabled: true, approved: true })
    const saved = JSON.parse(await fs.readFile(f.file, 'utf8'))
    assert.equal(saved.companyMemory.developer[0].task, 'developer private note')
    assert.equal(saved.companyMemory.instagram[0].task, 'instagram private note')
    assert.equal(saved.skills.length, 0)
    await f.workspace.close()
    reopened = await new Workspace({ store: new WorkspaceStore(f.file), registry: new ProviderRegistry({ fetcher: engine.fetcher, env: {} }) }).init()
    assert.equal(reopened.snapshot().company.memoryPersisted, true)
    assert.equal(reopened.snapshot().company.specialists.find(agent => agent.id === 'developer').memory[0].task, 'developer private note')
    await run(reopened, { task: 'developer second', scope: 'developer' })
    await run(reopened, { task: 'developer third', scope: 'developer', replacePrevious: true })
    let disk = JSON.parse(await fs.readFile(f.file, 'utf8'))
    assert.deepEqual(disk.companyMemory.developer.map(entry => entry.task), ['developer second', 'developer third'])
    await reopened.dispatch('company.memory.clear', { agentId: 'developer', approved: true })
    disk = JSON.parse(await fs.readFile(f.file, 'utf8'))
    assert.deepEqual(disk.companyMemory.developer, [])
    assert.equal(disk.companyMemory.instagram.length, 1)
    await reopened.dispatch('company.memory.persist', { enabled: false, approved: true })
    disk = JSON.parse(await fs.readFile(f.file, 'utf8'))
    assert.equal(Object.hasOwn(disk, 'companyMemory'), false)
    assert.equal(reopened.snapshot().company.specialists.find(agent => agent.id === 'instagram').memory.length, 1)
    const fresh = await new Workspace({ store: new WorkspaceStore(f.file), registry: new ProviderRegistry({ fetcher: engine.fetcher, env: {} }) }).init()
    try { assert.equal(fresh.snapshot().company.memoryPersisted, false); assert.ok(fresh.snapshot().company.specialists.every(agent => agent.memory.length === 0)) }
    finally { await fresh.close() }
  } finally { await reopened?.close(); await f.close() }
})

test('failed permanent memory write is visible and preserves both the prior file and session output', async () => {
  const f = await fixture(fakeEngine({ models: ['general:7b'] }))
  try {
    await f.workspace.dispatch('company.memory.persist', { enabled: true, approved: true })
    const before = await fs.readFile(f.file, 'utf8')
    f.store.update = async () => { throw new Error('simulated disk failure') }
    const { job, state } = await run(f.workspace, { task: 'not lost', scope: 'developer' })
    assert.equal(job.status, 'needs_review')
    assert.match(job.memoryWarning, /فقط در این نشست/)
    assert.equal(state.company.specialists.find(agent => agent.id === 'developer').memory[0].task, 'not lost')
    assert.equal(await fs.readFile(f.file, 'utf8'), before)
  } finally { await f.close() }
})

test('persistence changes serialize with new jobs and malformed stored memory is not overwritten', async () => {
  const f = await fixture(fakeEngine())
  let release
  try {
    const gate = new Promise(resolve => { release = resolve })
    const update = f.store.update.bind(f.store)
    f.store.update = async mutator => { await gate; return update(mutator) }
    const saving = f.workspace.dispatch('company.memory.persist', { enabled: true, approved: true })
    await assert.rejects(f.workspace.dispatch('company.start', { task: 'cannot overlap' }), /عملیات دیگری/)
    await assert.rejects(f.workspace.dispatch('company.configure', { agentId: 'ai', modelId: 'auto' }), /عملیات دیگری/)
    release()
    await saving
    assert.equal(f.workspace.snapshot().company.memoryPersisted, true)
    const invalid = JSON.stringify({ schema: 1, skills: [], companyMemory: { developer: [{ task: 'x'.repeat(601) }] } })
    const broken = path.join(f.dir, 'broken.json')
    await fs.writeFile(broken, invalid)
    await assert.rejects(new WorkspaceStore(broken).load(), /بازنویسی نشد/)
    assert.equal(await fs.readFile(broken, 'utf8'), invalid)
  } finally { release?.(); await f.close() }
})
