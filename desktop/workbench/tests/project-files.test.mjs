import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { ProjectFiles, validateProjectPath, requiresProjectApproval } from '../core/project-files.mjs'

async function fixture() {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-project-'))
  const dir = path.join(parent, 'site'), outside = path.join(parent, 'outside')
  await fs.mkdir(path.join(dir, 'src'), { recursive: true })
  await fs.mkdir(outside)
  await fs.writeFile(path.join(dir, 'src', 'app.js'), 'const before = true;\n')
  await fs.writeFile(path.join(dir, '.env'), 'DONT_SEND=secret')
  await fs.writeFile(path.join(dir, 'credentials.json'), '{"token":"secret"}')
  await fs.writeFile(path.join(dir, 'package-lock.json'), '{"hidden":"lock"}')
  await fs.writeFile(path.join(dir, 'package.json'), '{"name":"site"}')
  await fs.mkdir(path.join(dir, 'node_modules'))
  await fs.writeFile(path.join(dir, 'node_modules', 'hidden.js'), 'hidden')
  await fs.writeFile(path.join(outside, 'untouched.js'), 'outside')
  const project = await ProjectFiles.open(dir)
  return { dir, outside, project, async close() { await fs.rm(parent, { recursive: true, force: true }) } }
}

test('only bounded, non-hidden supported project files are visible to the model', async () => {
  const f = await fixture()
  try {
    const { paths } = await f.project.list()
    assert.deepEqual(paths, ['package.json', 'src/app.js'])
    for (const value of ['../outside/untouched.js', '/etc/passwd', 'C:/outside.js', '..\\outside.js', '.env',
      'node_modules/hidden.js', 'src/../../x.js', 'src/.hidden.js', 'src/NUL.txt', 'secret.json', 'api-key.js', 'apiKey.json', 'keys.json', 'package-lock.json', 'file.pem', 'x.js:stream', 'src/unsafe\u202e.js']) {
      assert.throws(() => validateProjectPath(value), undefined, value)
      await assert.rejects(f.project.read(value), undefined, value)
      await assert.rejects(f.project.write(value, 'malicious'), undefined, value)
    }
    assert.equal(await fs.readFile(path.join(f.outside, 'untouched.js'), 'utf8'), 'outside')
    assert.equal(requiresProjectApproval('package.json'), true)
    assert.equal(requiresProjectApproval('vite.config.js'), true)
    assert.equal(requiresProjectApproval('src/app.js'), false)
    await assert.rejects(ProjectFiles.open(os.homedir()), /خانه|ریشه/)
    await assert.rejects(ProjectFiles.open(path.parse(f.dir).root), /خانه|ریشه/)
  } finally { await f.close() }
})

test('existing files must be read completely, conflicts are detected, and approved undo restores content', async () => {
  const f = await fixture(), file = path.join(f.dir, 'src', 'app.js')
  try {
    await assert.rejects(f.project.write('src/app.js', 'changed'), /ابتدا/)
    assert.equal(await f.project.read('src/app.js'), 'const before = true;\n')
    await fs.writeFile(file, 'outside edit')
    await assert.rejects(f.project.write('src/app.js', 'changed'), /تغییر کرده/)
    assert.equal(await fs.readFile(file, 'utf8'), 'outside edit')
    await f.project.read('src/app.js')
    const result = await f.project.write('src/app.js', 'const after = true;\n')
    assert.equal(result.created, false)
    assert.equal(await fs.readFile(file, 'utf8'), 'const after = true;\n')
    await assert.rejects(f.project.undoLast(false), /تأیید/)
    await fs.writeFile(file, 'concurrent owner edit')
    await assert.rejects(f.project.undoLast(true), /عوض شده/)
    await fs.writeFile(file, 'const after = true;\n')
    assert.deepEqual(await f.project.undoLast(true), { path: 'src/app.js', removed: false })
    assert.equal(await fs.readFile(file, 'utf8'), 'outside edit')
  } finally { await f.close() }
})

test('new files can be created in safe subfolders and removed only by confirmed undo', async () => {
  const f = await fixture()
  try {
    const result = await f.project.write('src/components/card.js', 'export const card = 1;\n')
    assert.equal(result.created, true)
    assert.equal(await fs.readFile(path.join(f.dir, 'src/components/card.js'), 'utf8'), 'export const card = 1;\n')
    assert.equal(f.project.snapshot().changes.length, 1)
    await assert.rejects(f.project.undoLast(), /تأیید/)
    assert.equal((await f.project.undoLast(true)).removed, true)
    await assert.rejects(fs.access(path.join(f.dir, 'src/components/card.js')))
    assert.ok((await fs.stat(path.join(f.dir, 'src/components'))).isDirectory()) // no implicit directory removal
  } finally { await f.close() }
})

test('links, special files, non-UTF8 and oversized files are never followed or overwritten', { skip: process.platform === 'win32' }, async () => {
  const f = await fixture()
  try {
    await fs.symlink(path.join(f.outside, 'untouched.js'), path.join(f.dir, 'src', 'link.js'))
    await fs.symlink(f.outside, path.join(f.dir, 'src', 'linked-dir'))
    await fs.link(path.join(f.outside, 'untouched.js'), path.join(f.dir, 'src', 'hard.js'))
    await fs.writeFile(path.join(f.dir, 'src', 'huge.js'), 'x'.repeat(7000))
    await fs.writeFile(path.join(f.dir, 'src', 'binary.js'), Buffer.from([0xff, 0xfe, 0xfd]))
    for (const name of ['src/link.js', 'src/linked-dir/untouched.js', 'src/hard.js', 'src/huge.js', 'src/binary.js']) {
      await assert.rejects(f.project.read(name), undefined, name)
      await assert.rejects(f.project.write(name, 'unsafe'), undefined, name)
    }
    const paths = (await f.project.list()).paths
    assert.ok(!paths.includes('src/link.js'))
    assert.ok(!paths.some(value => value.startsWith('src/linked-dir/')))
    assert.ok(!paths.includes('src/hard.js'))
    assert.equal(await fs.readFile(path.join(f.outside, 'untouched.js'), 'utf8'), 'outside')
  } finally { await f.close() }
})

test('settings require approval at the file boundary, and deleted read files are never recreated', async () => {
  const f = await fixture()
  try {
    for (const name of ['package.json', 'tsconfig.json', 'tsconfig.app.json', 'jsconfig.json', 'vite.config.ts', 'firebase.json']) {
      assert.equal(requiresProjectApproval(name), true, name)
    }
    await f.project.read('package.json')
    const planned = await f.project.inspectWrite('package.json', '{"name":"modified"}')
    await assert.rejects(f.project.write(planned.path, planned.content, { expectedPlan: planned }), /تأیید/)
    assert.equal(await fs.readFile(path.join(f.dir, 'package.json'), 'utf8'), '{"name":"site"}')
    await f.project.write(planned.path, planned.content, { expectedPlan: planned, approvedSensitive: true })
    await f.project.undoLast(true)
    await f.project.read('src/app.js')
    const preview = await f.project.inspectWrite('src/app.js', 'modified')
    await fs.unlink(path.join(f.dir, 'src/app.js'))
    await assert.rejects(f.project.write(preview.path, preview.content, { expectedPlan: preview }), /حذف شده/)
    await assert.rejects(fs.access(path.join(f.dir, 'src/app.js')))
  } finally { await f.close() }
})

test('an already-cancelled write does not create a file or its parent directories', async () => {
  const f = await fixture()
  try {
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(f.project.write('src/new-folder/new.js', 'hello', { signal: controller.signal }), /متوقف/)
    await assert.rejects(fs.access(path.join(f.dir, 'src/new-folder')))
    assert.equal(f.project.snapshot().changes.length, 0)
  } finally { await f.close() }
})

test('bounded reads reject oversized bytes and ordinary permissions survive write and undo', { skip: process.platform === 'win32' }, async () => {
  const f = await fixture()
  try {
    const file = path.join(f.dir, 'src', 'app.js')
    await fs.writeFile(path.join(f.dir, 'src', 'oversized.js'), 'x'.repeat(24 * 1024 + 1))
    await assert.rejects(f.project.read('src/oversized.js'), /بزرگ/)
    await fs.chmod(file, 0o666)
    await f.project.read('src/app.js')
    await f.project.write('src/app.js', 'changed')
    assert.equal((await fs.stat(file)).mode & 0o777, 0o666)
    await f.project.undoLast(true)
    assert.equal((await fs.stat(file)).mode & 0o777, 0o666)
  } finally { await f.close() }
})

test('identical bytes are a no-op and never replace the file or create undo history', async () => {
  const f = await fixture(), file = path.join(f.dir, 'src', 'app.js')
  try {
    const before = await fs.stat(file)
    const original = await f.project.read('src/app.js')
    const plan = await f.project.inspectWrite('src/app.js', original)
    assert.equal(plan.unchanged, true)
    const result = await f.project.write(plan.path, plan.content, { expectedPlan: plan })
    const after = await fs.stat(file)
    assert.equal(result.unchanged, true)
    assert.equal(await fs.readFile(file, 'utf8'), original)
    assert.equal(after.ino, before.ino)
    assert.equal(after.mtimeMs, before.mtimeMs)
    assert.equal(f.project.snapshot().changes.length, 0)
    await assert.rejects(f.project.undoLast(true), /تغییری/)
  } finally { await f.close() }
})

test('a successful write consumes its read grant and the next rewrite needs a fresh read', async () => {
  const f = await fixture(), file = path.join(f.dir, 'src', 'app.js')
  try {
    await f.project.read('src/app.js')
    await f.project.write('src/app.js', 'first change')
    await assert.rejects(f.project.write('src/app.js', 'second change without read'), /ابتدا/)
    assert.equal(await fs.readFile(file, 'utf8'), 'first change')
    assert.equal(await f.project.read('src/app.js'), 'first change')
    await f.project.write('src/app.js', 'second change after read')
    assert.equal(f.project.snapshot().changes.length, 2)
    await f.project.undoLast(true)
    await f.project.undoLast(true)
    assert.equal(await fs.readFile(file, 'utf8'), 'const before = true;\n')
    await f.project.write('src/brand-new.js', 'first version')
    await assert.rejects(f.project.write('src/brand-new.js', 'second without read'), /ابتدا/)
    await f.project.read('src/brand-new.js')
    await f.project.write('src/brand-new.js', 'second after read')
  } finally { await f.close() }
})

test('undo is not a model read grant and unchanged sensitive files need no modification approval', async () => {
  const f = await fixture()
  try {
    const packageText = await f.project.read('package.json')
    const noChange = await f.project.write('package.json', packageText)
    assert.equal(noChange.sensitive, true)
    assert.equal(noChange.unchanged, true)
    assert.equal(f.project.snapshot().changes.length, 0)
    await assert.rejects(f.project.write('package.json', '{"name":"new"}'), /تأیید/)

    await f.project.read('src/app.js')
    await f.project.write('src/app.js', 'changed')
    await f.project.undoLast(true)
    await assert.rejects(f.project.write('src/app.js', 'unread after undo'), /ابتدا/)
    await f.project.read('src/app.js')
    await f.project.write('src/app.js', 'read after undo')
    assert.equal(await fs.readFile(path.join(f.dir, 'src', 'app.js'), 'utf8'), 'read after undo')
  } finally { await f.close() }
})

test('no-op comparison is byte-exact rather than Unicode-normalized', async () => {
  const f = await fixture(), file = path.join(f.dir, 'src', 'app.js')
  try {
    await fs.writeFile(file, '\u00e9\n')
    assert.equal(await f.project.read('src/app.js'), '\u00e9\n')
    const plan = await f.project.inspectWrite('src/app.js', 'e\u0301\n')
    assert.equal(plan.unchanged, false)
    await f.project.write(plan.path, plan.content, { expectedPlan: plan })
    assert.equal(await fs.readFile(file, 'utf8'), 'e\u0301\n')
    assert.equal(f.project.snapshot().changes.length, 1)
    await f.project.undoLast(true)
    assert.equal(await fs.readFile(file, 'utf8'), '\u00e9\n')
  } finally { await f.close() }
})
