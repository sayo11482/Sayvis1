// Run only against tests/team_ui_test_server.py and an empty disposable DB.
// The model, its replies and the context marker are synthetic, not inference.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const { SAYVIS_TEST_BASE_URL: base, SAYVIS_TEAM_UI_TEST_TOKEN: token,
  PLAYWRIGHT_CHROMIUM_PATH: executablePath, SAYVIS_SCREENSHOT_DIR: screens } = process.env
if (!base || !token) throw new Error('Provide the disposable team test URL and synthetic setup token')
const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
const errors = [], external = []
let runPosts = 0
page.on('pageerror', error => errors.push(error.message))
page.on('request', request => {
  if (new URL(request.url()).origin !== new URL(base).origin) external.push(request.url())
  if (/\/api\/team\/rooms\/[^/]+\/runs$/.test(new URL(request.url()).pathname) && request.method() === 'POST') runPosts++
})
const nav = name => page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name, exact: true })
try {
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByLabel('نام نمایشی').fill('مالک آزمایشی')
  await page.getByLabel(/نام کاربری/).fill('team-ui-owner')
  await page.getByLabel(/^گذرواژه/).fill('team-ui-password-12345')
  await page.getByLabel('تکرار گذرواژه').fill('team-ui-password-12345')
  await page.getByLabel('کلید راه‌اندازی').fill(token)
  await page.getByRole('button', { name: 'ساخت فضای کاری' }).click()
  await page.getByRole('heading', { name: /سلام مالک آزمایشی/ }).waitFor()
  await nav('میز کار ایجنت‌ها').click()
  await page.getByRole('button', { name: 'ساخت ایجنت', exact: true }).first().click()
  let modal = page.getByRole('dialog')
  await modal.getByLabel('نام ایجنت').fill('همکار ساختگی')
  await modal.getByLabel('مأموریت یادگیری اولیه').fill('بررسی مکالمه آزمایشی')
  await modal.getByLabel('عنوان تخصص هدف').fill('بررسی گفتگو')
  await modal.getByRole('button', { name: 'ساخت ایجنت' }).click()
  await page.getByRole('heading', { name: 'همکار ساختگی' }).waitFor()
  await page.getByRole('tab', { name: /اتاق گفتگو/ }).click()
  await page.getByRole('button', { name: 'اتاق جدید' }).click()
  modal = page.getByRole('dialog')
  await modal.getByLabel('نام پروژه').fill('اتاق آزمایشی گفتگو')
  await modal.getByLabel('شرح پروژه').fill('بررسی نحوهٔ ثبت پیام و پیگیری')
  await modal.getByRole('button', { name: 'ساخت اتاق' }).click()
  await page.getByRole('heading', { name: 'اتاق آزمایشی گفتگو' }).waitFor()
  const input = page.getByLabel('پیام یا دستور به تیم')
  assert.equal(await input.getAttribute('aria-describedby'), 'team-message-help')
  await page.getByText('ارسال، پیام را ثبت می‌کند؛ برای دریافت پاسخ، «شروع گفت‌وگو» را بزنید.').waitFor()
  assert.ok(parseFloat(await input.evaluate(element => getComputedStyle(element).fontSize)) >= 14)
  const first = 'رنگ پروژه آبی است'
  await input.fill(first)
  await input.press('Enter')
  assert.equal(await input.inputValue(), `${first}\n`)
  await input.fill(first)
  await page.getByRole('button', { name: 'ارسال پیام' }).click()
  await page.getByText(first, { exact: true }).waitFor()
  assert.equal(runPosts, 0, 'saving a message must not silently start a model run')
  await page.getByRole('button', { name: 'شروع گفت‌وگو', exact: true }).click()
  await page.getByText('پاسخ ساختگی دور نخست: پیام مالک دریافت شد.').waitFor({ timeout: 15000 })
  await page.getByText('دور گفت‌وگو پایان یافت.').waitFor({ timeout: 15000 })
  assert.equal(runPosts, 1)
  assert.match(await page.getByLabel('نتیجهٔ بررسی‌شده').inputValue(), /جمع‌بندی ساختگی/)
  const followup = 'رنگ پروژه چه بود'
  await input.fill(followup)
  await page.getByRole('button', { name: 'ارسال پیام' }).click()
  await page.getByText(followup, { exact: true }).waitFor()
  assert.equal(runPosts, 1, 'saving the follow-up must not start inference by itself')
  await page.getByRole('button', { name: 'شروع گفت‌وگو', exact: true }).click()
  await page.getByText('پاسخ ساختگی: پیام نخست و سؤال پیگیری هر دو به زمینه رسیدند.').waitFor({ timeout: 15000 })
  assert.equal(runPosts, 2)
  // Grow the feed beyond its scroll container. Sending should reveal the new
  // message, but polling must not yank someone who is reading older messages.
  const feed = page.getByRole('region', { name: 'پیام‌های اتاق' })
  assert.equal(await feed.getAttribute('tabindex'), '0', 'message history must be keyboard-focusable')
  for (let index = 1; index <= 5; index++) {
    const longMessage = `پیام آزمایشی ${index}: ${'متن آزمایشی برای بررسی پیمایش گفتگو. '.repeat(14)}`
    await input.fill(longMessage)
    await page.getByRole('button', { name: 'ارسال پیام' }).click()
    await page.getByText(longMessage, { exact: true }).waitFor()
  }
  await page.waitForFunction(() => {
    const feed = document.querySelector('.conversation-feed')
    return feed && feed.scrollHeight > feed.clientHeight && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 3
  }, null, { timeout: 5000 })
  const agentMessages = await page.locator('.conversation-message.agent').count()
  await feed.evaluate(element => { element.scrollTop = 0; element.dispatchEvent(new Event('scroll')) })
  await page.getByRole('button', { name: 'شروع گفت‌وگو', exact: true }).click()
  await page.waitForFunction(count => document.querySelectorAll('.conversation-message.agent').length > count, agentMessages, { timeout: 15000 })
  assert.equal(await feed.evaluate(element => element.scrollTop), 0, 'a new reply must not move a reader of older messages')
  await input.fill('پیام پس از مرور تاریخچه')
  await page.getByRole('button', { name: 'ارسال پیام' }).click()
  await page.getByText('پیام پس از مرور تاریخچه', { exact: true }).waitFor()
  await page.waitForFunction(() => {
    const feed = document.querySelector('.conversation-feed')
    return feed && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 3
  }, null, { timeout: 5000 })
  await page.reload({ waitUntil: 'networkidle' })
  await nav('میز کار ایجنت‌ها').click()
  await page.getByRole('tab', { name: /اتاق گفتگو/ }).click()
  await page.locator('.room-list-main').filter({ hasText: 'اتاق آزمایشی گفتگو' }).click()
  await page.getByText('پاسخ ساختگی: پیام نخست و سؤال پیگیری هر دو به زمینه رسیدند.').first().waitFor()
  assert.equal(await page.getByText(first, { exact: true }).count(), 1)
  assert.equal(await page.getByText(followup, { exact: true }).count(), 1)
  await page.waitForFunction(() => {
    const feed = document.querySelector('.conversation-feed')
    return feed && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 3
  }, null, { timeout: 5000 })
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'دریافت متن اتاق' }).click()])
  assert.equal(download.suggestedFilename(), 'sayvis-team-room.txt')
  const exported = await readFile(await download.path(), 'utf8')
  assert.ok(exported.includes(first) && exported.includes(followup) && exported.includes('پاسخ ساختگی'))
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    // The stylesheet transitions controls; wait for the responsive font after
    // the viewport change before measuring the final layout.
    await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector('#team-message')).fontSize) >= 16)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `team room overflows at ${width}px`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('tab', { name: /تیم ایجنت‌ها/ }).click()
  await page.getByRole('tab', { name: /اتاق گفتگو/ }).click()
  await page.locator('.room-list-main').filter({ hasText: 'اتاق آزمایشی گفتگو' }).click()
  await page.waitForFunction(() => {
    const top = document.querySelector('.room-main')?.getBoundingClientRect().top
    return top !== undefined && top >= 55 && top < 150
  }, null, { timeout: 5000 })
  if (screens) await page.screenshot({ path: `${screens}/team-room-followup-mobile.png`, fullPage: true })
  await page.getByRole('button', { name: 'اتاق جدید' }).click()
  modal = page.getByRole('dialog')
  await modal.getByLabel('نام پروژه').fill('اتاق موبایل آزمایشی')
  await modal.getByLabel('شرح پروژه').fill('بررسی دسترسی به اتاق تازه')
  await modal.getByRole('button', { name: 'ساخت اتاق' }).click()
  await page.getByRole('heading', { name: 'اتاق موبایل آزمایشی' }).waitFor()
  await page.waitForFunction(() => {
    const top = document.querySelector('.room-main')?.getBoundingClientRect().top
    return top !== undefined && top >= 55 && top < 150
  }, null, { timeout: 5000 })
  assert.deepEqual(external, [], 'the browser test must not contact third-party hosts')
  assert.deepEqual(errors, [], `browser errors: ${errors.join('; ')}`)
  console.log('PASS: synthetic team model, explicit send then run, follow-up context, message scrolling, SQLite reload, text export and mobile layouts; no real inference')
} finally { await browser.close() }
