import { createHash } from 'node:crypto'
import { AGENTS, STARTER_SKILLS } from './catalog.mjs'
import { COMPANY_IDS } from './company.mjs'

const ROLE_IDS = new Set([...AGENTS.map(agent => agent.id), ...COMPANY_IDS])
const MAX_SKILLS = 24
const MAX_ROLE_CHARS = 12000

// Only exact textual duplicates (apart from Unicode normalization, line endings,
// and surrounding whitespace) can be detected reliably without guessing intent.
const contentKey = content => content.normalize('NFC').replace(/\r\n?/g, '\n').trim()
const nameKey = name => name.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase()

function validateRoleBudgets(skills) {
  for (const role of ROLE_IDS) {
    const total = skills.filter(skill => skill.roles?.includes(role)).reduce((sum, skill) => sum + skill.content.length + 2, 0)
    if (total > MAX_ROLE_CHARS) throw new Error('مجموع متن مهارت‌های یکی از ایجنت‌ها از حد مجاز بیشتر است.')
  }
}

function rejectDuplicate(skills, candidate) {
  for (const skill of skills) {
    if (skill.id === candidate.id) continue
    if (nameKey(skill.name) === nameKey(candidate.name)) {
      throw new Error('مهارتی با همین نام از قبل وجود دارد؛ برای مهارت متفاوت نام دیگری انتخاب کنید.')
    }
    if (contentKey(skill.content) === contentKey(candidate.content)) {
      throw new Error('همین متن قبلاً به‌عنوان مهارت نصب شده است؛ برای تغییر نقش‌ها همان فایل و نام قبلی را دوباره انتخاب کنید.')
    }
  }
}

/** Flag old duplicates without deleting or modifying any stored user data. */
export function duplicateSkillIds(skills) {
  const names = new Map(), contents = new Map(), duplicates = new Set()
  for (const skill of skills) {
    for (const [index, key] of [[names, nameKey(skill.name)], [contents, contentKey(skill.content)]]) {
      if (index.has(key)) { duplicates.add(index.get(key)); duplicates.add(skill.id) }
      else index.set(key, skill.id)
    }
  }
  return skills.filter(skill => duplicates.has(skill.id)).map(skill => skill.id)
}

/** Existing duplicate text is sent only once to a role, while files remain intact. */
export function instructionsForRole(skills, role) {
  const seen = new Set(), instructions = []
  for (const skill of skills) {
    if (!skill.roles?.includes(role)) continue
    const key = contentKey(skill.content)
    if (!seen.has(key)) { seen.add(key); instructions.push(skill.content) }
  }
  return instructions.join('\n\n').slice(0, MAX_ROLE_CHARS)
}

export async function installStarterSkills(store, approved) {
  if (approved !== true) throw new Error('برای نصب مهارت‌ها تأیید شما لازم است.')
  return store.update(state => {
    const existing = new Set(state.skills.map(skill => skill.id))
    for (const skill of STARTER_SKILLS) {
      if (!existing.has(skill.id)) {
        rejectDuplicate(state.skills, skill)
        state.skills.push({ ...skill, roles: [skill.role], source: 'bundled', installedAt: Date.now() })
      }
    }
    if (state.skills.length > MAX_SKILLS) throw new Error('تعداد مهارت‌ها از حد مجاز بیشتر است.')
    validateRoleBudgets(state.skills)
    return state
  })
}

export async function installTextSkill(store, input = {}) {
  if (input.approved !== true) throw new Error('برای نصب مهارت تأیید شما لازم است.')
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  const content = typeof input.content === 'string' ? input.content.trim() : ''
  const description = typeof input.description === 'string' ? input.description.trim() : ''
  const roles = Array.isArray(input.roles) ? [...new Set(input.roles)] : []
  if (!name || name.length > 80 || /[\u0000-\u001f]/.test(name)) throw new Error('نام مهارت باید بین ۱ تا ۸۰ نویسه باشد.')
  if (!content || content.length > 12000 || content.includes('\u0000')) throw new Error('متن مهارت باید حداکثر ۱۲٬۰۰۰ نویسه باشد.')
  if (description.length > 240) throw new Error('توضیح مهارت بیش از حد طولانی است.')
  if (!roles.length || roles.some(role => !ROLE_IDS.has(role))) throw new Error('حداقل یک ایجنت معتبر انتخاب کنید.')
  const proposedId = `local:${createHash('sha256').update(name).update('\0').update(content).digest('hex').slice(0, 24)}`
  return store.update(state => {
    const index = state.skills.findIndex(skill => skill.id === proposedId ||
      (skill.source === 'user-approved-text' && nameKey(skill.name) === nameKey(name) && contentKey(skill.content) === contentKey(content)))
    if (index < 0 && state.skills.length >= MAX_SKILLS) throw new Error('تعداد مهارت‌ها از حد مجاز بیشتر است.')
    const id = index >= 0 ? state.skills[index].id : proposedId
    rejectDuplicate(state.skills, { id, name, content })
    const skill = { id, name, description, content, roles, source: 'user-approved-text',
      installedAt: index >= 0 ? state.skills[index].installedAt : Date.now() }
    if (index >= 0) state.skills[index] = skill
    else state.skills.push(skill)
    validateRoleBudgets(state.skills)
    return state
  })
}

export async function removeSkill(store, input = {}) {
  if (input.approved !== true) throw new Error('برای حذف مهارت تأیید شما لازم است.')
  if (typeof input.id !== 'string') throw new Error('شناسهٔ مهارت نامعتبر است.')
  return store.update(state => {
    state.skills = state.skills.filter(skill => skill.id !== input.id)
    return state
  })
}

export function missingRoles(skills) {
  return AGENTS.filter(agent => !skills.some(skill => Array.isArray(skill.roles) && skill.roles.includes(agent.id)))
    .map(agent => agent.id)
}
