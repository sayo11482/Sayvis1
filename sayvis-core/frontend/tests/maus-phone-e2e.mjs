// Run against a FRESH, disposable loopback server only. Creates and deletes a
// synthetic manual conference; never run this test against a real owner's DB.
// It does not install OpenMausBot, access a phone, or contact a model provider.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const { SAYVIS_TEST_BASE_URL: base, SAYVIS_TEST_SETUP_TOKEN: setupToken, PLAYWRIGHT_CHROMIUM_PATH: executablePath } = process.env
if (!base || !setupToken) throw new Error('Provide a disposable server URL and setup token')
const url = new URL(base)
if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) || !url.port) {
  throw new Error('Use a disposable loopback HTTP server only')
}
const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = [], external = []
page.on('pageerror', error => errors.push(error.message))
page.on('request', request => { if (new URL(request.url()).origin !== url.origin) external.push(request.url()) })
try {
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByLabel('نام نمایشی').fill('مالک آزمایشی')
  await page.getByLabel(/نام کاربری/).fill('maus-phone-test')
  await page.getByLabel(/^گذرواژه/).fill('synthetic-password-12345')
  await page.getByLabel('تکرار گذرواژه').fill('synthetic-password-12345')
  await page.getByLabel('کلید راه‌اندازی').fill(setupToken)
  await page.getByRole('button', { name: 'ساخت فضای کاری' }).click()
  await page.getByRole('heading', { name: /سلام مالک آزمایشی/ }).waitFor()
  await page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name: 'کنفرانس هوش‌ها', exact: true }).click()
  await page.getByRole('heading', { name: 'میز کنفرانس هوش‌ها' }).waitFor()

  const guide = page.locator('.maus-phone-guide')
  await guide.locator('summary').click()
  await guide.getByText('کنترل صفحه هنوز وصل نیست.').waitFor()
  assert.match(await guide.innerText(), /Android\/Termux هنوز آزموده نشده/)
  assert.match(await guide.innerText(), /فقط گفت‌وگوست/)
  assert.match(await guide.locator('pre').nth(0).innerText(), /node --version/)
  assert.equal(await guide.locator('pre').nth(1).innerText(), 'npm install -g --ignore-scripts openmausbot@0.1.78')
  assert.equal(await guide.locator('pre').nth(2).innerText(), 'openmausbot --local --no-pair --no-open')
  assert.equal(await guide.getByRole('link', { name: 'نصب رسمی Termux' }).getAttribute('href'), 'https://github.com/termux/termux-app#installation')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `guide overflows at ${width}`)
    assert.equal(await guide.getByText('کنترل صفحه هنوز وصل نیست.').isVisible(), true)
  }

  const local = page.getByRole('checkbox', { name: 'انتخاب مدل محلی SAYVIS' })
  if (await local.isChecked()) await local.uncheck()
  assert.equal(await page.getByRole('checkbox', { name: 'انتخاب OpenMausBot' }).isDisabled(), true)
  await page.getByLabel(/سؤال یا متن برای تحلیل/).fill('موضوع آزمایشی برای پاسخ دستی')
  const pending = page.waitForResponse(response => response.url().endsWith('/api/conference/sessions') && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'ساخت جلسهٔ دستی' }).click()
  const created = await pending
  assert.equal(created.status(), 202)
  assert.deepEqual(created.request().postDataJSON().providers, [])
  await page.getByText('آماده برای ورود دستی', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: 'افزودن پاسخ دستی' }).click()
  await page.getByLabel('منبع پاسخ دستی').selectOption({ label: 'OpenMausBot' })
  await page.getByLabel('پاسخ کپی‌شده').fill('فقط متن ساختگی واردشده توسط کاربر')
  const pendingImport = page.waitForResponse(response => response.url().endsWith('/imports') && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'ثبت پاسخ دستی' }).click()
  const imported = await pendingImport
  assert.equal(imported.status(), 201)
  const answer = (await imported.json()).answers[0]
  assert.equal(answer.source_kind, 'manual')
  assert.equal(answer.source_label, 'OpenMausBot')
  await page.locator('.conference-answer').filter({ hasText: 'OpenMausBot' }).getByText('ورودی دستی، منبع تأییدنشده').waitFor()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'حذف جلسه' }).click()
  await page.getByText('جلسه حذف شد.').waitFor()
  assert.deepEqual(external, [])
  assert.deepEqual(errors, [])
  console.log('PASS: phone guide at 320/390px and manual OpenMausBot import, without external requests')
} finally { await browser.close() }
