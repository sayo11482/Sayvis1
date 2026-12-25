// Run only against a fresh disposable test database, never a real owner's data.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const base = process.env.SAYVIS_TEST_BASE_URL
const token = process.env.SAYVIS_TEST_SETUP_TOKEN
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH
if (!base || !token) throw new Error('Set SAYVIS_TEST_BASE_URL and SAYVIS_TEST_SETUP_TOKEN. Use a fresh disposable database.')

const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
const page = await context.newPage()
const errors = []
let expectedNetworkFailure = false
page.on('pageerror', err => errors.push(err.message))
page.on('console', msg => { if (msg.type() === 'error' && !expectedNetworkFailure) errors.push(msg.text()) })
try {
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByLabel('نام نمایشی').fill('کاربر آزمایشی')
  await page.getByLabel(/نام کاربری/).fill('testowner')
  await page.getByLabel(/^گذرواژه/).fill('test-password-12345')
  await page.getByLabel('تکرار گذرواژه').fill('test-password-12345')
  await page.getByLabel('کلید راه‌اندازی').fill(token)
  if (process.env.SAYVIS_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.SAYVIS_SCREENSHOT_DIR}/auth.png`, fullPage: true })
  await page.getByRole('button', { name: 'ساخت فضای کاری' }).click()
  await page.getByRole('heading', { name: /سلام کاربر آزمایشی/ }).waitFor()
  await page.getByRole('heading', { name: 'هنوز مأموریتی ثبت نشده' }).waitFor()
  if (process.env.SAYVIS_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.SAYVIS_SCREENSHOT_DIR}/dashboard-empty.png`, fullPage: true })

  // A stored decision session retains its identifier and content, while its
  // category is presented as general decision support rather than trading.
  const oldSessionId = await page.evaluate(async () => {
    const csrf = (await (await fetch('/api/auth/status')).json()).csrf
    const headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }
    const response = await fetch('/api/conference/sessions', { method: 'POST', headers,
      body: JSON.stringify({ question: 'موضوع قدیمی آزمایشی بازار', category: 'decision', providers: [], memory_ids: [] }) })
    if (response.status !== 202) throw new Error('Could not create synthetic legacy session')
    const old = await response.json()
    const imported = await fetch(`/api/conference/sessions/${old.id}/imports`, { method: 'POST', headers,
      body: JSON.stringify({ source_label: 'منبع قدیمی', content: 'محتوای قبلی دست‌نخورده است.' }) })
    if (imported.status !== 201) throw new Error('Could not create synthetic historical answer')
    return old.id
  })
  const navigation = page.getByRole('navigation', { name: 'منوی اصلی' })
  await navigation.getByRole('button', { name: 'کنفرانس هوش‌ها', exact: true }).click()
  await page.getByRole('heading', { name: 'میز کنفرانس هوش‌ها' }).waitFor()
  await page.getByText('محتوای قبلی دست‌نخورده است.').waitFor()
  assert.equal(await page.locator('.conference-session-category').innerText(), 'تصمیم‌گیری')
  await page.getByRole('button', { name: 'تصمیم‌گیری', exact: true }).click()
  await page.getByText('این تحلیل صرفاً اطلاعاتی است؛ فرض‌ها و محاسبات را مستقل بررسی کنید. تصمیم نهایی با شماست.').waitFor()
  assert.equal(await page.getByRole('button', { name: 'مالی و تصمیم', exact: true }).count(), 0)
  const localProvider = page.getByRole('checkbox', { name: 'انتخاب مدل محلی SAYVIS' })
  if (await localProvider.isChecked()) await localProvider.uncheck()
  await page.getByLabel(/سؤال یا متن برای تحلیل/).fill('برای برنامه‌ریزی پروژه گزینه‌ها را مقایسه کن')
  const created = page.waitForResponse(response => response.url().endsWith('/api/conference/sessions') && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'ساخت جلسهٔ دستی', exact: true }).click()
  const decisionResponse = await created
  assert.equal(decisionResponse.status(), 202)
  assert.equal((await decisionResponse.json()).category, 'decision')
  await page.locator('.conference-history button').filter({ hasText: 'موضوع قدیمی آزمایشی بازار' }).click()
  await page.getByText('محتوای قبلی دست‌نخورده است.').waitFor()
  const old = await page.evaluate(async id => (await (await fetch(`/api/conference/sessions/${id}`)).json()), oldSessionId)
  assert.equal(old.category, 'decision')
  assert.equal(old.answers[0].content, 'محتوای قبلی دست‌نخورده است.')
  await navigation.getByRole('button', { name: 'نمای کلی', exact: true }).click()
  await page.getByRole('heading', { name: /سلام کاربر آزمایشی/ }).waitFor()

  // A failed data load must not be displayed as an empty, healthy dashboard.
  expectedNetworkFailure = true
  await page.route('**/api/missions', route => route.abort('internetdisconnected'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('heading', { name: 'اطلاعات بارگیری نشد' }).waitFor()
  await page.getByText('ارتباط با هسته برقرار نشد. اتصال یا سرور را بررسی کنید.').waitFor()
  await page.unroute('**/api/missions')
  expectedNetworkFailure = false
  await page.getByRole('button', { name: 'تلاش دوباره' }).click()
  await page.getByRole('heading', { name: /سلام کاربر آزمایشی/ }).waitFor()

  await page.getByRole('button', { name: 'مأموریت جدید', exact: true }).click()
  const missionDialog = page.getByRole('dialog')
  await missionDialog.getByLabel('عنوان مأموریت').fill('طراحی هستهٔ سایویس')
  await missionDialog.getByLabel(/توضیحات/).fill('یک مأموریت واقعی آزمایشی')
  await missionDialog.getByLabel('اولویت').selectOption('high')
  await missionDialog.getByRole('button', { name: 'ساخت مأموریت' }).click()
  await page.getByText('طراحی هستهٔ سایویس', { exact: true }).waitFor()
  await page.getByLabel('وضعیت مأموریت طراحی هستهٔ سایویس').selectOption('in_progress')
  await page.getByText('وضعیت مأموریت به‌روزرسانی شد.').waitFor()

  await page.getByRole('button', { name: 'ثبت در حافظه', exact: true }).click()
  const memoryDialog = page.getByRole('dialog')
  await memoryDialog.getByLabel('عنوان', { exact: true }).fill('یادداشت آزمایشی')
  await memoryDialog.getByLabel('متن حافظه').fill('<script>window.bad = true</script> متن ذخیره‌شده')
  await memoryDialog.getByLabel('نوع').selectOption('note')
  // The write succeeds but the following list reload fails: tell the user it
  // was saved, close the dialog and allow a reload rather than a duplicate.
  expectedNetworkFailure = true
  await page.route('**/api/memories', route => route.request().method() === 'GET'
    ? route.fulfill({ status: 503, json: { detail: 'آزمون قطع ارتباط' } })
    : route.continue())
  await memoryDialog.getByRole('button', { name: 'افزودن به حافظه' }).click()
  await page.getByRole('heading', { name: 'اطلاعات بارگیری نشد' }).waitFor()
  await page.getByText(/حافظه جدید ثبت شد.*بازخوانی اطلاعات انجام نشد/).waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0, 'a successful save must close the dialog even when refresh fails')
  await page.unroute('**/api/memories')
  expectedNetworkFailure = false
  await page.getByRole('button', { name: 'تلاش دوباره' }).click()
  await page.getByRole('heading', { name: /سلام کاربر آزمایشی/ }).waitFor()
  if (process.env.SAYVIS_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.SAYVIS_SCREENSHOT_DIR}/dashboard-populated.png`, fullPage: true })

  await page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name: 'حافظه', exact: true }).click()
  await page.getByText('یادداشت آزمایشی', { exact: true }).waitFor()
  assert.equal(await page.getByText('یادداشت آزمایشی', { exact: true }).count(), 1, 'a failed refresh must not duplicate a saved memory')
  assert.equal(await page.evaluate(() => window.bad), undefined, 'memory content must render as text, not HTML')
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name: 'حافظه', exact: true }).click()
  await page.getByText('یادداشت آزمایشی', { exact: true }).waitFor()
  if (process.env.SAYVIS_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.SAYVIS_SCREENSHOT_DIR}/memories.png`, fullPage: true })
  await page.getByLabel('ویرایش یادداشت آزمایشی').click()
  await page.getByRole('dialog').getByLabel('متن حافظه').fill('این متن ویرایش شده است.')
  await page.getByRole('dialog').getByRole('button', { name: 'ذخیره تغییرات' }).click()
  await page.getByText('این متن ویرایش شده است.').waitFor()
  page.once('dialog', dialog => dialog.accept())
  await page.getByLabel('حذف یادداشت آزمایشی').click()
  await page.getByRole('heading', { name: 'یک حافظه بسازید' }).waitFor()

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('navigation', { name: 'دسترسی سریع' }).getByRole('button', { name: 'مأموریت‌ها', exact: true }).click()
  await page.getByText('طراحی هستهٔ سایویس', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'mobile page must not overflow horizontally')
  if (process.env.SAYVIS_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.SAYVIS_SCREENSHOT_DIR}/mobile.png`, fullPage: true })
  await page.getByLabel('ویرایش طراحی هستهٔ سایویس').click()
  await page.getByRole('dialog').getByLabel('عنوان مأموریت').fill('طراحی هسته و وب')
  await page.getByRole('dialog').getByRole('button', { name: 'ذخیره تغییرات' }).click()
  await page.getByText('طراحی هسته و وب', { exact: true }).waitFor()
  await page.getByLabel('باز کردن منو').click()
  await page.getByRole('button', { name: 'خروج از حساب', exact: true }).click()
  await page.getByRole('heading', { name: 'خوش برگشتید.' }).waitFor()
  await page.getByLabel(/نام کاربری/).fill('testowner')
  await page.getByLabel(/^گذرواژه/).fill('test-password-12345')
  await page.getByRole('button', { name: 'ورود به فضای کاری' }).click()
  await page.getByRole('heading', { name: /سلام کاربر آزمایشی/ }).waitFor()
  await page.getByText('طراحی هسته و وب', { exact: true }).waitFor()
  page.once('dialog', dialog => dialog.accept())
  await page.getByLabel('حذف طراحی هسته و وب').click()
  await page.getByRole('heading', { name: 'هنوز مأموریتی ثبت نشده' }).waitFor()
  await page.setViewportSize({ width: 320, height: 740 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, '320px page must not overflow horizontally')

  // Revoke the session behind the UI, then ensure a write brings the user back
  // to sign-in rather than leaving them trapped on a stale authenticated screen.
  const revokeStatus = await page.evaluate(async () => {
    const status = await (await fetch('/api/auth/status')).json()
    return (await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': status.csrf }, body: '{}' })).status
  })
  assert.equal(revokeStatus, 200)
  expectedNetworkFailure = true
  await page.getByRole('button', { name: 'مأموریت جدید', exact: true }).click()
  await page.getByRole('dialog').getByLabel('عنوان مأموریت').fill('نشست منقضی')
  await page.getByRole('dialog').getByRole('button', { name: 'ساخت مأموریت' }).click()
  await page.getByRole('heading', { name: 'خوش برگشتید.' }).waitFor()
  await page.getByText('نشست شما منقضی شده یا لغو شده است؛ دوباره وارد شوید.').waitFor()
  expectedNetworkFailure = false
  await page.getByLabel(/نام کاربری/).fill('testowner')
  await page.getByLabel(/^گذرواژه/).fill('test-password-12345')
  await page.getByRole('button', { name: 'ورود به فضای کاری' }).click()
  await page.getByRole('heading', { name: 'هنوز مأموریتی ثبت نشده' }).waitFor()
  assert.deepEqual(errors, [], `browser errors: ${errors.join('; ')}`)
  console.log('PASS: decision-category compatibility, setup, login/logout and revoked-session recovery, mission and memory CRUD, failed-refresh recovery, XSS-safe rendering, reload, mobile layouts')
} finally {
  await context.close()
  await browser.close()
}
