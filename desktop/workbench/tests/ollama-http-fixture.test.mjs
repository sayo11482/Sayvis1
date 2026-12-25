// Real HTTP transport against a disposable local simulator, NOT a real Ollama
// engine or a downloaded model. No external services or user projects are used.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { Workspace } from '../core/workspace.mjs'
import { WorkspaceStore } from '../core/store.mjs'
import { ProviderRegistry } from '../core/providers.mjs'

const model = 'qwen2.5-coder:1.5b'
test('loopback HTTP simulator exercises approved model pull, discovery and bounded project edits', async () => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-http-fixture-'))
  const project = path.join(parent, 'web')
  await fs.mkdir(project)
  await fs.writeFile(path.join(project, 'index.html'), '<h1>Before</h1>\n')
  await fs.writeFile(path.join(project, '.env'), 'SECRET_FOR_TEST=never-share')
  let installed = false
  const calls = [], actions = [
    { action: 'plan', summary: 'صفحه را بررسی و ویرایش می‌کنم.' },
    { action: 'read', path: 'index.html' },
    { action: 'write', path: 'index.html', content: '<h1>After</h1>\n' },
    { action: 'finish', summary: 'تغییر آمادهٔ بازبینی است.' },
  ]
  const server = http.createServer((request, response) => {
    void (async () => {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null
      calls.push({ method: request.method, path: request.url, body })
      if (request.url === '/v1/models') { response.writeHead(503); return response.end() }
      if (request.url === '/api/tags') {
        response.writeHead(200, { 'Content-Type': 'application/json' })
        return response.end(JSON.stringify({ models: installed ? [{ name: model }] : [] }))
      }
      if (request.url === '/api/pull') {
        response.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
        response.write('{"status":"pulling lay')
        await new Promise(resolve => setImmediate(resolve))
        response.write('er","total":8,"completed":4}\n')
        installed = true
        return response.end('{"status":"success"}\n')
      }
      if (request.url === '/api/chat') {
        const prompt = body.messages.find(item => item.role === 'user')?.content || ''
        const challenge = prompt.match(/SAYVIS-CODE:\s*(\d{6})/)?.[1]
        const next = challenge || JSON.stringify(actions.shift())
        response.writeHead(200, { 'Content-Type': 'application/json' })
        return response.end(JSON.stringify({ message: { content: next }, done_reason: 'stop' }))
      }
      response.writeHead(404); response.end()
    })().catch(() => { if (!response.headersSent) response.writeHead(500); response.end() })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const endpoint = `http://127.0.0.1:${server.address().port}`
  const workspace = await new Workspace({ store: new WorkspaceStore(path.join(parent, 'state.json')),
    registry: new ProviderRegistry({ env: {}, local: { ollama: { label: 'Ollama simulator', endpoint }, lmstudio: { label: 'LM Studio simulator', endpoint } } }),
    selectProjectDirectory: async () => project }).init()
  try {
    await assert.rejects(workspace.dispatch('models.pull', { modelId: model }), /تأیید/)
    assert.equal(calls.length, 0)
    await workspace.dispatch('models.pull', { modelId: model, approved: true })
    await workspace.waitForIdle()
    assert.equal(workspace.snapshot().modelPull.status, 'done')
    assert.deepEqual(calls.find(item => item.path === '/api/pull').body, { model, stream: true })
    assert.ok(workspace.snapshot().models.some(item => item.id === `ollama|${model}`))
    await workspace.dispatch('project.select', { approved: true })
    await workspace.dispatch('project.start', { task: 'صفحه را اصلاح کن', mode: 'auto', approved: true })
    await workspace.waitForIdle()
    assert.equal(workspace.snapshot().webProject.run.status, 'done')
    assert.equal(await fs.readFile(path.join(project, 'index.html'), 'utf8'), '<h1>After</h1>\n')
    assert.equal(actions.length, 0)
    const chats = calls.filter(item => item.path === '/api/chat')
    assert.equal(chats.length, 5) // challenge plus four tool actions
    assert.ok(chats.slice(1).every(item => item.body.format === 'json' && item.body.options.num_ctx === 4096))
    assert.ok(chats.every(item => !JSON.stringify(item.body).includes('SECRET_FOR_TEST')))
    await workspace.dispatch('project.undo', { approved: true })
    assert.equal(await fs.readFile(path.join(project, 'index.html'), 'utf8'), '<h1>Before</h1>\n')
  } finally {
    await workspace.close()
    await new Promise(resolve => server.close(resolve))
    await fs.rm(parent, { recursive: true, force: true })
  }
})
