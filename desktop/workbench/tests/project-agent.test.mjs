import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import { promises as fs } from 'node:fs'
import { parseProjectAction } from '../core/project-agent.mjs'
import { Workspace } from '../core/workspace.mjs'
import { WorkspaceStore } from '../core/store.mjs'
import { ProviderRegistry } from '../core/providers.mjs'

const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
async function fixture(actions = [], opts = {}) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-agent-project-'))
  const project = path.join(parent, 'project'), outside = path.join(parent, 'outside')
  await fs.mkdir(project); await fs.mkdir(outside)
  await fs.writeFile(path.join(project, 'index.html'), '<h1>Before</h1>\n')
  await fs.writeFile(path.join(project, 'package.json'), '{"name":"demo"}\n')
  await fs.writeFile(path.join(project, '.env'), 'TOP_SECRET=something')
  await fs.writeFile(path.join(outside, 'outside.js'), 'untouched')
  const calls = [], queue = [...(opts.noPlan ? [] : [{ action: 'plan', summary: 'فایل‌ها را بررسی و تغییر محدود را آماده می‌کنم.' }]), ...actions]
  const fetcher = async (url, options = {}) => {
    calls.push({ url, options })
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'qwen2.5-coder:1.5b' }] })
    if (url.endsWith('/v1/models')) throw new Error('offline')
    if (url.endsWith('/api/chat')) {
      const body = JSON.parse(options.body)
      const prompt = body.messages[1].content
      const code = prompt.match(/SAYVIS-CODE:\s*(\d{6})/)?.[1]
      if (code) return json({ message: { content: opts.badChallenge ? 'wrong' : code }, done_reason: 'stop' })
      const action = queue.shift()
      if (!action) throw new Error('no fixture action left')
      if (action === 'limited') return json({ message: { content: '{"action":"write","path":"bad.js","content":"unfinished' }, done_reason: 'length' })
      return json({ message: { content: typeof action === 'string' ? action : JSON.stringify(action) }, done_reason: 'stop' })
    }
    throw new Error('unexpected endpoint')
  }
  const workspace = await new Workspace({ store: new WorkspaceStore(path.join(parent, 'state.json')),
    registry: new ProviderRegistry({ fetcher, env: {} }), selectProjectDirectory: async () => project, ...opts.workspace }).init()
  return { parent, project, outside, calls, workspace, async close() { await workspace.close(); await fs.rm(parent, { recursive: true, force: true }) } }
}
async function until(predicate) {
  const end = Date.now() + 5000
  while (Date.now() < end) {
    const result = predicate()
    if (result) return result
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error('condition timed out')
}
async function select(f) {
  return await f.workspace.dispatch('project.select', { approved: true, path: f.outside }) // raw renderer path must be ignored
}

test('project tool accepts only exact read, write and finish JSON actions', () => {
  assert.deepEqual(parseProjectAction('{"action":"read","path":"index.html"}'), { action: 'read', path: 'index.html' })
  for (const input of ['```json\n{}\n```', '{', 'null', '[]', '{"action":"shell","command":"echo x"}',
    '{"action":"delete","path":"x.js"}', '{"action":"read","path":"x.js","command":"x"}', '{"action":"finish","summary":""}']) {
    assert.throws(() => parseProjectAction(input), undefined, input)
  }
})

test('project agent preflights then reads and writes only the selected project, with session undo', async () => {
  const f = await fixture([
    { action: 'read', path: 'index.html' },
    { action: 'write', path: 'index.html', content: '<h1>After</h1>\n' },
    { action: 'write', path: 'src/site.css', content: 'body { color: teal; }\n' },
    { action: 'finish', summary: 'پیشنهاد تکمیل شد؛ اجرا نشده است.' },
  ])
  try {
    await assert.rejects(f.workspace.dispatch('project.select', {}), /تأیید/)
    const chosen = await select(f)
    assert.equal(chosen.webProject.project.path, f.project)
    await assert.rejects(f.workspace.dispatch('project.start', { task: 'سایت' }), /تأیید/)
    await f.workspace.dispatch('project.start', { task: 'یک صفحهٔ وب بساز', mode: 'auto', approved: true })
    await f.workspace.waitForIdle()
    const state = f.workspace.snapshot(), run = state.webProject.run
    assert.equal(run.status, 'done')
    assert.deepEqual(run.actions.map(a => a.result), ['planned', 'read', 'updated', 'created', 'reported'])
    assert.ok(run.plan.includes('بررسی'))
    assert.equal(await fs.readFile(path.join(f.project, 'index.html'), 'utf8'), '<h1>After</h1>\n')
    assert.equal(await fs.readFile(path.join(f.project, 'src/site.css'), 'utf8'), 'body { color: teal; }\n')
    assert.equal(await fs.readFile(path.join(f.outside, 'outside.js'), 'utf8'), 'untouched')
    const chats = f.calls.filter(call => call.url.endsWith('/api/chat'))
    assert.ok(!chats[0].options.body.includes('یک صفحهٔ وب بساز'))
    const work = JSON.parse(chats[1].options.body)
    assert.equal(work.format, 'json'); assert.equal(work.options.num_ctx, 4096)
    assert.ok(!JSON.stringify(work).includes('TOP_SECRET'))
    assert.ok(!JSON.stringify(work).includes(f.project))
    await assert.rejects(f.workspace.dispatch('project.undo', {}), /تأیید/)
    await f.workspace.dispatch('project.undo', { approved: true })
    await assert.rejects(fs.access(path.join(f.project, 'src/site.css')))
    await f.workspace.dispatch('project.undo', { approved: true })
    assert.equal(await fs.readFile(path.join(f.project, 'index.html'), 'utf8'), '<h1>Before</h1>\n')
    await assert.rejects(fs.access(path.join(f.parent, 'state.json'))) // no task or source persisted by the app
  } finally { await f.close() }
})

test('sensitive package changes pause for owner approval even in automatic mode', async () => {
  const f = await fixture([
    { action: 'read', path: 'package.json' },
    { action: 'write', path: 'package.json', content: '{"name":"modified"}\n' },
    { action: 'finish', summary: 'پایان' },
  ])
  try {
    await select(f)
    await f.workspace.dispatch('project.start', { task: 'پروژه', mode: 'auto', approved: true })
    const pending = await until(() => f.workspace.snapshot().webProject.run.pending)
    assert.equal(pending.sensitive, true)
    assert.equal(await fs.readFile(path.join(f.project, 'package.json'), 'utf8'), '{"name":"demo"}\n')
    await assert.rejects(f.workspace.dispatch('project.decide', { id: pending.id, accept: true }), /تأیید/)
    await assert.rejects(f.workspace.dispatch('models.scan'), /پروژه/)
    await f.workspace.dispatch('project.decide', { id: pending.id, accept: false, approved: true })
    await f.workspace.waitForIdle()
    assert.equal(await fs.readFile(path.join(f.project, 'package.json'), 'utf8'), '{"name":"demo"}\n')
    assert.equal(f.workspace.snapshot().webProject.run.actions.find(action => action.action === 'write').result, 'rejected')
  } finally { await f.close() }
})

test('approval cannot overwrite an owner edit made while the dialog was open', async () => {
  const f = await fixture([{ action: 'read', path: 'index.html' },
    { action: 'write', path: 'index.html', content: '<h1>generated</h1>' }])
  try {
    await select(f)
    await f.workspace.dispatch('project.start', { task: 'صفحه', mode: 'review', approved: true })
    const pending = await until(() => f.workspace.snapshot().webProject.run.pending)
    await fs.writeFile(path.join(f.project, 'index.html'), '<h1>owner edit</h1>')
    await f.workspace.dispatch('project.decide', { id: pending.id, accept: true, approved: true })
    await f.workspace.waitForIdle()
    assert.equal(f.workspace.snapshot().webProject.run.status, 'error')
    assert.equal(await fs.readFile(path.join(f.project, 'index.html'), 'utf8'), '<h1>owner edit</h1>')
  } finally { await f.close() }
})

test('untrusted paths, malformed JSON, length stops and failed preflights do not cause unsafe changes', async () => {
  const unsafe = await fixture([{ action: 'write', path: '../outside/outside.js', content: 'unsafe' }, { action: 'finish', summary: 'done' }])
  try {
    await select(unsafe); await unsafe.workspace.dispatch('project.start', { task: 'x', approved: true }); await unsafe.workspace.waitForIdle()
    assert.equal(unsafe.workspace.snapshot().webProject.run.actions.find(action => action.action === 'write').result, 'denied')
    assert.equal(await fs.readFile(path.join(unsafe.outside, 'outside.js'), 'utf8'), 'untouched')
  } finally { await unsafe.close() }
  for (const item of ['not JSON', 'limited']) {
    const f = await fixture([item])
    try {
      await select(f); await f.workspace.dispatch('project.start', { task: 'x', approved: true }); await f.workspace.waitForIdle()
      assert.equal(f.workspace.snapshot().webProject.run.status, 'error')
      assert.equal(f.workspace.snapshot().webProject.project.changes.length, 0)
    } finally { await f.close() }
  }
  const failed = await fixture([], { badChallenge: true })
  try {
    await select(failed); await failed.workspace.dispatch('project.start', { task: 'PRIVATE_REQUEST', approved: true }); await failed.workspace.waitForIdle()
    assert.equal(failed.workspace.snapshot().webProject.run.status, 'error')
    assert.ok(failed.calls.every(call => !String(call.options.body || '').includes('PRIVATE_REQUEST')))
  } finally { await failed.close() }
})

test('cancellation during approval preserves already applied edits and preview has no project access', async () => {
  const f = await fixture([{ action: 'write', path: 'new.js', content: 'first' },
    { action: 'read', path: 'package.json' }, { action: 'write', path: 'package.json', content: '{"name":"x"}' }])
  try {
    await select(f)
    await f.workspace.dispatch('project.start', { task: 'x', approved: true, mode: 'auto' })
    await until(() => f.workspace.snapshot().webProject.run.pending)
    await f.workspace.dispatch('project.cancel')
    await f.workspace.waitForIdle()
    assert.equal(f.workspace.snapshot().webProject.run.status, 'cancelled')
    assert.equal(await fs.readFile(path.join(f.project, 'new.js'), 'utf8'), 'first')
    assert.equal(await fs.readFile(path.join(f.project, 'package.json'), 'utf8'), '{"name":"demo"}\n')
    await f.workspace.dispatch('project.undo', { approved: true })
    await assert.rejects(fs.access(path.join(f.project, 'new.js')))
  } finally { await f.close() }
  let pickerCalls = 0
  const preview = await fixture([], { workspace: { preview: true, selectProjectDirectory: async () => { pickerCalls++; return os.tmpdir() } } })
  try {
    for (const method of ['project.select', 'project.start', 'project.decide', 'project.cancel', 'project.undo', 'project.command.start', 'project.command.cancel']) {
      await assert.rejects(preview.workspace.dispatch(method, { approved: true, task: 'x' }), /پیش‌نمایش/)
    }
    assert.equal(pickerCalls, 0)
    assert.equal(preview.calls.length, 0)
  } finally { await preview.close() }
})

test('model cannot write or claim completion before submitting a plan', async () => {
  const f = await fixture([{ action: 'write', path: 'unplanned.js', content: 'unsafe' },
    { action: 'finish', summary: 'done' }, { action: 'plan', summary: 'برنامه برای مالک' },
    { action: 'finish', summary: 'گزارش مدل' }], { noPlan: true })
  try {
    await select(f)
    await f.workspace.dispatch('project.start', { task: 'یک تغییر', approved: true })
    await f.workspace.waitForIdle()
    const run = f.workspace.snapshot().webProject.run
    assert.equal(run.status, 'needs_review')
    assert.match(run.warning, /عملیات/)
    assert.equal(run.plan, 'برنامه برای مالک')
    assert.deepEqual(run.actions.map(action => action.result), ['denied', 'denied', 'planned', 'reported'])
    await assert.rejects(fs.access(path.join(f.project, 'unplanned.js')))
  } finally { await f.close() }
})

test('a deleted file awaiting approval is not recreated after owner approval', async () => {
  const f = await fixture([{ action: 'read', path: 'index.html' }, { action: 'write', path: 'index.html', content: 'generated' }])
  try {
    await select(f)
    await f.workspace.dispatch('project.start', { task: 'x', mode: 'review', approved: true })
    const pending = await until(() => f.workspace.snapshot().webProject.run.pending)
    await fs.unlink(path.join(f.project, 'index.html'))
    await f.workspace.dispatch('project.decide', { id: pending.id, accept: true, approved: true })
    await f.workspace.waitForIdle()
    assert.equal(f.workspace.snapshot().webProject.run.status, 'error')
    await assert.rejects(fs.access(path.join(f.project, 'index.html')))
  } finally { await f.close() }
})

test('review is the core default even if a caller omits the mode', async () => {
  const f = await fixture([{ action: 'write', path: 'new.js', content: 'proposed' }, { action: 'finish', summary: 'done' }])
  try {
    await select(f)
    await f.workspace.dispatch('project.start', { task: 'x', approved: true })
    const pending = await until(() => f.workspace.snapshot().webProject.run.pending)
    assert.equal(f.workspace.snapshot().webProject.run.mode, 'review')
    await assert.rejects(fs.access(path.join(f.project, 'new.js')))
    await f.workspace.dispatch('project.decide', { id: pending.id, accept: false, approved: true })
    await f.workspace.waitForIdle()
    assert.equal(f.workspace.snapshot().webProject.run.actions.find(item => item.action === 'write').result, 'rejected')
    await assert.rejects(fs.access(path.join(f.project, 'new.js')))
  } finally { await f.close() }
})

test('consecutive identical plans stop the loop before further inference or file changes', async () => {
  const f = await fixture([{ action: 'plan', summary: 'ابتدا فایل را بررسی می‌کنم.' },
    { action: 'plan', summary: 'ابتدا فایل را   بررسی می‌کنم.' },
    { action: 'write', path: 'should-not-exist.js', content: 'bad' }], { noPlan: true })
  try {
    await select(f)
    await f.workspace.dispatch('project.start', { task: 'x', mode: 'auto', approved: true })
    await f.workspace.waitForIdle()
    const run = f.workspace.snapshot().webProject.run
    assert.equal(run.status, 'needs_review')
    assert.match(run.warning, /تکرار/)
    assert.deepEqual(run.actions.map(item => item.result), ['planned', 'repeated'])
    assert.equal(f.calls.filter(item => item.url.endsWith('/api/chat')).length, 3) // one challenge, two plans
    await assert.rejects(fs.access(path.join(f.project, 'should-not-exist.js')))
  } finally { await f.close() }
})

test('each mission must read an existing file itself before overwriting it', async () => {
  const f = await fixture([
    { action: 'read', path: 'index.html' }, { action: 'finish', summary: 'بررسی شد.' },
    { action: 'plan', summary: 'ویرایش تازه.' },
    { action: 'write', path: 'index.html', content: '<h1>unread in this mission</h1>' },
    { action: 'finish', summary: 'گزارش' },
  ])
  try {
    await select(f)
    await f.workspace.dispatch('project.start', { task: 'بررسی', mode: 'auto', approved: true })
    await f.workspace.waitForIdle()
    assert.equal(f.workspace.snapshot().webProject.run.actions.find(item => item.action === 'read').result, 'read')
    await f.workspace.dispatch('project.start', { task: 'مأموریت بعدی', mode: 'auto', approved: true })
    await f.workspace.waitForIdle()
    const { run, project } = f.workspace.snapshot().webProject
    assert.equal(run.actions.find(item => item.action === 'write').result, 'denied')
    assert.match(run.actions.find(item => item.action === 'write').message, /ابتدا/)
    assert.equal(run.status, 'needs_review')
    assert.equal(project.changes.length, 0)
    assert.equal(await fs.readFile(path.join(f.project, 'index.html'), 'utf8'), '<h1>Before</h1>\n')
  } finally { await f.close() }
})

test('an identical proposal does not open approval or count as a successful edit', async () => {
  const f = await fixture([{ action: 'read', path: 'index.html' },
    { action: 'write', path: 'index.html', content: '<h1>Before</h1>\n' }, { action: 'finish', summary: 'گزارش' }])
  try {
    await select(f)
    await f.workspace.dispatch('project.start', { task: 'تغییر صفحه', mode: 'review', approved: true })
    const settled = await until(() => {
      const run = f.workspace.snapshot().webProject.run
      return run.pending || run.status !== 'running' ? run : null
    })
    assert.equal(settled.pending, null, 'identical content must not ask for approval')
    await f.workspace.waitForIdle()
    const { run, project } = f.workspace.snapshot().webProject
    assert.equal(run.status, 'needs_review')
    assert.equal(run.actions.find(item => item.action === 'write').result, 'unchanged')
    assert.match(run.warning, /یکسان|تغییری/)
    assert.equal(project.changes.length, 0)
    assert.equal(await fs.readFile(path.join(f.project, 'index.html'), 'utf8'), '<h1>Before</h1>\n')
  } finally { await f.close() }
})

test('an exactly rejected proposal cannot repeatedly request approval in the same mission', async () => {
  const proposal = { action: 'write', path: 'new.js', content: 'export const x = 1;\n' }
  const f = await fixture([proposal, { action: 'read', path: 'index.html' }, proposal,
    { action: 'write', path: 'never.js', content: 'must not run' }])
  try {
    await select(f)
    await f.workspace.dispatch('project.start', { task: 'ساخت فایل', mode: 'review', approved: true })
    const first = await until(() => f.workspace.snapshot().webProject.run.pending)
    await f.workspace.dispatch('project.decide', { id: first.id, accept: false, approved: true })
    const after = await until(() => {
      const run = f.workspace.snapshot().webProject.run
      return run.pending || run.status !== 'running' ? run : null
    })
    assert.equal(after.pending, null, 'a rejected proposal must not re-open approval')
    await f.workspace.waitForIdle()
    const run = f.workspace.snapshot().webProject.run
    assert.equal(run.status, 'needs_review')
    assert.deepEqual(run.actions.map(item => item.result), ['planned', 'rejected', 'read', 'repeated_rejected'])
    assert.match(run.warning, /رد|تکرار/)
    assert.equal(f.calls.filter(item => item.url.endsWith('/api/chat')).length, 5) // challenge + plan + read + two writes
    await assert.rejects(fs.access(path.join(f.project, 'new.js')))
    await assert.rejects(fs.access(path.join(f.project, 'never.js')))
  } finally { await f.close() }
})

test('a fresh read in the next mission permits a safe write without losing session undo history', async () => {
  const f = await fixture([
    { action: 'read', path: 'index.html' },
    { action: 'write', path: 'index.html', content: '<h1>First</h1>\n' },
    { action: 'finish', summary: 'اول' },
    { action: 'plan', summary: 'کار دوم' }, { action: 'read', path: 'index.html' },
    { action: 'write', path: 'index.html', content: '<h1>Second</h1>\n' },
    { action: 'finish', summary: 'دوم' },
  ])
  try {
    await select(f)
    await f.workspace.dispatch('project.start', { task: 'اول', mode: 'auto', approved: true }); await f.workspace.waitForIdle()
    await f.workspace.dispatch('project.start', { task: 'دوم', mode: 'auto', approved: true }); await f.workspace.waitForIdle()
    const state = f.workspace.snapshot().webProject
    assert.equal(state.run.status, 'done')
    assert.equal(state.project.changes.length, 2)
    assert.equal(await fs.readFile(path.join(f.project, 'index.html'), 'utf8'), '<h1>Second</h1>\n')
    await f.workspace.dispatch('project.undo', { approved: true })
    assert.equal(await fs.readFile(path.join(f.project, 'index.html'), 'utf8'), '<h1>First</h1>\n')
    await f.workspace.dispatch('project.undo', { approved: true })
    assert.equal(await fs.readFile(path.join(f.project, 'index.html'), 'utf8'), '<h1>Before</h1>\n')
  } finally { await f.close() }
})

test('a revised proposal after a rejection still requires and accepts fresh owner approval', async () => {
  const f = await fixture([{ action: 'write', path: 'new.js', content: 'first proposal' },
    { action: 'write', path: 'new.js', content: 'revised proposal' }, { action: 'finish', summary: 'گزارش' }])
  try {
    await select(f)
    await f.workspace.dispatch('project.start', { task: 'فایل جدید', mode: 'review', approved: true })
    const first = await until(() => f.workspace.snapshot().webProject.run.pending)
    await f.workspace.dispatch('project.decide', { id: first.id, accept: false, approved: true })
    const second = await until(() => {
      const pending = f.workspace.snapshot().webProject.run.pending
      return pending && pending.id !== first.id ? pending : null
    })
    assert.equal(second.content, 'revised proposal')
    await assert.rejects(fs.access(path.join(f.project, 'new.js')))
    await f.workspace.dispatch('project.decide', { id: second.id, accept: true, approved: true })
    await f.workspace.waitForIdle()
    assert.equal(await fs.readFile(path.join(f.project, 'new.js'), 'utf8'), 'revised proposal')
    assert.equal(f.workspace.snapshot().webProject.run.status, 'needs_review') // earlier rejection remains visible
  } finally { await f.close() }
})

test('a new mission may request the same formerly rejected proposal with fresh approval', async () => {
  const proposal = { action: 'write', path: 'new.js', content: 'user may reconsider' }
  const f = await fixture([proposal, { action: 'finish', summary: 'اول' },
    { action: 'plan', summary: 'بررسی دوباره' }, proposal, { action: 'finish', summary: 'دوم' }])
  try {
    await select(f)
    await f.workspace.dispatch('project.start', { task: 'اول', mode: 'review', approved: true })
    const first = await until(() => f.workspace.snapshot().webProject.run.pending)
    await f.workspace.dispatch('project.decide', { id: first.id, accept: false, approved: true })
    await f.workspace.waitForIdle()
    await f.workspace.dispatch('project.start', { task: 'دوم', mode: 'review', approved: true })
    const second = await until(() => f.workspace.snapshot().webProject.run.pending)
    assert.notEqual(second.id, first.id)
    assert.equal(second.content, proposal.content)
    await assert.rejects(fs.access(path.join(f.project, 'new.js')))
    await f.workspace.dispatch('project.decide', { id: second.id, accept: true, approved: true })
    await f.workspace.waitForIdle()
    assert.equal(f.workspace.snapshot().webProject.run.status, 'done')
    assert.equal(await fs.readFile(path.join(f.project, 'new.js'), 'utf8'), proposal.content)
  } finally { await f.close() }
})
