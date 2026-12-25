// Review-before-response and microphone cleanup in a disposable demo.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { chromium } from 'playwright-core'

const { SAYVIS_TEST_BASE_URL: base, SAYVIS_TEST_USERNAME: user, SAYVIS_TEST_PASSWORD: password,
  SAYVIS_TEST_MIC_WAV: mic, SAYVIS_TEST_REPLY_WAV: wav, PLAYWRIGHT_CHROMIUM_PATH: executablePath } = process.env
if (!base || !user || !password || !mic || !wav) throw new Error('Provide disposable demo URL, credentials and WAV files')
const browser = await chromium.launch({ executablePath, headless: true, args: [
  '--no-sandbox', '--disable-dev-shm-usage', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  `--use-file-for-fake-audio-capture=${mic}%noloop`, '--autoplay-policy=no-user-gesture-required',
] })
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['microphone'] })
const page = await context.newPage()
let replies = 0
let input = ''
await page.addInitScript(() => {
  const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  window.__originalMedia = original
  navigator.mediaDevices.getUserMedia = async (...args) => {
    const stream = await original(...args); window.__tracks = stream.getTracks(); return stream
  }
})
await page.route('**/api/voice/transcribe', route => route.fulfill({ status: 200, json: { text: 'سلام آزمایشی' } }))
await page.route('**/api/voice/respond', route => {
  replies++; input = route.request().postDataJSON().text
  return route.fulfill({ status: 200, json: { text: 'پیام اصلاح‌شده دریافت شد.' } })
})
await page.route('**/api/voice/synthesize', route => route.fulfill({ status: 200, json: { audio_base64: fs.readFileSync(wav).toString('base64'), format: 'wav' } }))
try {
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByLabel(/نام کاربری/).fill(user); await page.getByLabel(/^گذرواژه/).fill(password)
  await page.getByRole('button', { name: 'ورود به فضای کاری' }).click()
  await page.getByRole('heading', { name: /سلام/ }).waitFor()
  await page.getByRole('navigation', { name: 'دسترسی سریع' }).getByRole('button', { name: 'آواتار صوتی' }).click()
  await page.getByRole('heading', { name: 'با سایویس صحبت کنید' }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'mobile must not overflow horizontally')
  if (process.env.SAYVIS_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.SAYVIS_SCREENSHOT_DIR}/voice-mobile.png`, fullPage: true })
  await page.getByLabel(/بازبینی متن پیش از پاسخ/).check()
  await page.getByRole('button', { name: 'شروع گفت‌وگو' }).click()
  await page.waitForFunction(() => {
    const area = document.querySelector('#voice-transcript')
    return area && !area.readOnly && area.value.trim().length > 0
  }, null, { timeout: 30000 })
  assert.equal(replies, 0, 'review mode must not send the transcript automatically')
  assert.equal(await page.evaluate(() => window.__tracks.every(track => track.readyState === 'ended')), true)
  await page.locator('#voice-transcript').fill('متن اصلاح شده')
  await page.getByRole('button', { name: 'ارسال متن برای پاسخ' }).click()
  await page.locator('.has-answer').filter({ hasText: 'پیام اصلاح‌شده دریافت شد.' }).waitFor({ timeout: 10000 })
  assert.equal(input, 'متن اصلاح شده')
  await page.locator('.phase-speaking').waitFor({ timeout: 10000 })
  await page.getByRole('button', { name: 'توقف پاسخ' }).click()
  // A failed synthesis of a new answer must never replay the previous WAV.
  await page.unroute('**/api/voice/synthesize')
  await page.route('**/api/voice/synthesize', route => route.fulfill({ status: 503, json: { detail: 'صدای آزمایشی ناموفق بود' } }))
  await page.locator('#voice-transcript').fill('پیام دوم')
  await page.getByRole('button', { name: 'ارسال متن برای پاسخ' }).click()
  await page.getByRole('alert').getByText('صدای آزمایشی ناموفق بود').waitFor()
  assert.equal(await page.getByRole('button', { name: 'پخش پاسخ' }).isDisabled(), true)
  // Header-mode session survives reload when sessionStorage is permitted.
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('heading', { name: /سلام/ }).waitFor()
  await page.getByRole('navigation', { name: 'دسترسی سریع' }).getByRole('button', { name: 'آواتار صوتی' }).click()
  await page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('denied', 'NotAllowedError') } })
  await page.getByRole('button', { name: 'شروع گفت‌وگو' }).click()
  await page.getByRole('alert').getByText(/اجازهٔ میکروفون داده نشد/).waitFor()
  await page.getByText('میکروفون خاموش', { exact: true }).waitFor()
  // If an earlier permission request resolves after stop/restart, its stream
  // must be stopped without closing the newer session's stream.
  await page.evaluate(() => {
    let calls = 0
    navigator.mediaDevices.getUserMedia = async (...args) => {
      const number = ++calls
      if (number === 1) await new Promise(resolve => setTimeout(resolve, 1400))
      const stream = await window.__originalMedia(...args)
      if (number === 1) window.__lateTracks = stream.getTracks()
      else window.__newTracks = stream.getTracks()
      return stream
    }
  })
  await page.getByRole('button', { name: 'شروع گفت‌وگو' }).click()
  await page.getByRole('button', { name: 'توقف میکروفون' }).click()
  await page.getByRole('button', { name: 'شروع گفت‌وگو' }).click()
  await page.waitForFunction(() => window.__lateTracks?.every(track => track.readyState === 'ended') && window.__newTracks?.every(track => track.readyState === 'live'), null, { timeout: 10000 })
  await page.getByRole('navigation', { name: 'دسترسی سریع' }).getByRole('button', { name: 'نمای کلی' }).click()
  await page.waitForFunction(() => window.__newTracks?.every(track => track.readyState === 'ended'))
  console.log('PASS: mobile layout, review/edit, permission denial, stale request, navigation cleanup, session reload')
} finally { await browser.close() }
