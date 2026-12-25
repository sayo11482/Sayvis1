// Layout and theme smoke checks against a disposable account with sample team data.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
const { SAYVIS_TEST_BASE_URL: base, SAYVIS_TEST_USERNAME: user, SAYVIS_TEST_PASSWORD: password,
  PLAYWRIGHT_CHROMIUM_PATH: executablePath, SAYVIS_SCREENSHOT_DIR: shots } = process.env
if (!base || !user || !password) throw new Error('Provide a disposable test URL and account')
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
const errors = []
page.on('pageerror', error => errors.push(error.message))
const noOverflow = async label => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${label} overflows viewport`)
try {
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByLabel(/نام کاربری/).fill(user)
  await page.getByLabel(/^گذرواژه/).fill(password)
  await page.getByRole('button', { name: 'ورود به فضای کاری' }).click()
  await page.getByRole('heading', { name: /سلام/ }).waitFor()
  await page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name: 'میز کار ایجنت‌ها' }).click()
  await page.getByRole('tab', { name: /تیم ایجنت‌ها/ }).waitFor()
  if (shots) await page.screenshot({ path: `${shots}/team-desktop.png`, fullPage: true })
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    for (const label of [/تیم ایجنت‌ها/, /اتاق گفتگو/, /صف اجرا/]) {
      await page.getByRole('tab', { name: label }).click()
      await noOverflow(`team ${label} ${width}px`)
      if (label.source.includes('اتاق') && width <= 390) {
        const firstRoom = page.locator('.room-list-main').first()
        if (await firstRoom.count()) {
          await firstRoom.click()
          await page.locator('.team-room-detail').waitFor()
          await noOverflow(`room detail ${width}px`)
          if (shots && width === 390) await page.screenshot({ path: `${shots}/team-room-mobile.png`, fullPage: true })
        }
      }
    }
    await page.getByRole('tab', { name: /تیم ایجنت‌ها/ }).click()
    await page.getByRole('button', { name: 'ساخت ایجنت', exact: true }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    await noOverflow(`team modal ${width}px`)
    await dialog.getByRole('button', { name: 'بستن', exact: true }).click()
  }
  assert.deepEqual(errors, [], `Browser errors: ${errors.join('; ')}`)
  console.log('PASS: team agents, room detail, queue and modal layouts at 1440/768/390/320px with reduced motion')
} finally { await browser.close() }
