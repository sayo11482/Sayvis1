import path from 'node:path'
import os from 'node:os'
import { constants, promises as fs } from 'node:fs'
import { randomBytes } from 'node:crypto'

// This is a conservative application-level file guard, not an OS sandbox.
// A hostile local process can race filesystem checks; generated code can do
// anything the owner permits it to do when executed. No shell is exposed here.
const MAX_FILE_BYTES = 24 * 1024
const MAX_FILE_CHARS = 6000
const MAX_WRITE_BYTES = 16 * 1024
const MAX_PATH_CHARS = 300
const MAX_LIST = 120
const MAX_VISITED = 1200
const MAX_DEPTH = 6
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'vendor', 'target', 'out', '__pycache__'])
const EXT = /\.(?:html?|css|js|mjs|cjs|jsx|ts|tsx|json|md|txt|svg)$/i
const BLOCKED_FILES = /^(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/i
const SENSITIVE_NAME = /(?:^|[._-])(?:secret|secrets|credential|credentials|password|passwords|token|tokens|private|key|keys|apikey|id_rsa|id_ed25519)(?:[._-]|$)/i
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const decoder = new TextDecoder('utf-8', { fatal: true })
const same = (a, b) => a === null ? b === null : b !== null && a.equals(b)

function cleanSegment(name) {
  return !!name && name !== '.' && name !== '..' && !name.startsWith('.') && !/[. ]$/u.test(name) &&
    name.length <= 100 && !/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069<>:"|?*\\]/u.test(name) && !WINDOWS_RESERVED.test(name) && !SENSITIVE_NAME.test(name)
}
export function validateProjectPath(relative) {
  if (typeof relative !== 'string' || !relative || relative.length > MAX_PATH_CHARS || relative.startsWith('/') || relative.includes('\\')) {
    throw new Error('مسیر فایل پروژه معتبر نیست.')
  }
  const parts = relative.split('/')
  if (parts.length > MAX_DEPTH || parts.some(part => !cleanSegment(part))) throw new Error('مسیر فایل پروژه مجاز نیست.')
  if (parts.slice(0, -1).some(part => SKIP_DIRS.has(part.toLowerCase()))) throw new Error('این پوشه از محدودهٔ کار کنار گذاشته شده است.')
  const last = parts.at(-1)
  if (!EXT.test(last) || BLOCKED_FILES.test(last)) throw new Error('نوع یا نام این فایل برای ابزار پروژه مجاز نیست.')
  return parts.join('/')
}
export function requiresProjectApproval(relative) {
  const name = relative.split('/').at(-1)
  return /^(?:package|angular|vercel|firebase|app)\.json$/i.test(name) ||
    /^(?:ts|js)config(?:\.[^.]+)?\.json$/i.test(name) || /(?:^|[._-])config\.(?:js|cjs|mjs|ts|json)$/i.test(name)
}
function inside(root, candidate) {
  const rel = path.relative(root, candidate)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
}
function noLinks(info) {
  if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory())) throw new Error('لینک یا فایل ویژه در پروژه پشتیبانی نمی‌شود.')
  if (info.isFile() && info.nlink > 1) throw new Error('فایل دارای پیوند سخت پشتیبانی نمی‌شود.')
}
function fileIdentityEqual(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.isFile() === b.isFile()
}

export class ProjectFiles {
  static async open(selected) {
    if (typeof selected !== 'string' || !path.isAbsolute(selected)) throw new Error('پوشهٔ پروژه معتبر نیست.')
    const absolute = path.resolve(selected)
    // Avoid accidentally granting an entire drive, filesystem or home folder.
    if (absolute === path.parse(absolute).root || absolute === path.resolve(os.homedir()) ||
        (process.platform === 'win32' && absolute.startsWith('\\\\'))) throw new Error('یک پوشهٔ مشخص پروژه، نه ریشه یا پوشهٔ خانه، انتخاب کنید.')
    const info = await fs.lstat(absolute)
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('پوشهٔ انتخابی باید پوشهٔ واقعی و بدون لینک باشد.')
    const real = await fs.realpath(absolute)
    if (real === path.parse(real).root || real === await fs.realpath(os.homedir()).catch(() => '')) throw new Error('پوشهٔ خانه یا ریشه مجاز نیست.')
    return new ProjectFiles(real, info)
  }
  constructor(root, rootStat) {
    this.root = root
    this.rootStat = rootStat
    this.reads = new Map()
    this.changes = []
  }
  // A previous mission's read is not a write grant for a later mission.
  // Undo history, unlike read grants, persists across missions in this session.
  resetReadGrants() { this.reads.clear() }
  snapshot() {
    return { path: this.root, name: path.basename(this.root),
      changes: this.changes.map(({ id, relative, before, after }) => ({ id, path: relative,
        created: before === null, sensitive: requiresProjectApproval(relative), before: before?.toString('utf8') ?? '', after: after.toString('utf8') })) }
  }
  async verifyRoot() {
    const info = await fs.lstat(this.root)
    if (info.isSymbolicLink() || !info.isDirectory() || info.dev !== this.rootStat.dev || info.ino !== this.rootStat.ino || await fs.realpath(this.root) !== this.root) {
      throw new Error('پوشهٔ پروژه تغییر کرده است؛ دوباره آن را انتخاب کنید.')
    }
  }
  async parentFor(relative, create = false) {
    await this.verifyRoot()
    const parts = validateProjectPath(relative).split('/')
    let current = this.root
    for (const part of parts.slice(0, -1)) {
      current = path.join(current, part)
      let info
      try { info = await fs.lstat(current) } catch (error) {
        if (error?.code !== 'ENOENT' || !create) throw new Error('پوشهٔ والد پیدا نشد یا در دسترس نیست.')
        try { await fs.mkdir(current) } catch (mkdirError) { if (mkdirError?.code !== 'EEXIST') throw mkdirError }
        info = await fs.lstat(current)
      }
      noLinks(info)
      if (!info.isDirectory() || !inside(this.root, await fs.realpath(current))) throw new Error('پوشهٔ والد مجاز نیست.')
    }
    return { parent: current, target: path.join(current, parts.at(-1)) }
  }
  async existing(relative) {
    let target
    try { ({ target } = await this.parentFor(relative)) }
    catch (error) { if (error?.message === 'پوشهٔ والد پیدا نشد یا در دسترس نیست.') return null; throw error }
    let info
    try { info = await fs.lstat(target) } catch (error) { if (error?.code === 'ENOENT') return null; throw error }
    noLinks(info)
    if (!info.isFile() || !inside(this.root, await fs.realpath(target))) throw new Error('فایل انتخابی مجاز نیست.')
    if (info.size > MAX_FILE_BYTES) throw new Error('فایل برای خواندن خودکار بیش از حد بزرگ است.')
    const handle = await fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    try {
      const current = await handle.stat()
      noLinks(current)
      if (!fileIdentityEqual(info, current) || current.size > MAX_FILE_BYTES) throw new Error('فایل هنگام خواندن تغییر کرد.')
      // A file can grow after stat(); never let readFile allocate an unbounded
      // buffer from a concurrently modified project file.
      const buffer = Buffer.allocUnsafe(MAX_FILE_BYTES + 1)
      let offset = 0
      while (offset < buffer.length) {
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
        if (!bytesRead) break
        offset += bytesRead
      }
      const after = await handle.stat()
      if (!fileIdentityEqual(current, after) || current.size !== after.size || current.mtimeMs !== after.mtimeMs) {
        throw new Error('فایل هنگام خواندن تغییر کرد.')
      }
      const bytes = buffer.subarray(0, offset)
      if (bytes.length > MAX_FILE_BYTES || bytes.includes(0)) throw new Error('فایل متنی قابل خواندن نیست.')
      let text
      try { text = decoder.decode(bytes) } catch { throw new Error('فایل باید متن UTF-8 معتبر باشد.') }
      if (text.length > MAX_FILE_CHARS) throw new Error('فایل برای خواندن کامل بیش از حد طولانی است.')
      return { target, bytes, text, mode: current.mode & 0o777 }
    } finally { await handle.close() }
  }
  async read(relative) {
    const clean = validateProjectPath(relative)
    const file = await this.existing(clean)
    if (!file) throw new Error('فایل پیدا نشد.')
    this.reads.set(clean, Buffer.from(file.bytes))
    return file.text
  }
  async list() {
    await this.verifyRoot()
    const paths = [], queue = [{ dir: this.root, prefix: '', depth: 0 }]
    let visited = 0, truncated = false
    while (queue.length && !truncated) {
      const { dir, prefix, depth } = queue.shift()
      const dirInfo = await fs.lstat(dir)
      if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory() || (dir !== this.root && !inside(this.root, await fs.realpath(dir)))) continue
      const stream = await fs.opendir(dir)
      for await (const entry of stream) {
        if (++visited > MAX_VISITED || paths.length >= MAX_LIST) { truncated = true; break }
        if (!cleanSegment(entry.name) || entry.isSymbolicLink()) continue
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name
        if (entry.isDirectory() && depth + 1 < MAX_DEPTH && !SKIP_DIRS.has(entry.name.toLowerCase())) {
          const full = path.join(dir, entry.name)
          const info = await fs.lstat(full)
          if (info.isDirectory() && !info.isSymbolicLink() && inside(this.root, await fs.realpath(full))) queue.push({ dir: full, prefix: relative, depth: depth + 1 })
        } else if (entry.isFile()) {
          try {
            validateProjectPath(relative)
            const info = await fs.lstat(path.join(dir, entry.name))
            if (info.isFile() && info.nlink <= 1 && inside(this.root, await fs.realpath(path.join(dir, entry.name)))) paths.push(relative)
          } catch { /* Hidden, protected and unsupported files never enter the manifest. */ }
        }
      }
    }
    return { paths: paths.sort(), truncated }
  }
  async inspectWrite(relative, content) {
    const clean = validateProjectPath(relative)
    if (typeof content !== 'string' || !content.length || content.includes('\0') || Buffer.byteLength(content) > MAX_WRITE_BYTES || content.length > MAX_FILE_CHARS) {
      throw new Error('محتوای فایل خالی، نامعتبر یا بزرگ‌تر از حد مجاز است.')
    }
    const existing = await this.existing(clean)
    if (existing && !this.reads.has(clean)) throw new Error('برای تغییر فایل موجود، ابتدا باید همان فایل خوانده شود.')
    if (!existing && this.reads.has(clean)) throw new Error('فایل از زمان خواندن حذف شده است؛ تغییر انجام نشد.')
    if (existing && !same(this.reads.get(clean), existing.bytes)) throw new Error('فایل از زمان خواندن تغییر کرده است؛ دوباره آن را بخوانید.')
    return { path: clean, content, created: !existing, sensitive: requiresProjectApproval(clean),
      before: existing?.text ?? '', unchanged: !!existing && existing.bytes.equals(Buffer.from(content, 'utf8')) }
  }
  async write(relative, content, { approvedSensitive = false, expectedPlan = null, signal = null } = {}) {
    if (signal?.aborted) throw new Error('نوشتن پیش از ثبت متوقف شد.')
    const plan = await this.inspectWrite(relative, content)
    if (expectedPlan && (plan.path !== expectedPlan.path || plan.created !== expectedPlan.created ||
        plan.before !== expectedPlan.before || plan.content !== expectedPlan.content || plan.sensitive !== expectedPlan.sensitive ||
        plan.unchanged !== expectedPlan.unchanged)) {
      throw new Error('فایل از زمان بازبینی تغییر کرده است؛ بازنویسی نشد.')
    }
    if (signal?.aborted) throw new Error('نوشتن پیش از ثبت متوقف شد.')
    // Byte-for-byte identical content is not a file change: avoid replacing
    // the inode, changing metadata, or consuming undo history and approvals.
    if (plan.unchanged) return { id: null, path: plan.path, created: false, sensitive: plan.sensitive, unchanged: true, warning: '' }
    if (this.changes.length >= 20) throw new Error('سقف سابقهٔ بازگردانی این نشست پر شده است؛ تغییرها را بررسی کنید.')
    if (plan.sensitive && approvedSensitive !== true) throw new Error('تغییر فایل تنظیمات نیازمند تأیید جداگانه است.')
    const prior = await this.existing(plan.path)
    const expected = prior?.bytes ?? null
    if (plan.created !== !prior) throw new Error('وضعیت فایل پیش از نوشتن تغییر کرد؛ بازنویسی نشد.')
    if (prior && !same(this.reads.get(plan.path), expected)) throw new Error('فایل از زمان خواندن تغییر کرده است.')
    const { parent, target } = await this.parentFor(plan.path, true)
    const temp = path.join(parent, `.sayvis-${randomBytes(12).toString('hex')}.tmp`)
    const next = Buffer.from(content, 'utf8')
    let cleanupWarning = ''
    try {
      await fs.writeFile(temp, next, { flag: 'wx', mode: prior?.mode ?? 0o600 })
      if (prior) await fs.chmod(temp, prior.mode) // preserve ordinary permission bits despite umask
      await this.verifyRoot()
      await this.parentFor(plan.path)
      const again = await this.existing(plan.path)
      if (!same(expected, again?.bytes ?? null)) throw new Error('فایل پیش از نوشتن تغییر کرد؛ بازنویسی نشد.')
      if (signal?.aborted) throw new Error('نوشتن پیش از ثبت متوقف شد.')
      if (prior) await fs.rename(temp, target)
      else {
        await fs.link(temp, target)
        try { await fs.unlink(temp) } catch {
          await fs.rm(temp, { force: true }).catch(() => { cleanupWarning = 'پاک‌سازی فایل موقت ناموفق بود؛ پوشهٔ پروژه را بررسی کنید.' })
        }
      }
    } catch (error) {
      await fs.rm(temp, { force: true }).catch(() => {})
      throw error
    }
    const change = { id: randomBytes(12).toString('hex'), relative: plan.path, before: expected, after: next }
    this.changes.push(change)
    // The model must inspect the current bytes again before another overwrite,
    // including when it created this file earlier in the same mission.
    this.reads.delete(plan.path)
    return { id: change.id, path: plan.path, created: plan.created, sensitive: plan.sensitive, warning: cleanupWarning }
  }
  async undoLast(approved) {
    if (approved !== true) throw new Error('بازگرداندن تغییر نیازمند تأیید شماست.')
    const change = this.changes.at(-1)
    if (!change) throw new Error('تغییری برای بازگرداندن وجود ندارد.')
    const current = await this.existing(change.relative)
    if (!current || !same(current.bytes, change.after)) throw new Error('فایل پس از تغییر سایویس عوض شده است؛ بازگردانی انجام نشد.')
    const { parent, target } = await this.parentFor(change.relative)
    await this.verifyRoot()
    if (change.before === null) {
      // Deleting a newly-created file is only possible after the explicit undo approval.
      const again = await this.existing(change.relative)
      if (!again || !same(again.bytes, change.after)) throw new Error('فایل پیش از بازگردانی تغییر کرد.')
      await fs.unlink(target)
      this.reads.delete(change.relative)
    } else {
      const temp = path.join(parent, `.sayvis-${randomBytes(12).toString('hex')}.tmp`)
      try {
        await fs.writeFile(temp, change.before, { flag: 'wx', mode: current.mode })
        await fs.chmod(temp, current.mode)
        await this.parentFor(change.relative)
        const again = await this.existing(change.relative)
        if (!again || !same(again.bytes, change.after)) throw new Error('فایل پیش از بازگردانی تغییر کرد.')
        await fs.rename(temp, target)
      } catch (error) { await fs.rm(temp, { force: true }).catch(() => {}); throw error }
      // Undo is an owner action, not a model read grant for a future write.
      this.reads.delete(change.relative)
    }
    this.changes.pop()
    return { path: change.relative, removed: change.before === null }
  }
}
