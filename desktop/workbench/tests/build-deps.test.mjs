import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createRequire } from 'node:module'
import { crc32 } from 'node:zlib'
import { prepareStage, RUNTIME_FILES } from '../packaging/stage.mjs'
import { packageWindows } from '../packaging/package-win.mjs'

async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-stage-test-'))
  const root = path.join(dir, 'source'), stage = path.join(dir, 'stage')
  await fs.mkdir(root)
  await fs.mkdir(stage)
  const manifest = { name: 'sayvis-windows-workbench', productName: 'SAYVIS Workbench', version: '0.2.0',
    description: 'test', main: 'electron/main.cjs', type: 'module', scripts: { start: 'secret-command' },
    sensitive: 'must-never-be-bundled', devDependencies: { electron: '45.8.1' } }
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify(manifest))
  for (const name of RUNTIME_FILES) {
    const file = path.join(root, name)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, `fixture ${name}`)
  }
  await fs.mkdir(path.join(root, 'dist', 'assets'), { recursive: true })
  await fs.writeFile(path.join(root, 'dist', 'index.html'), '<html>fixture</html>')
  await fs.writeFile(path.join(root, 'dist', 'assets', 'app.js'), 'fixture')
  await fs.mkdir(path.join(root, 'licenses'))
  await fs.writeFile(path.join(root, 'licenses', 'license.txt'), 'fixture')
  await fs.mkdir(path.join(root, 'node_modules', 'private'), { recursive: true })
  await fs.writeFile(path.join(root, 'node_modules', 'private', 'token.txt'), 'secret')
  await fs.writeFile(path.join(root, 'private-data.txt'), 'owner data')
  return { dir, root, stage, async close() { await fs.rm(dir, { recursive: true, force: true }) } }
}

test('Windows packaging stages only the runtime allowlist and a sanitized manifest', async () => {
  const f = await fixture()
  try {
    const result = await prepareStage(f.root, f.stage)
    assert.equal(result.electronVersion, '45.8.1')
    assert.equal(result.manifest.productName, 'SAYVIS Workbench')
    for (const name of ['core/router.mjs', 'core/model-download.mjs', 'core/project-agent.mjs', 'core/project-files.mjs', 'core/project-commands.mjs']) {
      assert.ok(RUNTIME_FILES.includes(name), `${name} must be staged`)
      assert.equal(await fs.readFile(path.join(f.stage, name), 'utf8'), `fixture ${name}`)
    }
    assert.deepEqual((await fs.readdir(f.stage)).sort(), ['THIRD-PARTY-NOTICES.md', 'core', 'dist', 'electron', 'licenses', 'package.json'].sort())
    const json = await fs.readFile(path.join(f.stage, 'package.json'), 'utf8')
    assert.ok(!json.includes('must-never-be-bundled'))
    assert.ok(!json.includes('secret-command'))
    assert.ok(!json.includes('devDependencies'))
    assert.equal(await fs.readFile(path.join(f.stage, 'dist', 'assets', 'app.js'), 'utf8'), 'fixture')
    assert.equal(await fs.readFile(path.join(f.root, 'private-data.txt'), 'utf8'), 'owner data')
    await assert.rejects(fs.access(path.join(f.stage, 'node_modules')))
    await assert.rejects(fs.access(path.join(f.stage, 'private-data.txt')))
    await assert.rejects(prepareStage(f.root, f.stage), /must be empty/)
  } finally { await f.close() }
})

test('Windows packaging refuses symlinks in staged files', { skip: process.platform === 'win32' }, async () => {
  const f = await fixture()
  try {
    await fs.symlink(path.join(f.root, 'private-data.txt'), path.join(f.root, 'dist', 'assets', 'private-link'))
    await assert.rejects(prepareStage(f.root, f.stage), /refuses symbolic links/)
    assert.equal(await fs.readFile(path.join(f.root, 'private-data.txt'), 'utf8'), 'owner data')
  } finally { await f.close() }
})

// Minimal, uncompressed ZIP used only for an offline packager integration
// test. The PE inside is a dependency's signtool fixture, NOT Electron; it is
// never executed, delivered, or mistaken for a working Windows build.
function makeZip(entries) {
  const locals = [], central = []
  let offset = 0
  for (const [filename, data] of entries) {
    const name = Buffer.from(filename), body = Buffer.from(data), crc = crc32(body) >>> 0
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(33, 12)
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(body.length, 22)
    local.writeUInt16LE(name.length, 26)
    locals.push(local, name, body)
    const directory = Buffer.alloc(46)
    directory.writeUInt32LE(0x02014b50, 0); directory.writeUInt16LE(20, 4); directory.writeUInt16LE(20, 6)
    directory.writeUInt16LE(33, 14); directory.writeUInt32LE(crc, 16); directory.writeUInt32LE(body.length, 20)
    directory.writeUInt32LE(body.length, 24); directory.writeUInt16LE(name.length, 28); directory.writeUInt32LE(offset, 42)
    central.push(directory, name)
    offset += local.length + name.length + body.length
  }
  const centralBytes = Buffer.concat(central), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralBytes.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, centralBytes, end])
}

test('portable packaging assembles a synthetic PE fixture without overwriting existing output', async () => {
  const f = await fixture()
  try {
    const require = createRequire(import.meta.url)
    const packagerRequire = createRequire(require.resolve('@electron/packager'))
    const signEntry = packagerRequire.resolve('@electron/windows-sign')
    const fakeExe = await fs.readFile(path.resolve(path.dirname(signEntry), '..', 'vendor', 'signtool.exe'))
    // Remove the PE certificate-directory pointer in this temporary copy only;
    // packager's resource editor deliberately refuses signed executables.
    const pe = fakeExe.readUInt32LE(0x3c), optional = pe + 24
    const directoryOffset = optional + (fakeExe.readUInt16LE(optional) === 0x20b ? 112 : 96)
    fakeExe.fill(0, directoryOffset + 4 * 8, directoryOffset + 5 * 8)
    const zipDir = path.join(f.dir, 'fake-electron-zips')
    await fs.mkdir(zipDir)
    await fs.writeFile(path.join(zipDir, 'electron-v45.8.1-win32-x64.zip'), makeZip([
      ['electron.exe', fakeExe], ['resources/default_app.asar', Buffer.from('synthetic')],
    ]))
    await fs.mkdir(path.join(f.root, 'release'))
    await fs.writeFile(path.join(f.root, 'release', 'existing-output.txt'), 'do not replace')
    const first = await packageWindows({ root: f.root, electronZipDir: zipDir, quiet: true })
    assert.ok((await fs.stat(path.join(first, 'SAYVIS Workbench.exe'))).size > 1000)
    assert.equal(await fs.readFile(path.join(first, 'resources', 'app', 'core', 'workspace.mjs'), 'utf8'), 'fixture core/workspace.mjs')
    await assert.rejects(fs.access(path.join(first, 'resources', 'app', 'node_modules')))
    await assert.rejects(fs.access(path.join(first, 'resources', 'app', 'private-data.txt')))
    const second = await packageWindows({ root: f.root, electronZipDir: zipDir, quiet: true })
    assert.notEqual(first, second)
    assert.equal(await fs.readFile(path.join(f.root, 'release', 'existing-output.txt'), 'utf8'), 'do not replace')
    assert.ok((await fs.stat(path.join(first, 'SAYVIS Workbench.exe'))).size > 1000)
  } finally { await f.close() }
})

test('the shared React, React DOM and Scheduler notice preserves all three upstream licenses', async () => {
  const require = createRequire(import.meta.url)
  const shared = await fs.readFile(new URL('../licenses/React.txt', import.meta.url), 'utf8')
  for (const pkg of ['react', 'react-dom', 'scheduler']) {
    const upstream = path.join(path.dirname(require.resolve(pkg)), 'LICENSE')
    assert.equal(await fs.readFile(upstream, 'utf8'), shared, `${pkg} license needs a separate notice`)
  }
  const notice = await fs.readFile(new URL('../THIRD-PARTY-NOTICES.md', import.meta.url), 'utf8')
  for (const label of ['React', 'React DOM', 'Scheduler', 'licenses/React.txt']) assert.ok(notice.includes(label))
})
