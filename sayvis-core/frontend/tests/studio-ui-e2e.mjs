// Run only against tests/studio_ui_test_server.py and a disposable database.
// Its local model is synthetic; browser isolation tests use synthetic content.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const { SAYVIS_TEST_BASE_URL: base, SAYVIS_STUDIO_UI_TEST_TOKEN: setupToken,
  PLAYWRIGHT_CHROMIUM_PATH: executablePath, SAYVIS_SCREENSHOT_DIR: screens } = process.env
if (!base || !setupToken) throw new Error('Provide a disposable test URL and synthetic setup token')
const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true, reducedMotion: 'reduce' })
const page = await context.newPage()
const errors = [], external = [], blocked = [], escaped = []
page.on('pageerror', error => errors.push(error.message))
page.on('request', request => {
  const url = new URL(request.url())
  if (['http:', 'https:'].includes(url.protocol) && url.origin !== new URL(base).origin) external.push(request.url())
})
page.on('requestfailed', request => {
  if (request.url().startsWith('https://studio.invalid/')) blocked.push(request.failure()?.errorText)
})
// A safety net: if CSP regresses, abort rather than allow any synthetic request
// to escape the browser. Requests blocked by CSP never reach this route.
await context.route('https://studio.invalid/**', route => { escaped.push(route.request().url()); return route.abort() })
const nav = (p, name) => p.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name, exact: true })
const frame = () => page.frameLocator('iframe[title="پیش‌نمایش پروژهٔ وب"]')
const accept = p => p.once('dialog', dialog => dialog.accept())

try {
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByLabel('نام نمایشی').fill('مالک استودیو')
  await page.getByLabel(/نام کاربری/).fill('studio-test-owner')
  await page.getByLabel(/^گذرواژه/).fill('studio-test-password-12345')
  await page.getByLabel('تکرار گذرواژه').fill('studio-test-password-12345')
  await page.getByLabel('کلید راه‌اندازی').fill(setupToken)
  await page.getByRole('button', { name: 'ساخت فضای کاری' }).click()
  await page.getByRole('heading', { name: /سلام مالک استودیو/ }).waitFor()
  await nav(page, 'استودیوی وب').click()
  await page.getByRole('heading', { name: 'استودیوی ساخت وب' }).waitFor()
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
  await page.getByLabel('نام پروژهٔ تازه').fill('آزمایش وب')
  await page.getByRole('button', { name: 'ساخت پروژه' }).click()
  await page.getByLabel('ویرایش HTML').waitFor()

  // Also exercise the secure, non-embedded response headers in a browser.
  // The test server otherwise permits embedding for Arena's preview.
  const sameOriginShell = async route => {
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(),
      'content-security-policy': `${response.headers()['content-security-policy']}; frame-ancestors 'self'`,
      'x-frame-options': 'SAMEORIGIN' } })
  }
  await page.route('**/studio-preview/static', sameOriginShell)
  // Starter HTML and CSS work without granting the optional JavaScript run.
  await page.getByRole('button', { name: 'بدون JavaScript' }).click()
  await frame().getByRole('heading', { name: 'ایدهٔ بعدی من' }).waitFor()
  await frame().getByRole('button', { name: 'یک کلیک آزمایشی' }).click()
  assert.equal(await frame().locator('#message').textContent(), '')
  await page.unroute('**/studio-preview/static', sameOriginShell)
  page.once('dialog', dialog => dialog.dismiss())
  await page.getByRole('button', { name: 'اجرای تعاملی' }).click()
  assert.match(await page.locator('iframe.studio-frame').getAttribute('src'), /static$/)
  accept(page)
  await page.getByRole('button', { name: 'اجرای تعاملی' }).click()
  await frame().getByRole('button', { name: 'یک کلیک آزمایشی' }).click()
  assert.equal(await frame().locator('#message').textContent(), 'پیش‌نمایش شما آماده است!')

  const html = `<h1 id="test-title">صفحه آزمایشی</h1><button id="inline" onclick="document.querySelector('#event').textContent='ran'">تست رویداد</button><p id="event">idle</p><p id="report"></p><img src="https://studio.invalid/probe.png">`
  const js = `let parentResult='open', storageResult='open', cookieResult='open';
try { parent.document.body.innerText } catch (_) { parentResult='blocked' }
try { sessionStorage.getItem('sayvis_preview_session') } catch (_) { storageResult='blocked' }
try { cookieResult=document.cookie || 'empty' } catch (_) { cookieResult='blocked' }
document.querySelector('#report').textContent=parentResult+'|'+storageResult+'|'+cookieResult+'|'+self.origin+'|waiting';
fetch('/api/auth/status').then(()=>{document.querySelector('#report').textContent+='|BAD-fetch'})
.catch(()=>{document.querySelector('#report').textContent+='|fetch-blocked'});`
  await page.getByRole('tab', { name: 'HTML', exact: true }).click()
  await page.getByLabel('ویرایش HTML').fill(html)
  await page.getByRole('tab', { name: 'JavaScript', exact: true }).click()
  await page.getByLabel('ویرایش JavaScript').fill(js)
  await page.getByRole('button', { name: 'بدون JavaScript' }).click()
  await frame().getByRole('heading', { name: 'صفحه آزمایشی' }).waitFor()
  await frame().locator('#inline').click()
  assert.equal(await frame().locator('#event').textContent(), 'idle', 'static mode blocks inline event handlers')
  assert.equal(await frame().locator('#report').textContent(), '', 'static mode does not run the JS file')
  accept(page)
  await page.getByRole('button', { name: 'اجرای تعاملی' }).click()
  await frame().getByRole('heading', { name: 'صفحه آزمایشی' }).waitFor()
  await frame().locator('#inline').click()
  assert.equal(await frame().locator('#event').textContent(), 'ran', 'interactive mode executes approved event handlers')
  await frame().locator('#report').getByText('fetch-blocked', { exact: false }).waitFor()
  const report = await frame().locator('#report').textContent()
  assert.match(report, /^blocked\|blocked\|(blocked|empty)\|null\|waiting\|fetch-blocked$/)
  // A later message, even from the parent, cannot replace the reviewed snapshot.
  await page.locator('iframe.studio-frame').evaluate(el => el.contentWindow.postMessage({
    type: 'sayvis-web-preview-v1', html: '<h1>unexpected replacement</h1>', css: '', javascript: '' }, '*'))
  await frame().getByRole('heading', { name: 'صفحه آزمایشی' }).waitFor()
  assert.equal(await frame().getByText('unexpected replacement').count(), 0)
  // Navigation is possible despite sandboxing; the UI closes the frame on
  // the next load rather than ever sending the source to the new document.
  await page.getByLabel('ویرایش JavaScript').fill("location.href = '/api/health?studio_nav_probe=1'")
  accept(page)
  await page.getByRole('button', { name: 'اجرای تعاملی' }).click()
  await page.getByText(/قاب پیش‌نمایش تغییر مسیر داد و بسته شد/).waitFor()
  assert.equal(await page.locator('iframe.studio-frame').count(), 0)
  await page.getByLabel('ویرایش JavaScript').fill(js)

  // Test the full UI-to-API proposal flow. Delay the synthetic model so that
  // changing the file during inference proves stale suggestions cannot replace it.
  await page.getByRole('tab', { name: 'HTML', exact: true }).click()
  const editor = page.getByLabel('ویرایش HTML')
  const original = '<p>فایل ارسالی برای مدل</p>'
  const changed = '<p>ویرایش پس از درخواست</p>'
  await editor.fill(original)
  await page.getByLabel(/برای فایل HTML چه تغییری می‌خواهید/).fill('یک عنوان اضافه کن')
  let releaseModel
  const gate = new Promise(resolve => { releaseModel = resolve })
  let sent
  const delayModel = async route => { sent = route.request().postDataJSON(); await gate; await route.continue() }
  await page.route('**/api/studio/suggest', delayModel)
  const suggestResponse = page.waitForResponse(response => response.url().endsWith('/api/studio/suggest'))
  await page.getByRole('button', { name: 'ارسال همین فایل به مدل محلی' }).click()
  await page.getByRole('button', { name: 'در حال تولید محلی…' }).waitFor()
  await editor.fill(changed)
  releaseModel()
  assert.equal((await suggestResponse).status(), 200)
  await page.unroute('**/api/studio/suggest', delayModel)
  assert.deepEqual(sent, { file: 'html', source: original, instruction: 'یک عنوان اضافه کن', model_id: 'test-coder' })
  const proposal = page.locator('.studio-proposal')
  await proposal.getByLabel('پیشنهاد کد قابل ویرایش').waitFor()
  assert.equal(await proposal.getByLabel('پیشنهاد کد قابل ویرایش').inputValue(), '<main><h1>پیشنهاد ساختگی قابل بررسی</h1></main>')
  await proposal.getByText('قالب Markdown یک بلوک کامل برداشته شد؛ نمایش خروجی خام مدل').waitFor()
  assert.equal(await editor.inputValue(), changed, 'model output is never automatically applied')
  await proposal.getByRole('button', { name: 'جایگزینی فایل پس از بازبینی' }).click()
  await page.getByRole('alert').filter({ hasText: 'فایل از زمان درخواست تغییر کرده' }).waitFor()
  assert.equal(await editor.inputValue(), changed)
  await proposal.getByRole('button', { name: 'رد پیشنهاد' }).click()
  await page.getByRole('button', { name: 'ارسال همین فایل به مدل محلی' }).click()
  await proposal.getByLabel('پیشنهاد کد قابل ویرایش').waitFor()
  assert.equal(await proposal.getByLabel('فایل اصلی فرستاده‌شده').inputValue(), changed)
  accept(page)
  await proposal.getByRole('button', { name: 'جایگزینی فایل پس از بازبینی' }).click()
  assert.equal(await editor.inputValue(), '<main><h1>پیشنهاد ساختگی قابل بررسی</h1></main>')
  await editor.fill('x'.repeat(1801))
  assert.equal(await page.getByRole('button', { name: 'ارسال همین فایل به مدل محلی' }).isDisabled(), true)
  await editor.fill('<h1>ذخیرهٔ آزمایشی</h1>')
  await page.getByRole('button', { name: 'ذخیره', exact: true }).click()
  await page.getByText('تغییرات در پایگاه‌دادهٔ این نصب ذخیره شد.').waitFor()
  await page.reload({ waitUntil: 'networkidle' })
  await nav(page, 'استودیوی وب').click()
  assert.equal(await page.getByLabel('ویرایش HTML').inputValue(), '<h1>ذخیرهٔ آزمایشی</h1>')

  // Two tabs cannot silently overwrite one another's revisions.
  const second = await context.newPage()
  second.on('pageerror', error => errors.push(error.message))
  await second.goto(base, { waitUntil: 'networkidle' })
  await nav(second, 'استودیوی وب').click()
  await second.getByLabel('ویرایش HTML').waitFor()
  await page.getByLabel('ویرایش HTML').fill('<h1>نسخهٔ اول</h1>')
  await page.getByRole('button', { name: 'ذخیره', exact: true }).click()
  await page.getByText('تغییرات در پایگاه‌دادهٔ این نصب ذخیره شد.').waitFor()
  await second.getByLabel('ویرایش HTML').fill('<h1>نسخهٔ دوم نگه داشته شود</h1>')
  await second.getByRole('button', { name: 'ذخیره', exact: true }).click()
  await second.getByRole('alert').filter({ hasText: 'در جای دیگری تغییر کرده' }).waitFor()
  assert.equal(await second.getByLabel('ویرایش HTML').inputValue(), '<h1>نسخهٔ دوم نگه داشته شود</h1>')
  await second.close()

  // Browser-local import and standalone export; no server filesystem access.
  await page.locator('.studio-file-button input').setInputFiles({ name: 'test.html', mimeType: 'text/html',
    buffer: Buffer.from('<h1>فایل واردشده</h1>', 'utf8') })
  await page.getByText(/فایل HTML در ویرایشگر وارد شد/).waitFor()
  assert.equal(await page.getByLabel('ویرایش HTML').inputValue(), '<h1>فایل واردشده</h1>')
  await page.getByRole('button', { name: 'ذخیره', exact: true }).click()
  await page.getByText('تغییرات در پایگاه‌دادهٔ این نصب ذخیره شد.').waitFor()
  accept(page)
  const downloadEvent = page.waitForEvent('download')
  await page.getByRole('button', { name: 'دانلود HTML' }).click()
  const download = await downloadEvent
  assert.equal(download.suggestedFilename(), 'sayvis-web-project.html')
  const downloaded = await readFile(await download.path(), 'utf8')
  assert.ok(downloaded.includes('<h1>فایل واردشده</h1>') && downloaded.includes("fetch('/api/auth/status')"))

  if (screens) await page.screenshot({ path: `${screens}/studio-desktop.png`, fullPage: true })
  for (const width of [768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `horizontal overflow at ${width}px`)
    if (screens && width === 390) await page.screenshot({ path: `${screens}/studio-mobile.png`, fullPage: true })
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
  accept(page)
  await page.getByRole('button', { name: 'حذف پروژه' }).click()
  await page.getByText('پروژه حذف شد.').waitFor()
  await page.getByRole('button', { name: /آزمایش وب/ }).waitFor({ state: 'detached' })
  assert.ok(external.length >= 2 && external.every(url => url === 'https://studio.invalid/probe.png'), 'only synthetic CSP probes should be attempted')
  assert.equal(blocked.length, external.length)
  assert.ok(blocked.every(reason => reason === 'csp'), `CSP must block all subresource requests: ${blocked.join(', ')}`)
  assert.deepEqual(escaped, [], 'no external request may escape CSP')
  assert.deepEqual(errors, [], `Browser errors: ${errors.join('; ')}`)
  console.log('PASS: Studio CRUD, browser sandbox, static/interactive consent, local proposal review, stale/conflict protection, import/export and responsive layouts')
} finally { await browser.close() }
