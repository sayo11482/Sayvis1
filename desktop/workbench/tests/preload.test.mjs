import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import vm from 'node:vm'

// Execute the actual preload against a fake Electron boundary: unlike the UI
// mock, this verifies the desktop's fixed IPC allowlist itself.
test('desktop preload exposes team, project and model-pull operations but refuses unlisted IPC', async () => {
  const source = await fs.readFile(new URL('../electron/preload.cjs', import.meta.url), 'utf8')
  let exposed
  const calls = []
  const electron = {
    contextBridge: { exposeInMainWorld(name, value) { assert.equal(name, 'sayvisNative'); exposed = value } },
    ipcRenderer: { invoke: async (...args) => { calls.push(args); return { ok: true } } },
  }
  vm.runInNewContext(source, { require(name) { assert.equal(name, 'electron'); return electron }, Promise })
  for (const method of ['snapshot', 'company.start', 'company.configure', 'company.memory.clear', 'company.memory.persist',
    'models.pull', 'models.pull.cancel', 'project.select', 'project.start', 'project.decide', 'project.cancel', 'project.undo',
    'project.command.start', 'project.command.cancel']) {
    const payload = { test: true }
    assert.equal((await exposed.call(method, payload)).ok, true)
    assert.equal(calls.at(-1)[0], 'sayvis:call')
    assert.equal(calls.at(-1)[1], method)
    assert.equal(calls.at(-1)[2], payload)
  }
  const before = calls.length
  assert.equal((await exposed.call('arbitrary.shell', {})).ok, false)
  assert.equal(calls.length, before)
  assert.ok(Object.isFrozen(exposed))
})
