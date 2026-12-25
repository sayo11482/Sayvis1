// Run against a disposable, single-worker server with the two named local
// models already configured. Actual generation checks integration, not accuracy.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const { SAYVIS_TEST_BASE_URL: base, SAYVIS_TEST_USERNAME: user, SAYVIS_TEST_PASSWORD: password,
  PLAYWRIGHT_CHROMIUM_PATH: executablePath } = process.env
if (!base || !user || !password) throw new Error('Provide a disposable test URL and credentials')
const secondId = process.env.SAYVIS_TEST_SECOND_MODEL_ID || 'qwen-coder-1.5b'
const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const errors = []
page.on('pageerror', error => errors.push(error.message))
const picker = () => page.getByRole('combobox', { name: 'انتخاب مدل زبانی' })
const nav = name => page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name })
async function selectModel(id) {
  const response = page.waitForResponse(r => r.url().endsWith('/api/models/selected') && r.request().method() === 'PUT')
  await picker().selectOption(id)
  assert.equal((await response).status(), 200)
  await page.waitForFunction(id => document.querySelector('select[aria-label="انتخاب مدل زبانی"]')?.value === id, id)
}
async function noOverflow(width) {
  await page.setViewportSize({ width, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `horizontal overflow at ${width}px`)
}
try {
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByLabel(/نام کاربری/).fill(user)
  await page.getByLabel(/^گذرواژه/).fill(password)
  await page.getByRole('button', { name: 'ورود به فضای کاری' }).click()
  await page.getByRole('heading', { name: /سلام/ }).waitFor()
  await nav('آواتار صوتی').click()
  await picker().waitFor()
  assert.equal(await picker().inputValue(), 'default')
  assert.equal(await picker().locator(`option[value="${secondId}"]`).isDisabled(), false)
  await selectModel(secondId)
  assert.ok(await page.getByText('مدل انتخاب شد؛ در اولین پاسخ بارگذاری می‌شود.').isVisible())

  // Use the actual selected model and verify its identity in the answer.
  await page.getByLabel('متن گفتار شما').fill('سلام، یک جمله کوتاه بگو.')
  const reply = page.waitForResponse(r => r.url().endsWith('/api/voice/respond') && r.request().method() === 'POST', { timeout: 120000 })
  await page.getByRole('button', { name: 'ارسال متن برای پاسخ' }).click()
  await page.waitForFunction(() => document.querySelector('select[aria-label="انتخاب مدل زبانی"]')?.disabled === true)
  const response = await reply
  assert.equal(response.status(), 200)
  const result = await response.json()
  assert.equal(result.model_id, secondId)
  assert.ok(result.text.trim() && result.model_label)
  await page.waitForFunction(label => document.querySelector('.answer-card small')?.textContent === label, result.model_label)
  await noOverflow(390); await noOverflow(320)

  // Navigating to team fetches the same server-wide selection; switching there
  // must be reflected when returning to the voice workspace.
  await page.setViewportSize({ width: 1440, height: 1000 })
  await nav('میز کار ایجنت‌ها').click()
  await picker().waitFor()
  assert.equal(await picker().inputValue(), secondId)
  await selectModel('default')
  await noOverflow(390); await noOverflow(320)
  await page.setViewportSize({ width: 1440, height: 1000 })

  // A conflicting switch stays on the real server selection and reports why.
  await page.route('**/api/models/selected', route => route.fulfill({ status: 409, json: { detail: 'مدل در حال استفاده است.' } }))
  await picker().selectOption(secondId)
  await page.getByRole('alert').filter({ hasText: 'مدل در حال استفاده است.' }).waitFor()
  await page.waitForFunction(() => document.querySelector('select[aria-label="انتخاب مدل زبانی"]')?.value === 'default')
  await page.unroute('**/api/models/selected')

  // A failed native release fails closed in the picker until a restart.
  const actual = await page.evaluate(async () => {
    const token = sessionStorage.getItem('sayvis_preview_session')
    return (await fetch('/api/models', { headers: token ? { 'X-Sayvis-Preview-Session': token } : {} })).json()
  })
  const failed = { ...actual, reason: 'release_failed', available: false,
    models: actual.models.map(item => item.selected ? { ...item, available: false, loaded: false, reason: 'release_failed' } : item) }
  await page.route('**/api/models', route => route.fulfill({ status: 200, json: failed }))
  await page.getByLabel('به‌روزرسانی مدل‌ها').click()
  await page.getByText('آزادسازی مدل قبلی شکست خورده است؛ سرور را دوباره راه‌اندازی کنید.').waitFor()
  assert.equal(await picker().isDisabled(), true)
  await page.unroute('**/api/models')
  await page.getByLabel('به‌روزرسانی مدل‌ها').click()
  await page.waitForFunction(() => document.querySelector('select[aria-label="انتخاب مدل زبانی"]')?.disabled === false)

  await nav('آواتار صوتی').click()
  await picker().waitFor()
  assert.equal(await picker().inputValue(), 'default')
  assert.deepEqual(errors, [], `Browser errors: ${errors.join('; ')}`)
  console.log('PASS: shared model selector, actual selected-model reply and label, 409 recovery, release-failure UI and mobile layouts')
} finally { await browser.close() }
