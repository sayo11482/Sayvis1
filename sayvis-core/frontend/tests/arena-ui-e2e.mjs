// Run only against tests/arena_ui_test_server.py with an empty disposable DB.
// That server replaces every external transport with a synthetic response.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const { SAYVIS_TEST_BASE_URL: base, SAYVIS_ARENA_UI_TEST_TOKEN: setupToken,
  PLAYWRIGHT_CHROMIUM_PATH: executablePath, SAYVIS_SCREENSHOT_DIR: screens } = process.env
if (!base || !setupToken) throw new Error('Set a disposable test URL and synthetic setup token')
const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const errors = [], remoteRequests = []
page.on('pageerror', error => errors.push(error.message))
page.on('request', request => {
  if (new URL(request.url()).origin !== new URL(base).origin) remoteRequests.push(request.url())
})
const nav = name => page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name, exact: true })
const topic = 'برای ساخت یک برنامهٔ وب کوچک چه گام‌هایی لازم است؟'
const first = '<script>window.badArena = true</script> پاسخ اول برای بررسی.'
const second = 'پاسخ دوم و پیشنهاد آزمون‌های برنامه.'
const third = 'پاسخ خصوصی انتخاب‌نشده برای تست.'
async function noOverflow(width) {
  await page.setViewportSize({ width, height: 850 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `horizontal overflow at ${width}px`)
}
async function checkAstryxButton(button) {
  assert.match(await button.getAttribute('class'), /astryx-button/)
  assert.equal(await button.getAttribute('type'), 'submit')
  const style = await button.evaluate(element => ({ direction: getComputedStyle(element).direction,
    background: getComputedStyle(element).backgroundColor, image: getComputedStyle(element).backgroundImage }))
  assert.equal(style.direction, 'rtl')
  assert.ok(style.background !== 'rgba(0, 0, 0, 0)' || style.image !== 'none', 'button background must be visible')
}
async function addManual(source, content) {
  await page.getByRole('button', { name: 'افزودن پاسخ دستی' }).click()
  await page.getByLabel('منبع پاسخ دستی').selectOption({ label: source })
  await page.getByLabel('پاسخ کپی‌شده').fill(content)
  await page.getByRole('button', { name: 'ثبت پاسخ دستی' }).click()
  await page.locator('.conference-answer').filter({ hasText: source }).getByText('ورودی دستی، منبع تأییدنشده').waitFor()
}
try {
  await page.goto(base, { waitUntil: 'networkidle' })
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
  const setup = page.getByRole('button', { name: 'ساخت فضای کاری' })
  await checkAstryxButton(setup)
  if (screens) await page.screenshot({ path: `${screens}/astryx-setup.png`, fullPage: true })
  await page.getByLabel('نام نمایشی').fill('مالک آزمایشی')
  await page.getByLabel(/نام کاربری/).fill('arena-test-owner')
  await page.getByLabel(/^گذرواژه/).fill('arena-test-password-12345')
  await page.getByLabel('تکرار گذرواژه').fill('arena-test-password-12345')
  await page.getByLabel('کلید راه‌اندازی').fill(setupToken)
  let releaseSetup
  const setupGate = new Promise(resolve => { releaseSetup = resolve })
  const slowSetup = async route => { await setupGate; await route.continue() }
  await page.route('**/api/auth/setup', slowSetup)
  const setupResponse = page.waitForResponse(response => response.url().endsWith('/api/auth/setup') && response.request().method() === 'POST')
  await setup.click()
  const busySetup = page.getByRole('button', { name: 'در حال بررسی…' })
  await busySetup.waitFor()
  assert.equal(await busySetup.isDisabled(), true, 'Astryx submit remains disabled while setup is pending')
  releaseSetup()
  assert.equal((await setupResponse).status(), 201)
  await page.unroute('**/api/auth/setup', slowSetup)
  await page.getByRole('heading', { name: /سلام مالک آزمایشی/ }).waitFor()
  // Exercise the actual login variant of the same component as well.
  await page.getByRole('button', { name: 'خروج از حساب', exact: true }).first().click()
  const login = page.getByRole('button', { name: 'ورود به فضای کاری' })
  await login.waitFor(); await checkAstryxButton(login)
  await page.getByLabel(/نام کاربری/).fill('arena-test-owner')
  await page.getByLabel(/^گذرواژه/).fill('arena-test-password-12345')
  await login.click()
  await page.getByRole('heading', { name: /سلام مالک آزمایشی/ }).waitFor()
  // A private unselected memory must not be sent to the synthetic provider.
  await page.evaluate(async () => {
    const csrf = (await (await fetch('/api/auth/status')).json()).csrf
    const response = await fetch('/api/memories', { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify({ title: 'حافظهٔ خصوصی', content: 'حافظه‌ای که انتخاب نشده است', kind: 'note' }) })
    if (!response.ok) throw new Error('Could not create test memory')
  })
  await nav('کنفرانس هوش‌ها').click()
  await page.getByRole('heading', { name: 'میز کنفرانس هوش‌ها' }).waitFor()
  const arenaParticipant = page.getByRole('checkbox', { name: 'انتخاب Arena API · مدل متنی' })
  assert.equal(await arenaParticipant.isEnabled(), true)
  assert.equal(await arenaParticipant.isChecked(), false, 'cloud participants are never implicitly selected')
  const create = page.getByRole('button', { name: 'ساخت جلسهٔ دستی' })
  await checkAstryxButton(create)
  assert.equal(await create.isDisabled(), true)
  await page.getByLabel(/سؤال یا متن برای تحلیل/).fill(topic)
  assert.equal(await create.isEnabled(), true)
  await create.click()
  await page.getByText('آماده برای ورود دستی', { exact: true }).first().waitFor()
  await addManual('Manus', first)
  await addManual('ChatGPT', second)
  await addManual('MuseBot', third)
  assert.equal(await page.evaluate(() => window.badArena), undefined, 'imported text must render as text, not HTML')
  const secondCard = page.locator('.conference-answer').filter({ hasText: 'ChatGPT' })
  const thirdCard = page.locator('.conference-answer').filter({ hasText: 'MuseBot' })
  await thirdCard.getByRole('checkbox', { name: 'انتخاب برای جمع‌بندی' }).uncheck()
  const openReview = page.getByRole('button', { name: 'بازبینی داده برای Arena' })
  await openReview.click()
  const review = page.locator('.conference-arena-review')
  await review.waitFor()
  const visiblePayload = await review.locator('.conference-arena-payload').innerText()
  assert.ok(visiblePayload.includes(topic) && visiblePayload.includes(first) && visiblePayload.includes(second))
  assert.ok(!visiblePayload.includes(third), 'the review includes exactly the selected answer texts')
  assert.ok((await review.innerText()).includes('هزینه'), 'retention and potential costs are disclosed')
  assert.ok((await review.innerText()).includes('arena-auto'), 'the configured model must be reviewed')
  const approve = page.getByRole('checkbox', { name: /همین پرسش و همین پاسخ‌های انتخابی/ })
  const send = page.getByRole('button', { name: 'ارسال یک‌باره برای جمع‌بندی متنی' })
  assert.equal(await send.isDisabled(), true)
  await approve.check()
  assert.equal(await send.isEnabled(), true)
  // Changing selection invalidates the old approval, even if restored later.
  await secondCard.getByRole('checkbox', { name: 'انتخاب برای جمع‌بندی' }).uncheck()
  await review.waitFor({ state: 'hidden' })
  await secondCard.getByRole('checkbox', { name: 'انتخاب برای جمع‌بندی' }).check()
  await openReview.click()
  assert.equal(await approve.isChecked(), false)
  for (const width of [390, 320]) await noOverflow(width)
  if (screens) await page.screenshot({ path: `${screens}/arena-review-mobile.png`, fullPage: true })
  await page.setViewportSize({ width: 1440, height: 1000 })
  if (screens) await page.screenshot({ path: `${screens}/arena-review-desktop.png`, fullPage: true })
  // A failed attempt consumes consent; the UI does not silently retry it.
  let failedPayload
  const rejectAttempt = async route => {
    failedPayload = route.request().postDataJSON()
    await route.fulfill({ status: 409, json: { detail: 'خطای ساختگی؛ درخواست خارجی ارسال نشد.' } })
  }
  await page.route('**/api/conference/sessions/*/arena-summary', rejectAttempt)
  await approve.check(); await send.click()
  await page.getByRole('alert').filter({ hasText: 'خطای ساختگی' }).waitFor()
  assert.equal(failedPayload.external_consent, true)
  await review.waitFor({ state: 'hidden' })
  await page.unroute('**/api/conference/sessions/*/arena-summary', rejectAttempt)
  await openReview.click()
  assert.equal(await approve.isChecked(), false, 'each retry requires a fresh explicit approval')
  await approve.check()
  const answerResponse = page.waitForResponse(response => response.url().endsWith('/arena-summary') && response.request().method() === 'POST')
  await send.click()
  const response = await answerResponse
  assert.equal(response.status(), 202)
  const request = response.request().postDataJSON()
  assert.equal(request.external_consent, true)
  assert.equal(request.question, topic)
  assert.equal(request.model, 'arena-auto')
  assert.deepEqual(request.answers.map(answer => answer.content).sort(), [first, second].sort())
  assert.ok(!JSON.stringify(request).includes(third) && !JSON.stringify(request).includes('حافظه‌ای که انتخاب نشده است'))
  const summary = page.locator('.conference-summary')
  await summary.getByText('جمع‌بندی Arena API · متنی').waitFor({ timeout: 15000 })
  assert.ok((await summary.innerText()).includes('برنامهٔ ساختگی'))
  assert.ok((await summary.innerText()).includes('arena-auto'))
  assert.ok((await summary.innerText()).includes('ورودی گزارش‌شده'))
  await summary.getByRole('button', { name: 'بازبینی برای حافظه' }).click()
  const draft = page.locator('.conference-memory-draft')
  await draft.getByLabel('عنوان', { exact: true }).fill('یادداشت Arena بازبینی‌شده')
  await draft.getByLabel('متن بازبینی‌شده').fill('این یادداشت را مالک بررسی کرده است.')
  await draft.getByRole('button', { name: 'تأیید و ثبت یادداشت' }).click()
  await page.getByText(/مدل آموزش مجدد ندید/).waitFor()
  await nav('حافظه').click()
  const memory = page.locator('.memory-card').filter({ hasText: 'یادداشت Arena بازبینی‌شده' })
  await memory.waitFor()
  assert.ok((await memory.innerText()).includes('جمع‌بندی Arena API'), 'saved provenance must not say local')
  await nav('کنفرانس هوش‌ها').click()
  await page.locator('.conference-summary').getByText('جمع‌بندی Arena API · متنی').waitFor()
  // A frontend updated before its server must describe the mismatch rather
  // than suggesting a configured API is available on that old backend.
  await nav('حافظه').click()
  const oldCatalogue = async route => {
    const response = await route.fetch()
    const data = await response.json()
    data.providers = data.providers.filter(item => item.id !== 'arena')
    await route.fulfill({ response, json: data })
  }
  await page.route('**/api/conference/providers', oldCatalogue)
  await nav('کنفرانس هوش‌ها').click()
  await page.getByText('نیازمند سرور جدید', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'بازبینی داده برای Arena' }).isDisabled(), true)
  await noOverflow(320)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.unroute('**/api/conference/providers', oldCatalogue)
  await page.locator('.sidebar').getByRole('button', { name: /مسیر توسعه/ }).click()
  await page.getByRole('heading', { name: 'محیط ساخت وب' }).waitFor()
  assert.ok((await page.locator('.privacy-notice').innerText()).includes('هنوز پیاده‌سازی نشده'))
  for (const width of [390, 320]) await noOverflow(width)
  assert.deepEqual(remoteRequests, [], 'the browser must not contact third-party hosts')
  assert.deepEqual(errors, [], `Browser errors: ${errors.join('; ')}`)
  console.log('PASS: real Astryx auth/conference controls, RTL/mobile layouts, consent invalidation, synthetic Arena round-trip and provenance; no external calls')
} finally {
  await browser.close()
}
