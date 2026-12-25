// Failed chunks must not be silently treated as complete speech. Use a disposable demo DB.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
const { SAYVIS_TEST_BASE_URL: base, SAYVIS_TEST_USERNAME: user, SAYVIS_TEST_PASSWORD: password,
  SAYVIS_TEST_MIC_WAV: mic, PLAYWRIGHT_CHROMIUM_PATH: executablePath } = process.env
if (!base || !user || !password || !mic) throw new Error('Provide disposable URL, credentials and fake microphone WAV')
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${mic}%noloop`] })
const context = await browser.newContext({ permissions: ['microphone'] })
const page = await context.newPage()
let chunks = 0
let replies = 0
await page.addInitScript(() => {
  const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  navigator.mediaDevices.getUserMedia = async (...args) => { const stream = await original(...args); window.__tracks = stream.getTracks(); return stream }
})
await page.route('**/api/voice/transcribe', route => {
  chunks++
  return chunks === 1 ? route.fulfill({ status: 200, json: { text: 'بخش اول ثبت شد' } })
    : route.fulfill({ status: 503, json: { detail: 'خطای آزمایشی تشخیص' } })
})
await page.route('**/api/voice/respond', route => { replies++; return route.fulfill({ status: 200, json: { text: 'نباید نمایش داده شود' } }) })
try {
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByLabel(/نام کاربری/).fill(user); await page.getByLabel(/^گذرواژه/).fill(password)
  await page.getByRole('button', { name: 'ورود به فضای کاری' }).click()
  await page.getByRole('heading', { name: /سلام/ }).waitFor()
  await page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name: 'آواتار صوتی' }).click()
  await page.getByRole('button', { name: 'شروع گفت‌وگو' }).click()
  await page.getByRole('alert').getByText(/بخشی از گفتار پردازش نشد/).waitFor({ timeout: 25000 })
  assert.equal(replies, 0, 'never respond as if incomplete audio were complete')
  assert.equal(await page.locator('#voice-transcript').inputValue(), 'بخش اول ثبت شد')
  assert.equal(await page.evaluate(() => window.__tracks.every(track => track.readyState === 'ended')), true)
  await page.locator('#voice-transcript').fill('متن بازیابی شده')
  console.log('PASS: failed chunk stops microphone, preserves partial transcript, does not call language model')
} finally { await browser.close() }
