// Run only against a fresh, disposable single-worker SAYVIS server with a
// local model configured. Provider readiness/consent is simulated and the
// simulated cloud POST is intercepted; no external provider is contacted.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const { SAYVIS_TEST_BASE_URL: base, SAYVIS_TEST_SETUP_TOKEN: setupToken, PLAYWRIGHT_CHROMIUM_PATH: executablePath } = process.env
if (!base || !setupToken) throw new Error('Set a disposable test URL and setup token')
const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const errors = [], remoteRequests = []
page.on('pageerror', err => errors.push(err.message))
page.on('request', request => {
  if (new URL(request.url()).origin !== new URL(base).origin) remoteRequests.push(request.url())
})
const nav = name => page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name, exact: true })
const firstTopic = 'این جمله را کوتاه تحلیل کن: امروز هوا خوب است.'
async function noOverflow(width) {
  await page.setViewportSize({ width, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `horizontal overflow at ${width}px`)
}
try {
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByLabel('نام نمایشی').fill('مالک آزمایشی')
  await page.getByLabel(/نام کاربری/).fill('conference-owner')
  await page.getByLabel(/^گذرواژه/).fill('conference-test-password-12345')
  await page.getByLabel('تکرار گذرواژه').fill('conference-test-password-12345')
  await page.getByLabel('کلید راه‌اندازی').fill(setupToken)
  await page.getByRole('button', { name: 'ساخت فضای کاری' }).click()
  await page.getByRole('heading', { name: /سلام مالک آزمایشی/ }).waitFor()
  const memoryIds = await page.evaluate(async () => {
    const csrf = (await (await fetch('/api/auth/status')).json()).csrf
    const add = async (title, content) => (await (await fetch('/api/memories', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify({ title, content, kind: 'note' }),
    })).json()).id
    return [await add('یادداشت انتخابی', 'به پاسخ کوتاه فارسی توجه کن.'), await add('یادداشت خصوصی انتخاب‌نشده', 'باید فقط در این نصب باقی بماند.')]
  })
  // Reload so App's memory list includes the two entries created above.
  await page.reload({ waitUntil: 'networkidle' })
  // Simulate a configured cloud provider in the UI only. There are no API
  // credentials on this server, and the only cloud-selected POST is stubbed.
  await page.route('**/api/conference/providers', async route => {
    const response = await route.fetch()
    const data = await response.json()
    const cloud = data.providers.find(item => item.id === 'openai')
    Object.assign(cloud, { configured: true, model: 'test-model', reason: '' })
    await route.fulfill({ response, json: data })
  })
  await nav('کنفرانس هوش‌ها').click()
  await page.getByRole('heading', { name: 'میز کنفرانس هوش‌ها' }).waitFor()
  const brief = page.getByLabel(/سؤال یا متن برای تحلیل/)
  const cloud = page.getByRole('checkbox', { name: 'انتخاب ChatGPT / OpenAI' })
  const local = page.getByRole('checkbox', { name: 'انتخاب مدل محلی SAYVIS' })
  assert.equal(await local.isChecked(), true, 'only the local configured participant is selected by default')
  assert.equal(await cloud.isChecked(), false, 'a configured cloud provider must not be selected implicitly')
  await page.getByRole('button', { name: 'برنامه‌نویسی', exact: true }).click()
  assert.ok(await page.getByText('راهکار عملی، فرض‌های محیط و یک آزمون یا مثال نقض پیشنهاد کن.').isVisible())
  await page.getByRole('button', { name: 'فارسی و تحلیل متن', exact: true }).click()
  await brief.fill('لطفاً این جمله را بررسی کن: امروز هوا خوب است.')
  await cloud.check()
  let consent = page.getByRole('checkbox', { name: /اجازه می‌دهم/ })
  const startButton = page.getByRole('button', { name: 'شروع بررسی' })
  assert.equal(await startButton.isDisabled(), true, 'cloud execution requires explicit consent')
  await consent.check()
  await brief.fill(firstTopic)
  assert.equal(await consent.isChecked(), false, 'editing the question invalidates consent')
  await consent.check()
  await page.locator('.conference-memory-picker summary').click()
  const chosenMemory = page.locator('.conference-memory-list label').filter({ has: page.getByText('یادداشت انتخابی', { exact: true }) }).getByRole('checkbox')
  await chosenMemory.check()
  assert.equal(await consent.isChecked(), false, 'changing disclosed memories invalidates consent')
  await consent.check()
  let cloudRequest
  const interceptCloud = async route => {
    if (route.request().method() === 'POST') {
      cloudRequest = route.request().postDataJSON()
      return route.fulfill({ status: 409, json: { detail: 'آزمون: هیچ سرویس ابری فراخوانی نشد.' } })
    }
    return route.continue()
  }
  await page.route('**/api/conference/sessions', interceptCloud)
  await startButton.click()
  await page.getByRole('alert').filter({ hasText: 'هیچ سرویس ابری فراخوانی نشد' }).waitFor()
  assert.equal(cloudRequest.external_consent, true)
  assert.deepEqual(cloudRequest.providers, ['local', 'openai'])
  assert.deepEqual(cloudRequest.memory_ids, [memoryIds[0]])
  assert.match(cloudRequest.memory_revisions[memoryIds[0]], /^[a-f0-9]{64}$/)
  assert.ok(!JSON.stringify(cloudRequest).includes(memoryIds[1]))
  await page.unroute('**/api/conference/sessions', interceptCloud)
  // A memory edited in another tab after disclosure must cause a conflict,
  // never silently send new text; the UI refreshes and requires new consent.
  await page.evaluate(async id => {
    const csrf = (await (await fetch('/api/auth/status')).json()).csrf
    const updated = await fetch(`/api/memories/${id}`, { method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify({ content: 'متن تازه و نیازمند تأیید دوباره.' }) })
    if (!updated.ok) throw new Error('Could not edit test memory')
  }, memoryIds[0])
  await cloud.uncheck()
  const staleResponse = page.waitForResponse(response => response.url().endsWith('/api/conference/sessions') && response.request().method() === 'POST')
  await startButton.click()
  assert.equal((await staleResponse).status(), 409)
  await page.getByRole('alert').filter({ hasText: 'حافظه‌های انتخاب‌شده تغییر کرده است' }).waitFor()
  await page.getByText('متن تازه و نیازمند تأیید دوباره.').waitFor()
  await cloud.check()
  assert.equal(await page.getByRole('checkbox', { name: /اجازه می‌دهم/ }).isChecked(), false, 'stale revision requires fresh consent')
  await cloud.uncheck()
  assert.equal(await page.getByRole('checkbox', { name: /اجازه می‌دهم/ }).count(), 0)
  const startResponse = page.waitForResponse(response => response.url().endsWith('/api/conference/sessions') && response.request().method() === 'POST')
  await startButton.click()
  assert.equal((await startResponse).status(), 202)
  await page.getByText('پاسخ دریافت شد', { exact: true }).waitFor({ timeout: 180000 })
  const localCard = page.locator('.conference-answer').filter({ hasText: 'مدل محلی SAYVIS' })
  assert.ok((await localCard.locator('.conference-answer-text').innerText()).trim(), 'real local inference must return text')
  assert.equal(await page.locator('.conference-answer').count(), 1)
  await page.getByRole('button', { name: 'افزودن پاسخ دستی' }).click()
  await page.getByLabel('منبع پاسخ دستی').selectOption({ label: 'Manus' })
  await page.getByLabel('پاسخ کپی‌شده').fill('<script>window.badConference = true</script> یک پاسخ واردشده و نیازمند بررسی.')
  await page.getByRole('button', { name: 'ثبت پاسخ دستی' }).click()
  const manualCard = page.locator('.conference-answer').filter({ hasText: 'Manus' })
  await manualCard.getByText('ورودی دستی، منبع تأییدنشده').waitFor()
  assert.equal(await page.evaluate(() => window.badConference), undefined, 'imported text must never execute as HTML')
  await manualCard.getByRole('button', { name: 'بازبینی برای حافظه' }).click()
  const draft = page.locator('.conference-memory-draft')
  await draft.getByLabel('عنوان', { exact: true }).fill('نکتهٔ بازبینی‌شده از Manus')
  await draft.getByLabel('متن بازبینی‌شده').fill('این نکته را مالک بررسی و اصلاح کرده است.')
  await draft.getByRole('button', { name: 'تأیید و ثبت یادداشت' }).click()
  await page.getByText(/مدل آموزش مجدد ندید/).waitFor()
  const synth = page.getByRole('button', { name: /جمع‌بندی محلی/ })
  assert.equal(await synth.isDisabled(), false)
  await synth.click()
  await page.locator('.conference-summary').waitFor({ timeout: 180000 })
  await page.locator('.conference-summary').getByText(/منابع:/).waitFor()
  assert.ok((await page.locator('.conference-summary p').innerText()).trim(), 'real local synthesis must return text')
  await page.getByRole('button', { name: 'افزودن پاسخ دستی' }).click()
  await page.getByLabel('منبع پاسخ دستی').selectOption({ label: 'MuseBot' })
  await page.getByLabel('پاسخ کپی‌شده').fill('دومین پاسخ دستی و تأییدنشده.')
  await page.getByRole('button', { name: 'ثبت پاسخ دستی' }).click()
  await page.locator('.conference-summary').getByText('نیازمند به‌روزرسانی', { exact: false }).waitFor()
  await page.locator('.conference-projects summary').click()
  await page.getByText('MuseBot یک پروژهٔ مستقل است', { exact: false }).waitFor()
  await noOverflow(390); await noOverflow(320)
  if (process.env.SAYVIS_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.SAYVIS_SCREENSHOT_DIR}/conference-mobile.png`, fullPage: true })
  await page.setViewportSize({ width: 1440, height: 1000 })
  if (process.env.SAYVIS_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.SAYVIS_SCREENSHOT_DIR}/conference-desktop.png`, fullPage: true })
  // Start a second actual local run, look at the old history item, then
  // return to the active one and request best-effort cancellation.
  const secondTopic = 'لطفاً درباره روش‌های مختلف تحلیل متن فارسی چند نکته توضیح بده.'
  await brief.fill(secondTopic)
  const secondResponse = page.waitForResponse(response => response.url().endsWith('/api/conference/sessions') && response.request().method() === 'POST')
  await startButton.click()
  assert.equal((await secondResponse).status(), 202)
  await page.getByRole('button', { name: 'توقف', exact: true }).waitFor()
  const oldHistory = page.locator('.conference-history button').filter({ hasText: firstTopic })
  await oldHistory.click()
  assert.equal(await startButton.isDisabled(), true, 'a different active session still blocks a new run')
  await page.getByText(/تا پایان جلسهٔ در حال اجرا/).waitFor()
  await page.locator('.conference-history button').filter({ hasText: secondTopic }).click()
  await page.getByRole('button', { name: 'توقف', exact: true }).click()
  await page.getByText(/درخواست توقف ثبت شد/).first().waitFor()
  await page.locator('.conference-session-status.cancelled').waitFor({ timeout: 180000 })
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'حذف جلسه' }).click()
  await page.getByText('جلسه حذف شد.').waitFor()
  await page.locator('.conference-history button').filter({ hasText: firstTopic }).click()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'حذف جلسه' }).click()
  await page.getByText('جلسه حذف شد.').waitFor()

  // A manual-only session must work even with no provider selected and
  // must not be mislabeled as an automatic Manus or Muse connection.
  await local.uncheck()
  await brief.fill('یک سؤال برای ثبت پاسخ‌های دستی')
  const manualResponse = page.waitForResponse(response => response.url().endsWith('/api/conference/sessions') && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'ساخت جلسهٔ دستی' }).click()
  const manualCreated = await manualResponse
  assert.equal(manualCreated.status(), 202)
  assert.deepEqual(manualCreated.request().postDataJSON().providers, [])
  await page.getByText('آماده برای ورود دستی', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: 'افزودن پاسخ دستی' }).click()
  await page.getByLabel('منبع پاسخ دستی').selectOption({ label: 'Meta Muse' })
  await page.getByLabel('پاسخ کپی‌شده').fill('متن مستقل که مالک به‌صورت دستی وارد کرده است.')
  await page.getByRole('button', { name: 'ثبت پاسخ دستی' }).click()
  await page.locator('.conference-answer').filter({ hasText: 'Meta Muse' }).getByText('ورودی دستی، منبع تأییدنشده').waitFor()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'حذف جلسه' }).click()
  await page.getByText('جلسه حذف شد.').waitFor()
  await nav('حافظه').click()
  const memory = page.locator('.memory-card').filter({ hasText: 'نکتهٔ بازبینی‌شده از Manus' })
  await memory.waitFor()
  assert.ok(await memory.getByText(/پاسخ دستی با نام ادعایی Manus/).isVisible(), 'provenance persists after deleting the session')
  // Initial load failure has an explicit retry; no implicit cloud call occurs.
  await page.route('**/api/conference/providers', route => route.fulfill({ status: 503, json: { detail: 'خطای آزمایشی' } }))
  await nav('کنفرانس هوش‌ها').click()
  await page.getByRole('button', { name: 'تلاش دوباره برای بارگذاری' }).waitFor()
  await page.unroute('**/api/conference/providers')
  await page.getByRole('button', { name: 'تلاش دوباره برای بارگذاری' }).click()
  await page.getByRole('checkbox', { name: 'انتخاب مدل محلی SAYVIS' }).waitFor()
  assert.deepEqual(remoteRequests, [], 'the browser must not contact third-party hosts')
  assert.deepEqual(errors, [], `Browser errors: ${errors.join('; ')}`)
  console.log('PASS: real local conference and synthesis, explicit consent, independent manual imports, source attribution, memory review, retry and responsive layouts; no external providers contacted')
} finally { await browser.close() }
