// Read-only conference UI smoke (apart from the login audit event). Use the
// disposable/demo account, never put a real credential in source control.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
const { SAYVIS_TEST_BASE_URL: base, SAYVIS_TEST_USERNAME: user, SAYVIS_TEST_PASSWORD: password,
  PLAYWRIGHT_CHROMIUM_PATH: executablePath } = process.env
if (!base || !user || !password) throw new Error('Provide a preview URL and demo credentials')
const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const errors = [], external = []
page.on('pageerror', error => errors.push(error.message))
page.on('request', request => { if (new URL(request.url()).origin !== new URL(base).origin) external.push(request.url()) })
try {
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByLabel(/نام کاربری/).fill(user)
  await page.getByLabel(/^گذرواژه/).fill(password)
  await page.getByRole('button', { name: 'ورود به فضای کاری' }).click()
  await page.getByRole('heading', { name: /سلام/ }).waitFor()
  await page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name: 'کنفرانس هوش‌ها' }).click()
  await page.getByRole('heading', { name: 'میز کنفرانس هوش‌ها' }).waitFor()
  await page.locator('.maus-phone-guide summary').click()
  assert.equal(await page.getByText('کنترل صفحه هنوز وصل نیست.').isVisible(), true)
  assert.equal(await page.locator('.maus-phone-guide pre').count(), 3)
  assert.equal(await page.locator('.maus-phone-guide pre').nth(1).innerText(), 'npm install -g --ignore-scripts openmausbot@0.1.78')
  assert.equal(await page.getByRole('link', { name: 'راهنمای OpenMausBot' }).getAttribute('href'), 'https://github.com/milind-soni/OpenMausBot')
  assert.equal(await page.getByRole('checkbox', { name: 'انتخاب مدل محلی SAYVIS' }).isChecked(), true)
  for (const name of ['ChatGPT / OpenAI', 'Claude / Anthropic', 'Grok / xAI', 'Gemini / Google', 'OpenMausBot']) {
    assert.equal(await page.getByRole('checkbox', { name: `انتخاب ${name}` }).isDisabled(), true, `${name} must be disabled in demo mode`)
  }
  // If the preview has memories, selecting one must use the backend's current
  // revision contract. This fills a draft only: no conference is submitted.
  await page.locator('.conference-memory-picker summary').click()
  const memoryChoices = page.locator('.conference-memory-list input[type=checkbox]')
  if (await memoryChoices.count()) {
    await memoryChoices.first().check()
    await page.getByLabel(/سؤال یا متن برای تحلیل/).fill('متن آزمایشی بدون ارسال')
    assert.equal(await page.getByRole('button', { name: 'شروع بررسی' }).isEnabled(), true)
  }
  const quick = page.getByRole('navigation', { name: 'دسترسی سریع' })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 740 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `overflow at ${width}`)
    for (const name of ['نمای کلی', 'آواتار صوتی', 'میز کار ایجنت‌ها', 'کنفرانس هوش‌ها', 'مأموریت‌ها']) {
      assert.ok(await quick.getByRole('button', { name, exact: true }).isVisible(), `${name} is reachable at ${width}`)
    }
  }
  await quick.getByRole('button', { name: 'آواتار صوتی' }).click()
  await page.getByRole('heading', { name: /با سایویس صحبت کنید/ }).waitFor()
  await quick.getByRole('button', { name: 'کنفرانس هوش‌ها' }).click()
  await page.getByRole('heading', { name: 'میز کنفرانس هوش‌ها' }).waitFor()
  assert.deepEqual(external, [])
  assert.deepEqual(errors, [])
  console.log('PASS: demo conference, phone guide, memory revision contract, disabled external adapters, mobile navigation and no third-party browser requests')
} finally { await browser.close() }
