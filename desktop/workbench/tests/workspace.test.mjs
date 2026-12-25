import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { WorkspaceStore } from '../core/store.mjs'
import { ProviderRegistry } from '../core/providers.mjs'
import { Workspace } from '../core/workspace.mjs'

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const noEnv = {}
// The fetchers in these unit tests are mocks. Echo the nonce only when a
// request is the synthetic readiness challenge, never for mission responses.
function challengeFrom(options = {}) {
  const body = JSON.parse(options.body || '{}')
  const text = body.messages?.find(message => message.role === 'user')?.content || body.contents?.[0]?.parts?.[0]?.text || ''
  return text.match(/SAYVIS-CODE:\s*(\d{6})/)?.[1] || ''
}

async function fixture(fetcher, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-wb-test-'))
  const store = new WorkspaceStore(path.join(dir, 'state.json'))
  const registry = new ProviderRegistry({ fetcher, env: noEnv })
  const workspace = await new Workspace({ store, registry, legacyHome: dir, ...options }).init()
  return { dir, store, registry, workspace, async close() { await workspace.close(); await fs.rm(dir, { recursive: true, force: true }) } }
}

function fakeLocal(calls = []) {
  let generations = 0
  return async (url, options = {}) => {
    calls.push({ url, options })
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'qwen3:0.6b' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    if (url.endsWith('/api/chat')) return json({ message: { content: challengeFrom(options) || `پاسخ واقعی‌نما فقط برای آزمون ${++generations}` } })
    throw new Error('unexpected URL')
  }
}

test('local discovery is separate from a real generation test', async () => {
  const calls = [], f = await fixture(fakeLocal(calls))
  try {
    const scanned = await f.workspace.dispatch('models.scan')
    assert.equal(scanned.models.length, 1)
    assert.equal(scanned.models[0].model, 'qwen3:0.6b')
    assert.equal(scanned.models[0].status, 'untested')
    assert.ok(calls.every(call => call.url.startsWith('http://127.0.0.1:')))
    assert.equal(calls.length, 2) // discovery only, no generation yet
    const tested = await f.workspace.dispatch('models.test', { id: scanned.models[0].id })
    assert.equal(tested.skills.length, 0) // optional approved skills are not installed implicitly
    assert.equal(tested.models[0].status, 'ready')
    assert.ok(tested.models[0].testedAt)
    const sent = JSON.parse(calls.at(-1).options.body)
    assert.equal(sent.stream, false)
    assert.equal(sent.think, false)
    assert.ok(sent.messages[1].content.endsWith('/no_think'))
    assert.ok(sent.options.num_thread <= 4)
    assert.equal((await f.workspace.dispatch('models.scan')).models[0].status, 'untested')
  } finally { await f.close() }
})

test('online calls need consent, keep credentials out of URLs and persistent state', async () => {
  const calls = []
  const f = await fixture(async (url, options) => {
    calls.push({ url, options })
    return json({ choices: [{ message: { content: challengeFrom(options) } }] })
  })
  const secret = 'synthetic-only-key-123'
  try {
    await f.workspace.dispatch('models.configure', { provider: 'openai', model: 'gpt-test', apiKey: secret })
    const id = f.workspace.snapshot().models[0].id
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    await assert.rejects(f.workspace.dispatch('models.test', { id }), /تأیید/)
    assert.equal(calls.length, 0)
    const result = await f.workspace.dispatch('models.test', { id, consentExternal: true })
    assert.equal(result.models[0].status, 'ready')
    assert.ok(!calls[0].url.includes(secret))
    assert.equal(calls[0].options.headers.Authorization, `Bearer ${secret}`)
    assert.ok(!JSON.stringify(result).includes(secret))
    assert.ok(!(await fs.readFile(path.join(f.dir, 'state.json'), 'utf8')).includes(secret))
    assert.throws(() => f.workspace.startJob({ task: 'سلام', modelId: id }), /تأیید/)
  } finally { await f.close() }
})

test('Gemini and Anthropic adapters use their required headers and parse responses', async () => {
  const calls = []
  const f = await fixture(async (url, options) => {
    calls.push({ url, options })
    if (url.includes('generativelanguage')) return json({ candidates: [{ content: { parts: [{ text: challengeFrom(options) }] } }] })
    if (url.includes('anthropic')) return json({ content: [{ type: 'text', text: challengeFrom(options) }] })
    throw new Error('unexpected host')
  })
  try {
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    for (const [provider, model] of [['gemini', 'gemini-test'], ['anthropic', 'claude-test']]) {
      await f.workspace.dispatch('models.configure', { provider, model, apiKey: 'synthetic-secret' })
      await f.workspace.dispatch('models.test', { id: `${provider}|${model}`, consentExternal: true })
    }
    assert.equal(calls[0].options.headers['x-goog-api-key'], 'synthetic-secret')
    assert.ok(!calls[0].url.includes('synthetic-secret'))
    assert.equal(calls[1].options.headers['anthropic-version'], '2023-06-01')
    assert.equal(calls[1].options.headers['x-api-key'], 'synthetic-secret')
  } finally { await f.close() }
})

test('skills require approval, are text-only and persist separately from old config', async () => {
  const f = await fixture(fakeLocal())
  try {
    await assert.rejects(f.workspace.dispatch('skills.installStarter', {}), /تأیید/)
    const starter = await f.workspace.dispatch('skills.installStarter', { approved: true })
    assert.equal(starter.skills.length, 3)
    assert.deepEqual(starter.missingRoles, [])
    const text = 'Do not execute: process.exit(99); <script>window.bad = true</script>'
    await assert.rejects(f.workspace.dispatch('skills.installText', { name: 'sample', content: text, roles: ['analyst'] }), /تأیید/)
    const installed = await f.workspace.dispatch('skills.installText', { name: 'sample', content: text, roles: ['analyst'], approved: true })
    assert.equal(installed.skills.find(item => item.name === 'sample').content, text)
    assert.equal(installed.skills.find(item => item.name === 'sample').source, 'user-approved-text')
    const reopened = await new WorkspaceStore(path.join(f.dir, 'state.json')).load()
    assert.equal(reopened.skills.length, 4)
    await assert.rejects(f.workspace.dispatch('skills.remove', { id: installed.skills[0].id }), /تأیید/)
  } finally { await f.close() }
})

test('Arena dispatches four sequential model calls and records actual results', async () => {
  const calls = [], f = await fixture(fakeLocal(calls))
  try {
    const scanned = await f.workspace.dispatch('models.scan')
    const id = scanned.models[0].id
    const started = await f.workspace.dispatch('job.start', { task: 'برنامه‌ریزی پروژه', modelId: id })
    assert.equal(started.job.status, 'running')
    assert.throws(() => f.workspace.startJob({ task: 'کار دیگر', modelId: id }), /در حال اجرا/)
    await f.workspace.waitForIdle()
    const job = f.workspace.snapshot().job
    assert.equal(job.status, 'done')
    assert.deepEqual(job.steps.map(step => step.status), ['done', 'done', 'done', 'done'])
    assert.ok(job.steps.every(step => step.output.includes('فقط برای آزمون')))
    assert.equal(calls.filter(call => call.url.endsWith('/api/chat')).length, 5) // automatic preflight + four steps
    assert.equal(job.routing.mode, 'manual')
    assert.equal(job.routing.phase, 'selected')
    assert.equal(job.routing.attempts[0].status, 'selected')
    assert.equal(f.workspace.snapshot().skills.length, 0)
    assert.ok(JSON.parse(calls.at(-1).options.body).messages[1].content.includes('مرحلهٔ 3'))
    await assert.rejects(fs.access(path.join(f.dir, 'state.json'))) // no implicit skill installation or persisted task
  } finally { await f.close() }
})

test('cancelling a running request stops the coordinator without marking success', async () => {
  let block = false
  const fetcher = async (url, options = {}) => {
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'small:1' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    if (!block) return json({ message: { content: challengeFrom(options) } })
    return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
  }
  const f = await fixture(fetcher)
  try {
    const id = (await f.workspace.dispatch('models.scan')).models[0].id
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    await f.workspace.dispatch('models.test', { id })
    block = true
    const job = (await f.workspace.dispatch('job.start', { task: 'test', modelId: id })).job
    await assert.rejects(f.workspace.dispatch('models.scan'), /مأموریت/)
    await assert.rejects(f.workspace.dispatch('skills.remove', { id: 'builtin:review', approved: true }), /مأموریت/)
    await f.workspace.dispatch('job.cancel', { id: job.id })
    await f.workspace.waitForIdle()
    assert.equal(f.workspace.snapshot().job.status, 'cancelled')
    assert.ok(f.workspace.snapshot().job.steps.every(step => step.status !== 'done'))
  } finally { await f.close() }
})

test('malformed stored state fails closed and is never overwritten', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-wb-corrupt-'))
  const file = path.join(dir, 'state.json')
  try {
    await fs.writeFile(file, '{broken')
    await assert.rejects(new WorkspaceStore(file).load(), /بازنویسی نشد/)
    assert.equal(await fs.readFile(file, 'utf8'), '{broken')
  } finally { await fs.rm(dir, { recursive: true, force: true }) }
})

test('legacy Gemini import needs approval, is read-only, and never returns the key', async () => {
  const calls = []
  const f = await fixture(async (url, options) => {
    calls.push({ url, options })
    return json({ candidates: [{ content: { parts: [{ text: challengeFrom(options) }] } }] })
  })
  const oldDir = path.join(f.dir, '.sayvis')
  const oldFile = path.join(oldDir, 'config.json')
  const oldContents = JSON.stringify({ accountEmail: 'private@example.invalid', pin: '123456', devices: [{ name: 'old phone' }], geminiKey: 'synthetic-old-secret', geminiModel: 'models/gemini-example' })
  try {
    await fs.mkdir(oldDir)
    await fs.writeFile(oldFile, oldContents)
    await assert.rejects(f.workspace.dispatch('models.importLegacyGemini'), /تأیید/)
    assert.equal(f.workspace.snapshot().models.length, 0)
    const state = await f.workspace.dispatch('models.importLegacyGemini', { approved: true, path: '/ignored' })
    assert.equal(state.models[0].id, 'gemini|gemini-example')
    assert.equal(state.models[0].status, 'untested')
    assert.ok(!JSON.stringify(state).includes('synthetic-old-secret'))
    assert.ok(!JSON.stringify(state).includes('private@example.invalid'))
    assert.equal(await fs.readFile(oldFile, 'utf8'), oldContents)
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    await assert.rejects(f.workspace.dispatch('models.test', { id: state.models[0].id }), /تأیید/)
    assert.equal(calls.length, 0)
    await f.workspace.dispatch('models.test', { id: state.models[0].id, consentExternal: true })
    assert.equal(calls[0].options.headers['x-goog-api-key'], 'synthetic-old-secret')
    assert.ok(!calls[0].url.includes('synthetic-old-secret'))
    assert.ok(!(await fs.readFile(path.join(f.dir, 'state.json'), 'utf8')).includes('synthetic-old-secret'))
    assert.equal(await fs.readFile(oldFile, 'utf8'), oldContents)
  } finally { await f.close() }
})

test('legacy import and invalid stored skills fail closed without rewriting files', async () => {
  const f = await fixture(fakeLocal())
  try {
    await assert.rejects(f.workspace.dispatch('models.importLegacyGemini', { approved: true }), /تغییر نکرد/)
    const file = path.join(f.dir, 'broken-state.json')
    const raw = JSON.stringify({ schema: 1, skills: [{ id: 'bad', name: 'wrong type', content: 'x', roles: 'arena', source: 'bundled' }] })
    await fs.writeFile(file, raw)
    await assert.rejects(new WorkspaceStore(file).load(), /بازنویسی نشد/)
    assert.equal(await fs.readFile(file, 'utf8'), raw)
  } finally { await f.close() }
})

test('hardware access still needs approval but no unrelated skill installation', async () => {
  const f = await fixture(fakeLocal())
  try {
    await assert.rejects(f.workspace.dispatch('hardware.inspect'), /تأیید/)
    const hardware = await f.workspace.dispatch('hardware.inspect', { approved: true })
    assert.equal(f.workspace.snapshot().skills.length, 0)
    assert.ok(hardware.totalMemory > 0 && hardware.cpuCount > 0)
    assert.ok(hardware.freeMemory >= 0 && hardware.processMemory > 0 && hardware.inspectedAt <= Date.now())
  } finally { await f.close() }
})

test('failed or empty generation marks a model as error rather than ready', async () => {
  const f = await fixture(async url => {
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'empty:1' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    return json({ message: { content: '' } })
  })
  try {
    const id = (await f.workspace.dispatch('models.scan')).models[0].id
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    await assert.rejects(f.workspace.dispatch('models.test', { id }), /خالی/)
    const model = f.workspace.snapshot().models[0]
    assert.equal(model.status, 'error')
    assert.equal(model.testedAt, null)
    await f.workspace.dispatch('job.start', { task: 'test', modelId: id })
    await f.workspace.waitForIdle()
    assert.equal(f.workspace.snapshot().job.status, 'error')
    assert.equal(f.workspace.snapshot().job.routing.phase, 'failed')
    assert.ok(f.workspace.snapshot().job.steps.every(step => step.status === 'waiting'))
  } finally { await f.close() }
})

test('configuration operations cannot overlap with each other or a new mission', async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const f = await fixture(async url => {
    await gate
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'qwen:1' }] })
    throw new Error('offline')
  })
  try {
    const scanning = f.workspace.dispatch('models.scan')
    await assert.rejects(f.workspace.dispatch('skills.installStarter', { approved: true }), /عملیات دیگری/)
    await assert.rejects(f.workspace.dispatch('job.start', { task: 'test', modelId: 'qwen' }), /عملیات دیگری/)
    release()
    await scanning
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    assert.equal(f.workspace.snapshot().skills.length, 3)
  } finally { release(); await f.close() }
})

test('hosted preview refuses sensitive operations even when approval flags are supplied', async () => {
  let calls = 0
  const f = await fixture(async () => { calls++; throw new Error('must not call') }, { preview: true })
  try {
    for (const method of ['models.scan', 'models.configure', 'models.importLegacyGemini', 'models.test', 'skills.installText', 'job.start', 'job.cancel', 'hardware.inspect']) {
      await assert.rejects(f.workspace.dispatch(method, { approved: true, consentExternal: true, task: 'test' }), /برنامهٔ محلی/)
    }
    assert.equal(calls, 0)
    assert.equal((await f.workspace.dispatch('skills.installStarter', { approved: true })).skills.length, 3)
  } finally { await f.close() }
})

test('reasoning alone does not count as a final model response', async () => {
  let reasoningOnly = true
  const f = await fixture(async (url, options) => {
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'qwen3:0.6b' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    const answer = reasoningOnly ? '<think>incomplete private reasoning' : `<think>internal content</think>\n\n${challengeFrom(options) || 'OK'}`
    return json({ message: { content: answer } })
  })
  try {
    const id = (await f.workspace.dispatch('models.scan')).models[0].id
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    await assert.rejects(f.workspace.dispatch('models.test', { id }), /پاسخ نهایی خالی/)
    assert.equal(f.workspace.snapshot().models[0].status, 'error')
    reasoningOnly = false
    assert.equal((await f.workspace.dispatch('models.test', { id })).models[0].status, 'ready')
    assert.equal(await f.registry.complete(id, 'system', 'task'), 'OK')
  } finally { await f.close() }
})

test('a provider failure during a mission invalidates the previous readiness', async () => {
  let broken = false
  const f = await fixture(async (url, options) => {
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'local:1' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    if (broken && !challengeFrom(options)) throw new Error('disconnected')
    return json({ message: { content: challengeFrom(options) } })
  })
  try {
    const id = (await f.workspace.dispatch('models.scan')).models[0].id
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    await f.workspace.dispatch('models.test', { id })
    broken = true
    await f.workspace.dispatch('job.start', { task: 'test', modelId: id })
    await f.workspace.waitForIdle()
    const state = f.workspace.snapshot()
    assert.equal(state.job.status, 'error')
    assert.equal(state.job.steps[0].status, 'error')
    assert.equal(state.models[0].status, 'error')
    assert.equal(state.models[0].testedAt, null)
  } finally { await f.close() }
})

test('all OpenAI-compatible online adapters use only their fixed provider URLs', async () => {
  const calls = []
  const f = await fixture(async (url, options) => {
    calls.push({ url, options })
    return json({ choices: [{ message: { content: challengeFrom(options) } }] })
  })
  try {
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    const expected = {
      openai: 'https://api.openai.com/v1/chat/completions',
      groq: 'https://api.groq.com/openai/v1/chat/completions',
      xai: 'https://api.x.ai/v1/chat/completions',
      openrouter: 'https://openrouter.ai/api/v1/chat/completions',
      deepseek: 'https://api.deepseek.com/chat/completions',
    }
    for (const [provider, endpoint] of Object.entries(expected)) {
      const model = `${provider}-test`
      await f.workspace.dispatch('models.configure', { provider, model, apiKey: 'synthetic-secret' })
      const state = await f.workspace.dispatch('models.test', { id: `${provider}|${model}`, consentExternal: true })
      assert.equal(state.models.find(item => item.provider === provider).status, 'ready')
      const call = calls.at(-1)
      assert.equal(call.url, endpoint)
      assert.equal(call.options.redirect, 'error')
      assert.equal(call.options.headers.Authorization, 'Bearer synthetic-secret')
      assert.ok(!call.url.includes('synthetic-secret'))
    }
  } finally { await f.close() }
})

test('readiness rejects a canned nonempty answer and requires the fresh code', async () => {
  let echoCode = false
  const f = await fixture(async (url, options = {}) => {
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'local:1' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    const ascii = challengeFrom(options)
    const answer = echoCode ? `کد: ${[...ascii].map(digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]).join('')}` : 'OK'
    return json({ message: { content: answer } })
  })
  try {
    const id = (await f.workspace.dispatch('models.scan')).models[0].id
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    await assert.rejects(f.workspace.dispatch('models.test', { id }), /کد تصادفی/)
    assert.equal(f.workspace.snapshot().models[0].status, 'error')
    assert.equal(f.workspace.snapshot().models[0].testedAt, null)
    echoCode = true
    assert.equal((await f.workspace.dispatch('models.test', { id })).models[0].status, 'ready')
  } finally { await f.close() }
})

test('installing skills rejects duplicate names or content and supports approved role updates', async () => {
  const f = await fixture(fakeLocal())
  try {
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    const added = await f.workspace.dispatch('skills.installText', {
      approved: true, name: 'Audit  Notes', content: 'first line\r\nsecond line', roles: ['analyst'],
    })
    const original = added.skills.find(skill => skill.name === 'Audit  Notes')
    const updated = await f.workspace.dispatch('skills.installText', {
      approved: true, name: 'audit notes', content: 'first line\nsecond line', roles: ['arena', 'reviewer'],
    })
    assert.equal(updated.skills.length, 4)
    assert.equal(updated.skills.find(skill => skill.id === original.id).installedAt, original.installedAt)
    assert.deepEqual(updated.skills.find(skill => skill.id === original.id).roles, ['arena', 'reviewer'])
    const before = await fs.readFile(path.join(f.dir, 'state.json'), 'utf8')
    await assert.rejects(f.workspace.dispatch('skills.installText', {
      approved: true, name: 'audit notes', content: 'different text', roles: ['analyst'],
    }), /همین نام/)
    await assert.rejects(f.workspace.dispatch('skills.installText', {
      approved: true, name: 'another name', content: 'first line\r\nsecond line', roles: ['analyst'],
    }), /همین متن/)
    const starter = updated.starterSkills[0]
    await assert.rejects(f.workspace.dispatch('skills.installText', {
      approved: true, name: 'starter alias', content: starter.content, roles: ['analyst'],
    }), /همین متن/)
    assert.equal(await fs.readFile(path.join(f.dir, 'state.json'), 'utf8'), before)
    assert.deepEqual(f.workspace.snapshot().duplicateSkillIds, [])
  } finally { await f.close() }
})

test('old duplicate skills are flagged without deleting data and duplicate text reaches a role only once', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-wb-duplicates-'))
  const file = path.join(dir, 'state.json')
  const skill = (id, name, content, roles) => ({ id, name, content, roles, source: 'user-approved-text' })
  const raw = JSON.stringify({ schema: 1, skills: [
    skill('old:a', 'Alpha', 'COMMON INSTRUCTION\r\nCONTINUED', ['arena', 'analyst']),
    skill('old:b', 'Beta', 'COMMON INSTRUCTION\nCONTINUED', ['arena', 'reviewer']),
    skill('old:c', 'alpha', 'ANOTHER INSTRUCTION', ['reviewer']),
  ] })
  await fs.writeFile(file, raw)
  const calls = []
  const workspace = await new Workspace({ store: new WorkspaceStore(file),
    registry: new ProviderRegistry({ fetcher: fakeLocal(calls), env: {} }) }).init()
  try {
    assert.deepEqual(workspace.snapshot().duplicateSkillIds, ['old:a', 'old:b', 'old:c'])
    assert.equal(await fs.readFile(file, 'utf8'), raw)
    const id = (await workspace.dispatch('models.scan')).models[0].id
    await workspace.dispatch('models.test', { id })
    await workspace.dispatch('job.start', { task: 'test with old data', modelId: id })
    await workspace.waitForIdle()
    assert.equal(workspace.snapshot().job.status, 'done')
    const systems = calls.filter(call => call.url.endsWith('/api/chat') && !challengeFrom(call.options))
      .map(call => JSON.parse(call.options.body).messages[0].content)
    assert.equal(systems.length, 4)
    assert.equal(systems[0].split('COMMON INSTRUCTION').length - 1, 1) // arena had both copies
    assert.equal(systems[1].split('COMMON INSTRUCTION').length - 1, 1) // analyst
    assert.equal(systems[2].split('COMMON INSTRUCTION').length - 1, 1) // reviewer
    assert.ok(systems[2].includes('ANOTHER INSTRUCTION'))
    assert.equal(await fs.readFile(file, 'utf8'), raw) // reading/running never migrates or deletes
    await workspace.dispatch('skills.remove', { id: 'old:b', approved: true })
    await workspace.dispatch('skills.remove', { id: 'old:c', approved: true })
    assert.deepEqual(workspace.snapshot().duplicateSkillIds, [])
    assert.equal(workspace.snapshot().skills[0].content, 'COMMON INSTRUCTION\r\nCONTINUED')
  } finally { await workspace.close(); await fs.rm(dir, { recursive: true, force: true }) }
})

test('repeated stage responses require review and replacing the only mission requires approval', async () => {
  let index = 0
  const outputs = ['یک برنامه', 'پاسخ  تکراری', 'پاسخ\nتکراری', 'نتیجهٔ نهایی', 'plan 2', 'analysis 2', 'review 2', 'final 2']
  const f = await fixture(async (url, options = {}) => {
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'local:1' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    return json({ message: { content: challengeFrom(options) || outputs[index++] } })
  })
  try {
    const id = (await f.workspace.dispatch('models.scan')).models[0].id
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    await f.workspace.dispatch('models.test', { id })
    await f.workspace.dispatch('job.start', { task: 'first', modelId: id })
    await f.workspace.waitForIdle()
    const first = f.workspace.snapshot().job
    assert.equal(first.status, 'needs_review')
    assert.match(first.warning, /متن یکسان/)
    assert.deepEqual(first.steps.map(step => step.duplicateOf), [null, null, 2, null])
    assert.deepEqual(first.steps.map(step => step.status), ['done', 'done', 'done', 'done'])
    assert.equal(first.steps[2].output, 'پاسخ\nتکراری') // original response, not fabricated
    assert.equal(f.workspace.snapshot().models[0].status, 'ready') // warning isn't a connection failure
    await assert.rejects(f.workspace.dispatch('job.start', { task: 'second', modelId: id }), /جایگزینی/)
    assert.deepEqual(f.workspace.snapshot().job, first)
    await f.workspace.dispatch('job.start', { task: 'second', modelId: id, replacePrevious: true })
    await f.workspace.waitForIdle()
    const second = f.workspace.snapshot().job
    assert.equal(second.status, 'done')
    assert.equal(second.warning, '')
    assert.deepEqual(second.steps.map(step => step.duplicateOf), [null, null, null, null])
  } finally { await f.close() }
})

test('long, near-copied stage output is flagged heuristically rather than claimed distinct work', async () => {
  const base = Array.from({ length: 30 }, (_, index) => `word${index}`).join(' ')
  const answers = [base, `${base} additional details`, 'short shared heading one', 'short shared heading two']
  let index = 0
  const f = await fixture(async (url, options = {}) => {
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'local:1' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    return json({ message: { content: challengeFrom(options) || answers[index++] } })
  })
  try {
    const id = (await f.workspace.dispatch('models.scan')).models[0].id
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    await f.workspace.dispatch('models.test', { id })
    await f.workspace.dispatch('job.start', { task: 'test', modelId: id })
    await f.workspace.waitForIdle()
    const job = f.workspace.snapshot().job
    assert.equal(job.status, 'needs_review')
    assert.equal(job.steps[1].duplicateOf, 1)
    assert.equal(job.steps[1].duplicateKind, 'overlap')
    assert.equal(job.steps[1].output, answers[1])
    assert.equal(job.steps[3].duplicateOf, null) // a short shared phrase isn't enough
  } finally { await f.close() }
})

test('long earlier responses are preserved but truncated context is clearly reported', async () => {
  const calls = []
  const answers = ['x'.repeat(4301), 'analysis', 'review', 'final']
  let index = 0
  const f = await fixture(async (url, options = {}) => {
    calls.push({ url, options })
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'local:1' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    return json({ message: { content: challengeFrom(options) || answers[index++] } })
  })
  try {
    const id = (await f.workspace.dispatch('models.scan')).models[0].id
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    await f.workspace.dispatch('models.test', { id })
    await f.workspace.dispatch('job.start', { task: 'test', modelId: id })
    await f.workspace.waitForIdle()
    const job = f.workspace.snapshot().job
    assert.equal(job.status, 'needs_review')
    assert.match(job.contextWarning, /ارسال نشده/)
    assert.equal(job.warning, '')
    assert.equal(job.steps[0].output.length, 4301)
    assert.deepEqual(job.steps.map(step => step.truncatedPrevious), [[], [1], [1], [1]])
    const laterPrompt = JSON.parse(calls.filter(call => call.url.endsWith('/api/chat') && !challengeFrom(call.options))[1].options.body).messages[1].content
    assert.ok(laterPrompt.includes('x'.repeat(4200)))
    assert.ok(!laterPrompt.includes('x'.repeat(4201)))
    assert.ok(laterPrompt.includes('[Earlier output truncated]'))
    assert.ok(laterPrompt.includes('CURRENT STAGE INSTRUCTION'))
  } finally { await f.close() }
})

test('provider adapters report known length and filter stops without inventing extra output', async () => {
  let longAnswer = false
  const f = await fixture(async url => {
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'ollama-model:1' }] })
    if (url.endsWith('/v1/models')) return json({ data: [{ id: 'lm-model:1' }] })
    if (url.endsWith('/api/chat')) return json({ message: { content: 'ollama answer' }, done_reason: 'length' })
    if (url.startsWith('http://127.0.0.1:1234')) return json({ choices: [{ message: { content: longAnswer ? 'x'.repeat(16010) : 'lm answer' }, finish_reason: longAnswer ? 'stop' : 'length' }] })
    if (url.includes('generativelanguage')) return json({ candidates: [{ content: { parts: [{ text: 'gemini answer' }] }, finishReason: 'MAX_TOKENS' }] })
    if (url.includes('anthropic')) return json({ content: [{ type: 'text', text: 'anthropic answer' }], stop_reason: 'max_tokens' })
    return json({ choices: [{ message: { content: 'online answer' }, finish_reason: 'content_filter' }] })
  })
  try {
    await f.workspace.dispatch('models.scan')
    for (const provider of ['gemini', 'anthropic', 'openai']) {
      f.registry.configureOnline({ provider, model: 'test-model', apiKey: 'synthetic-secret' })
    }
    for (const id of ['ollama|ollama-model:1', 'lmstudio|lm-model:1', 'gemini|test-model', 'anthropic|test-model', 'openai|test-model']) {
      const result = await f.registry.complete(id, 'system', 'prompt', { includeMetadata: true })
      assert.equal(result.limited, true, id)
      assert.match(result.text, /answer$/)
    }
    longAnswer = true
    const capped = await f.registry.complete('lmstudio|lm-model:1', 'system', 'prompt', { includeMetadata: true })
    assert.equal(capped.text.length, 16000)
    assert.equal(capped.limited, true)
  } finally { await f.close() }
})

test('a provider-reported token limit marks the corresponding stage and mission for review', async () => {
  let generation = 0
  const f = await fixture(async (url, options = {}) => {
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'local:1' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    const code = challengeFrom(options)
    const content = code || `different response ${++generation}`
    return json({ message: { content }, done_reason: !code && generation === 2 ? 'length' : 'stop' })
  })
  try {
    const id = (await f.workspace.dispatch('models.scan')).models[0].id
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    await f.workspace.dispatch('models.test', { id })
    await f.workspace.dispatch('job.start', { task: 'test', modelId: id })
    await f.workspace.waitForIdle()
    const job = f.workspace.snapshot().job
    assert.equal(job.status, 'needs_review')
    assert.match(job.outputWarning, /ممکن است ناتمام/)
    assert.deepEqual(job.steps.map(step => step.outputLimited), [false, true, false, false])
    assert.equal(job.steps[1].output, 'different response 2')
    assert.equal(job.warning, '')
    assert.equal(f.workspace.snapshot().models[0].status, 'ready')
  } finally { await f.close() }
})

test('the selected output budget is validated and sent to every model request', async () => {
  const calls = [], f = await fixture(fakeLocal(calls))
  try {
    const id = (await f.workspace.dispatch('models.scan')).models[0].id
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    await f.workspace.dispatch('models.test', { id })
    await assert.rejects(f.workspace.dispatch('job.start', { task: 'test', modelId: id, maxTokens: 4096 }), /سقف خروجی/)
    assert.equal(f.workspace.snapshot().job, null)
    await f.workspace.dispatch('job.start', { task: 'test', modelId: id, maxTokens: 1024 })
    await f.workspace.waitForIdle()
    assert.equal(f.workspace.snapshot().job.maxTokens, 1024)
    const missionCalls = calls.filter(call => call.url.endsWith('/api/chat') && !challengeFrom(call.options))
    assert.equal(missionCalls.length, 4)
    for (const call of missionCalls) assert.equal(JSON.parse(call.options.body).options.num_predict, 1024)
  } finally { await f.close() }
})

test('duplicate long list items inside a single answer are flagged without changing the answer', async () => {
  const repeated = '۱. برنامه‌ریزی دقیق برای آماده‌سازی جلسه\n۲. برنامه‌ریزی دقیق برای آماده‌سازی جلسه'
  const answers = [repeated, 'draft', 'review', 'final']
  let index = 0
  const f = await fixture(async (url, options = {}) => {
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'local:1' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    return json({ message: { content: challengeFrom(options) || answers[index++] } })
  })
  try {
    const id = (await f.workspace.dispatch('models.scan')).models[0].id
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    await f.workspace.dispatch('models.test', { id })
    await f.workspace.dispatch('job.start', { task: 'test', modelId: id })
    await f.workspace.waitForIdle()
    const job = f.workspace.snapshot().job
    assert.equal(job.status, 'needs_review')
    assert.equal(job.steps[0].repeatedListItems, true)
    assert.equal(job.steps[0].output, repeated)
    assert.deepEqual(job.steps.map(step => step.duplicateOf), [null, null, null, null])
  } finally { await f.close() }
})

test('consecutive repeated word sequences are flagged as a possible model loop', async () => {
  const phrase = 'یک عبارت نمونه برای بررسی تکرار است'
  const answers = [`${phrase}، ${phrase}`, 'draft', 'review', 'final']
  let index = 0
  const f = await fixture(async (url, options = {}) => {
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'local:1' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    return json({ message: { content: challengeFrom(options) || answers[index++] } })
  })
  try {
    const id = (await f.workspace.dispatch('models.scan')).models[0].id
    await f.workspace.dispatch('skills.installStarter', { approved: true })
    await f.workspace.dispatch('models.test', { id })
    await f.workspace.dispatch('job.start', { task: 'test', modelId: id })
    await f.workspace.waitForIdle()
    const job = f.workspace.snapshot().job
    assert.equal(job.status, 'needs_review')
    assert.equal(job.steps[0].repeatedPhrase, true)
    assert.equal(job.steps[0].output, answers[0])
    assert.equal(job.steps[0].repeatedListItems, false)
  } finally { await f.close() }
})

test('automatic routing discovers and selects a subject-matched local model without setup', async () => {
  const calls = []
  let generation = 0
  const f = await fixture(async (url, options = {}) => {
    calls.push({ url, options })
    if (url.endsWith('/api/tags')) return json({ models: [
      { name: 'qwen3:8b', details: { parameter_size: '8B', family: 'qwen3' } },
      { name: 'qwen2.5-coder:1.5b', details: { parameter_size: '1.5B', family: 'qwen2' } },
      { name: 'nomic-embed-text:latest' },
    ] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    return json({ message: { content: challengeFrom(options) || `stage response ${++generation}` } })
  })
  try {
    const started = await f.workspace.dispatch('job.start', { task: 'یک برنامه پایتون بنویس' }) // auto is the default
    assert.equal(started.job.status, 'running')
    assert.equal(started.job.routing.mode, 'auto')
    await f.workspace.waitForIdle()
    const job = f.workspace.snapshot().job
    assert.equal(job.status, 'done')
    assert.equal(job.routing.topic, 'کدنویسی')
    assert.equal(job.model, 'qwen2.5-coder:1.5b')
    assert.equal(job.routing.considered, 2)
    assert.match(job.routing.reason, /نام مدل.*کدنویسی/)
    assert.deepEqual(job.routing.attempts.map(item => item.status), ['selected'])
    const requests = calls.filter(call => call.url.endsWith('/api/chat'))
    assert.equal(requests.length, 5) // one automatic challenge and four actual stage calls
    assert.ok(requests.every(call => JSON.parse(call.options.body).model === 'qwen2.5-coder:1.5b'))
    assert.ok(requests[0].options.body.includes('SAYVIS-CODE:'))
    assert.ok(!requests[0].options.body.includes('یک برنامه پایتون بنویس'))
    assert.ok(requests[1].options.body.includes('یک برنامه پایتون بنویس'))
    assert.ok(calls.every(call => call.url.startsWith('http://127.0.0.1:')))
    assert.equal(f.workspace.snapshot().skills.length, 0)
    await assert.rejects(fs.access(path.join(f.dir, 'state.json')))

    await f.workspace.dispatch('job.start', { task: 'برای جلسه سه پیشنهاد بده', replacePrevious: true })
    await f.workspace.waitForIdle()
    assert.equal(f.workspace.snapshot().job.model, 'qwen3:8b')
    assert.equal(f.workspace.snapshot().job.routing.topic, 'عمومی')
  } finally { await f.close() }
})

test('automatic fallback tests candidates before sending the task to a single passing model', async () => {
  const calls = [], task = 'پایتون کد من را اصلاح کن'
  let generation = 0
  const f = await fixture(async (url, options = {}) => {
    calls.push({ url, options })
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'qwen2.5-coder:1.5b' }, { name: 'qwen3:8b' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    const body = JSON.parse(options.body)
    if (body.model === 'qwen2.5-coder:1.5b') return json({ message: { content: 'fixed answer' } })
    return json({ message: { content: challengeFrom(options) || `unique stage ${++generation}` } })
  })
  try {
    await f.workspace.dispatch('job.start', { task, modelId: 'auto' })
    await f.workspace.waitForIdle()
    const job = f.workspace.snapshot().job
    assert.equal(job.status, 'done')
    assert.equal(job.model, 'qwen3:8b')
    assert.match(job.routing.reason, /نامزد قبلی آزمون را نگذرانده/)
    assert.deepEqual(job.routing.attempts.map(item => [item.model, item.status]), [
      ['qwen2.5-coder:1.5b', 'failed'], ['qwen3:8b', 'selected'],
    ])
    const requests = calls.filter(call => call.url.endsWith('/api/chat'))
    assert.equal(requests.length, 6)
    assert.equal(requests.filter(call => JSON.parse(call.options.body).model === 'qwen2.5-coder:1.5b').length, 1)
    assert.ok(!requests[0].options.body.includes(task))
    assert.ok(!requests[1].options.body.includes(task))
    assert.ok(requests.slice(2).every(call => JSON.parse(call.options.body).model === 'qwen3:8b'))
  } finally { await f.close() }
})

test('auto mode never sends a task to an online adapter and fails honestly with no local models', async () => {
  const calls = []
  const f = await fixture(async url => { calls.push(url); throw new Error('offline') })
  try {
    f.registry.configureOnline({ provider: 'openai', model: 'hosted-test', apiKey: 'synthetic-secret' })
    await f.workspace.dispatch('job.start', { task: 'پرامپت خصوصی', modelId: 'auto' })
    await f.workspace.waitForIdle()
    const job = f.workspace.snapshot().job
    assert.equal(job.status, 'error')
    assert.equal(job.routing.phase, 'failed')
    assert.match(job.error, /مدل متنی محلی پیدا نشد/)
    assert.ok(job.steps.every(step => step.status === 'waiting'))
    assert.ok(calls.length === 2 && calls.every(url => url.startsWith('http://127.0.0.1:')))
  } finally { await f.close() }
})

test('a manually selected failing model is not silently replaced', async () => {
  const calls = []
  const f = await fixture(async (url, options = {}) => {
    calls.push({ url, options })
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'broken:1' }, { name: 'working:1' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    if (JSON.parse(options.body).model === 'broken:1') return json({ message: { content: 'not the code' } })
    return json({ message: { content: challengeFrom(options) || 'answer' } })
  })
  try {
    await f.workspace.dispatch('models.scan')
    await f.workspace.dispatch('job.start', { task: 'private task', modelId: 'ollama|broken:1' })
    await f.workspace.waitForIdle()
    const job = f.workspace.snapshot().job
    assert.equal(job.status, 'error')
    assert.equal(job.routing.mode, 'manual')
    assert.equal(job.routing.attempts.length, 1)
    assert.equal(job.routing.attempts[0].status, 'failed')
    const requests = calls.filter(call => call.url.endsWith('/api/chat'))
    assert.equal(requests.length, 1)
    assert.equal(JSON.parse(requests[0].options.body).model, 'broken:1')
    assert.ok(!requests[0].options.body.includes('private task'))
  } finally { await f.close() }
})

test('automatic routing does not switch models after the actual task has been sent', async () => {
  const calls = []
  const f = await fixture(async (url, options = {}) => {
    calls.push({ url, options })
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'qwen2.5-coder:1.5b' }, { name: 'qwen3:8b' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    const code = challengeFrom(options)
    if (code) return json({ message: { content: code } })
    throw new Error('model disconnected during task')
  })
  try {
    await f.workspace.dispatch('job.start', { task: 'پایتون بنویس' })
    await f.workspace.waitForIdle()
    const job = f.workspace.snapshot().job
    assert.equal(job.status, 'error')
    assert.equal(job.routing.phase, 'selected')
    assert.equal(job.routing.attempts.length, 1)
    assert.equal(job.model, 'qwen2.5-coder:1.5b')
    const requests = calls.filter(call => call.url.endsWith('/api/chat'))
    assert.equal(requests.length, 2)
    assert.ok(requests.every(call => JSON.parse(call.options.body).model === 'qwen2.5-coder:1.5b'))
  } finally { await f.close() }
})

test('automatic routing stops after three failed local challenges without sending the task', async () => {
  const calls = [], task = 'کد پایتون محرمانهٔ آزمایشی'
  const f = await fixture(async (url, options = {}) => {
    calls.push({ url, options })
    if (url.endsWith('/api/tags')) return json({ models: ['coder-d', 'coder-c', 'coder-b', 'coder-a'].map(name => ({ name })) })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    return json({ message: { content: 'wrong code' } })
  })
  try {
    await f.workspace.dispatch('job.start', { task })
    await f.workspace.waitForIdle()
    const job = f.workspace.snapshot().job
    assert.equal(job.status, 'error')
    assert.equal(job.routing.phase, 'failed')
    assert.equal(job.routing.considered, 4)
    assert.equal(job.routing.attempts.length, 3)
    assert.ok(job.routing.attempts.every(attempt => attempt.status === 'failed'))
    assert.match(job.error, /۳|3/)
    assert.ok(job.steps.every(step => step.status === 'waiting'))
    const requests = calls.filter(call => call.url.endsWith('/api/chat'))
    assert.equal(requests.length, 3)
    assert.deepEqual(requests.map(call => JSON.parse(call.options.body).model), ['coder-a', 'coder-b', 'coder-c'])
    assert.ok(requests.every(call => !call.options.body.includes(task)))
  } finally { await f.close() }
})

test('cancelling automatic discovery retains the previous list and readiness', async () => {
  let blockScan = false, scanning
  const started = new Promise(resolve => { scanning = resolve })
  const calls = []
  const f = await fixture(async (url, options = {}) => {
    calls.push({ url, options })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    if (url.endsWith('/api/tags')) {
      if (!blockScan) return json({ models: [{ name: 'small:1' }] })
      return new Promise((_, reject) => {
        if (options.signal.aborted) return reject(new Error('aborted'))
        options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        scanning()
      })
    }
    return json({ message: { content: challengeFrom(options) } })
  })
  try {
    const id = (await f.workspace.dispatch('models.scan')).models[0].id
    await f.workspace.dispatch('models.test', { id })
    const before = f.workspace.snapshot()
    assert.equal(before.models[0].status, 'ready')
    blockScan = true
    const job = (await f.workspace.dispatch('job.start', { task: 'کار آزمون لغو' })).job
    await started
    assert.equal(f.workspace.snapshot().job.routing.phase, 'discovering')
    await f.workspace.dispatch('job.cancel', { id: job.id })
    await f.workspace.waitForIdle()
    const after = f.workspace.snapshot()
    assert.equal(after.job.status, 'cancelled')
    assert.equal(after.job.routing.phase, 'cancelled')
    assert.deepEqual(after.models, before.models)
    assert.deepEqual(after.engines, before.engines)
    assert.ok(after.job.steps.every(step => step.status === 'waiting'))
    assert.equal(calls.filter(call => call.url.endsWith('/api/chat')).length, 1) // prior test only
  } finally { await f.close() }
})

test('manual routing rechecks previously ready models before disclosing the next task', async () => {
  const calls = [], task = 'new private task'
  let available = true
  const f = await fixture(async (url, options = {}) => {
    calls.push({ url, options })
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'local:1' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    if (!available) throw new Error('model stopped')
    return json({ message: { content: challengeFrom(options) } })
  })
  try {
    const id = (await f.workspace.dispatch('models.scan')).models[0].id
    await f.workspace.dispatch('models.test', { id })
    assert.equal(f.workspace.snapshot().models[0].status, 'ready')
    available = false
    await f.workspace.dispatch('job.start', { task, modelId: id })
    await f.workspace.waitForIdle()
    const state = f.workspace.snapshot()
    assert.equal(state.job.status, 'error')
    assert.equal(state.job.routing.phase, 'failed')
    assert.equal(state.job.routing.attempts[0].status, 'failed')
    assert.equal(state.models[0].status, 'error')
    assert.equal(state.models[0].testedAt, null)
    assert.ok(state.job.steps.every(step => step.status === 'waiting'))
    const requests = calls.filter(call => call.url.endsWith('/api/chat'))
    assert.equal(requests.length, 2) // previous test plus fresh preflight
    assert.ok(requests.every(call => !call.options.body.includes(task)))
  } finally { await f.close() }
})

test('advertised remote or cloud models are excluded from auto and require online consent manually', async () => {
  const calls = []
  let generations = 0
  const remoteHost = 'https://private-remote.example.invalid'
  const f = await fixture(async (url, options = {}) => {
    calls.push({ url, options })
    if (url.endsWith('/api/tags')) return json({ models: [
      { name: 'qwen3:8b' },
      { name: 'best-coder:cloud' },
      { name: 'alias-coder:latest', remote_model: 'remote-id', remote_host: remoteHost },
    ] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    return json({ message: { content: challengeFrom(options) || `result ${++generations}` } })
  })
  try {
    const snapshot = await f.workspace.dispatch('models.scan')
    const marked = snapshot.models.filter(model => model.remote)
    assert.equal(marked.length, 2)
    assert.ok(!JSON.stringify(snapshot).includes(remoteHost))
    await assert.rejects(f.workspace.dispatch('models.test', { id: 'ollama|alias-coder:latest' }), /تأیید/)
    await assert.rejects(f.workspace.dispatch('job.start', { task: 'secret', modelId: 'ollama|best-coder:cloud' }), /تأیید/)
    assert.equal(calls.filter(call => call.url.endsWith('/api/chat')).length, 0)
    await f.workspace.dispatch('job.start', { task: 'یک کد پایتون بنویس' })
    await f.workspace.waitForIdle()
    const auto = f.workspace.snapshot().job
    assert.equal(auto.status, 'done')
    assert.equal(auto.model, 'qwen3:8b')
    assert.equal(auto.routing.considered, 1)
    assert.ok(calls.filter(call => call.url.endsWith('/api/chat')).every(call => JSON.parse(call.options.body).model === 'qwen3:8b'))
    await f.workspace.dispatch('job.start', { task: 'explicit remote test', modelId: 'ollama|alias-coder:latest', consentExternal: true, replacePrevious: true })
    await f.workspace.waitForIdle()
    const manual = f.workspace.snapshot().job
    assert.equal(manual.status, 'done')
    assert.equal(manual.kind, 'online') // a loopback proxy can still send upstream
    assert.equal(manual.model, 'alias-coder:latest')
  } finally { await f.close() }
})

test('discovery bounds and sanitizes untrusted model metadata', async () => {
  const f = await fixture(async url => {
    if (url.endsWith('/v1/models')) throw new Error('offline')
    return json({ models: [
      { name: 'bad\u202ename' },
      { name: 'safe:1', details: { family: '\u202ecoder\u0000'.repeat(30), parameter_size: '8B\u0007' }, type: { toString: 0 } },
      { name: 'safe:1' },
      ...Array.from({ length: 100 }, (_, index) => ({ name: `model-${index}:1` })),
    ] })
  })
  try {
    const state = await f.workspace.dispatch('models.scan')
    assert.equal(state.models.length, 80)
    assert.equal(new Set(state.models.map(model => model.model)).size, 80)
    assert.equal(state.models[0].model, 'safe:1')
    assert.equal(state.models[0].type, '')
    assert.equal(state.models[0].parameterSize, '8B')
    assert.ok(state.models[0].family.length <= 80)
    assert.ok(!/[\u0000-\u001f\u202a-\u202e]/u.test(state.models[0].family))
    assert.equal(state.engines.find(engine => engine.id === 'ollama').reachable, true)
  } finally { await f.close() }
})
