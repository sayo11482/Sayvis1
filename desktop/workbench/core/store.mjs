import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { COMPANY_IDS, COMPANY_MEMORY_ENTRIES, COMPANY_MEMORY_TASK_LIMIT, COMPANY_MEMORY_OUTPUT_LIMIT } from './company.mjs'

const EMPTY_STATE = () => ({ schema: 1, skills: [] })
const MAX_FILE_BYTES = 1024 * 1024
// Old role IDs remain valid; company roles add no migration or automatic writes.
const ROLE_IDS = new Set(['arena', 'analyst', 'reviewer', ...COMPANY_IDS])

// Persistent company memory is opt-in. Treat corrupted or unexpected data as
// an error rather than silently deleting or rewriting an owner's old file.
function validCompanyMemory(memory) {
  if (!memory || typeof memory !== 'object' || Array.isArray(memory)) return false
  if (Object.keys(memory).length !== COMPANY_IDS.length || Object.keys(memory).some(id => !COMPANY_IDS.includes(id))) return false
  return COMPANY_IDS.every(id => Array.isArray(memory[id]) && memory[id].length <= COMPANY_MEMORY_ENTRIES && memory[id].every(entry =>
    entry && typeof entry === 'object' && typeof entry.task === 'string' && entry.task.length > 0 && entry.task.length <= COMPANY_MEMORY_TASK_LIMIT &&
    typeof entry.output === 'string' && entry.output.length > 0 && entry.output.length <= COMPANY_MEMORY_OUTPUT_LIMIT &&
    typeof entry.taskTruncated === 'boolean' && typeof entry.outputTruncated === 'boolean' && Number.isSafeInteger(entry.at) && entry.at >= 0))
}

function validState(value) {
  if (!value || value.schema !== 1 || !Array.isArray(value.skills) || value.skills.length > 24) return false
  if (value.companyMemory !== undefined && !validCompanyMemory(value.companyMemory)) return false
  const ids = new Set()
  const budgets = new Map([...ROLE_IDS].map(role => [role, 0]))
  for (const skill of value.skills) {
    if (!skill || typeof skill !== 'object' || typeof skill.id !== 'string' || !skill.id || skill.id.length > 128 || ids.has(skill.id) ||
        typeof skill.name !== 'string' || !skill.name.trim() || skill.name.length > 80 ||
        typeof skill.content !== 'string' || !skill.content.trim() || skill.content.length > 12000 || skill.content.includes('\u0000') ||
        !Array.isArray(skill.roles) || !skill.roles.length || skill.roles.length > ROLE_IDS.size ||
        new Set(skill.roles).size !== skill.roles.length || skill.roles.some(role => !ROLE_IDS.has(role)) ||
        !['bundled', 'user-approved-text'].includes(skill.source)) return false
    ids.add(skill.id)
    for (const role of skill.roles) budgets.set(role, budgets.get(role) + skill.content.length + 2)
  }
  return [...budgets.values()].every(total => total <= 12000)
}

/** A separate data file; never reads or overwrites the legacy Windows config. */
export class WorkspaceStore {
  constructor(file) {
    this.file = file
    this.state = null
    this.pending = Promise.resolve()
  }

  async load() {
    if (this.state) return this.snapshot()
    try {
      const info = await fs.stat(this.file)
      if (info.size > MAX_FILE_BYTES) throw new Error('فایل تنظیمات بزرگ‌تر از حد مجاز است.')
      const value = JSON.parse(await fs.readFile(this.file, 'utf8'))
      if (!validState(value)) throw new Error('ساختار تنظیمات قابل خواندن نیست.')
      this.state = value
    } catch (error) {
      if (error?.code === 'ENOENT') this.state = EMPTY_STATE()
      else throw new Error('خواندن داده‌های میز کار ناموفق بود؛ هیچ فایلی بازنویسی نشد.')
    }
    return this.snapshot()
  }

  snapshot() {
    if (!this.state) throw new Error('داده‌ها هنوز بارگذاری نشده‌اند.')
    return structuredClone(this.state)
  }

  async update(mutator) {
    // Serialize writes so two confirmations cannot silently overwrite each other.
    const operation = this.pending.then(async () => {
      await this.load()
      const next = mutator(this.snapshot())
      if (!validState(next)) throw new Error('ساختار داده‌های میز کار معتبر نیست؛ تنظیم قبلی حفظ شد.')
      const encoded = JSON.stringify(next, null, 2)
      if (Buffer.byteLength(encoded) > MAX_FILE_BYTES) throw new Error('داده‌های مهارت‌ها از حد مجاز بیشتر است.')
      const dir = path.dirname(this.file)
      await fs.mkdir(dir, { recursive: true, mode: 0o700 })
      const temp = path.join(dir, `.sayvis-${randomBytes(12).toString('hex')}.tmp`)
      try {
        await fs.writeFile(temp, encoded, { flag: 'wx', mode: 0o600 })
        await fs.rename(temp, this.file)
      } catch {
        await fs.rm(temp, { force: true }).catch(() => {})
        throw new Error('ذخیرهٔ محلی ناموفق بود؛ تنظیم قبلی حفظ شد.')
      }
      this.state = next
      return this.snapshot()
    })
    this.pending = operation.catch(() => {})
    return operation
  }
}
