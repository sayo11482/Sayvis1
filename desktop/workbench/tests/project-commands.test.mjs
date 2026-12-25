import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { promises as fs } from 'node:fs'
import { runProjectCommand } from '../core/project-commands.mjs'
import { Workspace } from '../core/workspace.mjs'
import { WorkspaceStore } from '../core/store.mjs'
import { ProviderRegistry } from '../core/providers.mjs'

function fakeChild(onSpawn) {
  return (executable, args, options) => {
    const child = new EventEmitter()
    child.stdout = new PassThrough(); child.stderr = new PassThrough()
    child.kill = () => { setImmediate(() => child.emit('close', null)); return true }
    child.unref = () => {}
    onSpawn({ executable, args, options, child })
    return child
  }
}

test('fixed Windows command does not interpolate input and removes credential environment variables', async () => {
  let captured
  const spawnImpl = fakeChild(info => {
    captured = info
    setImmediate(() => { info.child.stdout.write('hello\n'); info.child.stderr.write('warning\n'); info.child.emit('close', 0) })
  })
  const result = await runProjectCommand({ root: 'C:\\project', commandId: 'install', platform: 'win32', spawnImpl,
    env: { PATH: 'fixed-path', ComSpec: 'C:\\Windows\\cmd.exe', SECRET_TOKEN: 'never-copy' } })
  assert.equal(captured.executable, 'C:\\Windows\\cmd.exe')
  assert.deepEqual(captured.args, ['/d', '/s', '/c', 'npm.cmd install --ignore-scripts --no-audit --no-fund'])
  assert.equal(captured.options.cwd, 'C:\\project')
  assert.equal(captured.options.shell, false)
  assert.equal(captured.options.env.SECRET_TOKEN, undefined)
  assert.equal(captured.options.env.npm_config_userconfig, os.devNull)
  assert.equal(result.status, 'done')
  assert.match(result.output, /hello/)
  let spawned = false
  await assert.rejects(runProjectCommand({ root: '/tmp', commandId: 'test; rm -rf /', spawnImpl: () => { spawned = true } }), /مجاز/)
  assert.equal(spawned, false)
})

test('output is bounded and cancellation does not claim the child tree was terminated', async () => {
  const large = await runProjectCommand({ root: '/tmp', commandId: 'test', spawnImpl: fakeChild(({ child }) => {
    setImmediate(() => { child.stdout.write('x'.repeat(50000)); child.emit('close', 1) })
  }) })
  assert.equal(large.status, 'error')
  assert.equal(large.output.length, 32000)
  assert.equal(large.truncated, true)
  const controller = new AbortController()
  const running = runProjectCommand({ root: '/tmp', commandId: 'test', signal: controller.signal,
    spawnImpl: fakeChild(() => {}) })
  controller.abort()
  const result = await running
  assert.equal(result.status, 'cancelled')
  assert.match(result.error, /فرایندهای فرزند/)
})

test('workspace requires explicit approval and runs only an owner-selected temporary npm test', async () => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-command-test-'))
  const dir = path.join(parent, 'web')
  await fs.mkdir(dir)
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'fixture', version: '1.0.0', private: true,
    scripts: { test: 'node -e "console.log(process.env.SAYVIS_TEST_SECRET ? \'LEAK\' : \'SAYVIS_TEST_OK\')"' } }))
  const old = process.env.SAYVIS_TEST_SECRET
  process.env.SAYVIS_TEST_SECRET = 'do-not-pass'
  const workspace = await new Workspace({ store: new WorkspaceStore(path.join(parent, 'state.json')),
    registry: new ProviderRegistry({ fetcher: async () => { throw new Error('unexpected model call') }, env: {} }),
    selectProjectDirectory: async () => dir }).init()
  try {
    await workspace.dispatch('project.select', { approved: true })
    await assert.rejects(workspace.dispatch('project.command.start', { commandId: 'test' }), /تأیید/)
    await assert.rejects(workspace.dispatch('project.command.start', { commandId: 'arbitrary', approved: true }), /مجاز/)
    const started = await workspace.dispatch('project.command.start', { commandId: 'test', approved: true })
    assert.equal(started.webProject.command.status, 'running')
    await assert.rejects(workspace.dispatch('company.start', { task: 'x' }), /پروژه/)
    await workspace.waitForIdle()
    const command = workspace.snapshot().webProject.command
    assert.equal(command.status, 'done', `Command output: ${command.output}; error: ${command.error}`)
    assert.match(command.output, /SAYVIS_TEST_OK/)
    assert.doesNotMatch(command.output, /^LEAK$/m)
  } finally {
    if (old === undefined) delete process.env.SAYVIS_TEST_SECRET; else process.env.SAYVIS_TEST_SECRET = old
    await workspace.close(); await fs.rm(parent, { recursive: true, force: true })
  }
})
