// UI integration with a caller-supplied fake microphone WAV and mocked model
// outputs. Run only on a disposable demo DB. Separate API tests use real models.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { chromium } from 'playwright-core'

const base = process.env.SAYVIS_TEST_BASE_URL
const user = process.env.SAYVIS_TEST_USERNAME
const password = process.env.SAYVIS_TEST_PASSWORD
const micFile = process.env.SAYVIS_TEST_MIC_WAV
const replyFile = process.env.SAYVIS_TEST_REPLY_WAV
const realModels = process.env.SAYVIS_TEST_REAL_MODELS === '1'
if (!base || !user || !password || !micFile || (!realModels && !replyFile)) throw new Error('Provide disposable test URL, credentials, fake microphone WAV and (for mocks) reply WAV')
const args = ['--no-sandbox', '--disable-dev-shm-usage', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${micFile}%noloop`, '--autoplay-policy=no-user-gesture-required']
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined, headless: true, args })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['microphone'] })
const page = await context.newPage()
const errors = []
let transcriptions = 0
let replies = 0
let syntheses = 0
page.on('pageerror', err => errors.push(err.message))
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
// Exercise the memory-only fallback when third-party tab storage is unavailable.
await page.addInitScript(() => {
  try { Object.defineProperty(window, 'sessionStorage', { get() { throw new Error('blocked') } }) } catch { /* browser may make it non-configurable */ }
  const original = navigator.mediaDevices?.getUserMedia.bind(navigator.mediaDevices)
  if (original) navigator.mediaDevices.getUserMedia = async (...values) => {
    const stream = await original(...values)
    window.__sayvisTracks = stream.getTracks()
    return stream
  }
})
if (realModels) page.on('response', response => {
  if (response.url().endsWith('/api/voice/transcribe') && response.ok()) transcriptions++
  if (response.url().endsWith('/api/voice/respond') && response.ok()) replies++
  if (response.url().endsWith('/api/voice/synthesize') && response.ok()) syntheses++
})
if (!realModels) await page.route('**/api/voice/transcribe', async route => {
  const headers = route.request().headers()
  assert.ok(headers['x-sayvis-preview-session'], 'demo session header required')
  assert.ok(headers['x-csrf-token'], 'CSRF header required')
  const data = route.request().postDataJSON()
  assert.ok(data.audio_base64.length > 8000)
  transcriptions++
  await route.fulfill({ status: 200, json: { text: transcriptions === 1 ? 'سلام، این یک آزمایش است' : 'آزمایش است و ادامه دارد' } })
})
if (!realModels) await page.route('**/api/voice/respond', async route => {
  replies++
  const data = route.request().postDataJSON()
  assert.ok(data.text.includes('سلام'))
  await route.fulfill({ status: 200, json: { text: 'سلام، پاسخ آزمایشی آماده است.' } })
})
if (!realModels) await page.route('**/api/voice/synthesize', async route => {
  syntheses++
  await route.fulfill({ status: 200, json: { audio_base64: fs.readFileSync(replyFile).toString('base64'), format: 'wav' } })
})
try {
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByLabel(/نام کاربری/).fill(user)
  await page.getByLabel(/^گذرواژه/).fill(password)
  await page.getByRole('button', { name: 'ورود به فضای کاری' }).click()
  await page.getByRole('heading', { name: /سلام/ }).waitFor()
  assert.equal((await context.cookies()).length, 0, 'demo session should work without cookies')
  await page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name: 'آواتار صوتی' }).click()
  await page.getByRole('heading', { name: 'با سایویس صحبت کنید' }).waitFor()
  await page.getByRole('button', { name: 'شروع گفت‌وگو' }).waitFor({ state: 'visible' })
  if (process.env.SAYVIS_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.SAYVIS_SCREENSHOT_DIR}/voice-desktop.png`, fullPage: true })
  await page.getByRole('button', { name: 'شروع گفت‌وگو' }).click()
  await page.getByText('میکروفون روشن', { exact: true }).waitFor({ timeout: 10000 })
  await page.waitForFunction(() => document.querySelector('#voice-transcript')?.value.trim().length > 0, null, { timeout: 25000 })
  if (!realModels) assert.equal(await page.locator('.phase-listening').count(), 1, 'mocked partial transcript should arrive while still listening')
  else console.log('Partial text arrived during listening:', Boolean(await page.locator('.phase-listening').count()))
  await page.locator('.has-answer').waitFor({ timeout: 90000 })
  await page.locator('.phase-speaking').waitFor({ timeout: 15000 })
  assert.ok(transcriptions >= 2, 'long speech should be sent in chunks')
  assert.equal(replies, 1)
  assert.equal(syntheses, 1)
  if (realModels) console.log('Real transcript:', await page.locator('#voice-transcript').inputValue(), '| Real reply:', await page.locator('.has-answer').innerText())
  else assert.equal(await page.locator('#voice-transcript').inputValue(), 'سلام، این یک آزمایش است و ادامه دارد')
  await page.getByRole('button', { name: 'توقف میکروفون' }).click()
  assert.equal(await page.evaluate(() => window.__sayvisTracks.every(track => track.readyState === 'ended')), true)
  await page.getByText('میکروفون خاموش', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'پاک کردن گفت‌وگو' }).click()
  assert.equal(await page.locator('#voice-transcript').inputValue(), '')
  await page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name: 'میز کار ایجنت‌ها' }).click()
  await page.getByRole('button', { name: 'شروع با نمونهٔ سه‌بعدی' }).click()
  const modal = page.getByRole('dialog')
  await modal.getByRole('button', { name: 'ساخت ایجنت' }).click()
  await page.getByText('متخصص طراحی وب سه‌بعدی', { exact: true }).first().waitFor()
  await page.getByRole('tab', { name: /اتاق گفتگو/ }).click()
  await page.getByRole('button', { name: 'اتاق جدید' }).click()
  const room = page.getByRole('dialog')
  await room.getByLabel('نام پروژه').fill('پروژهٔ آزمایشی')
  await room.getByLabel('شرح پروژه').fill('بررسی طراحی سایت')
  await room.getByRole('button', { name: 'ساخت اتاق' }).click()
  await page.getByRole('heading', { name: 'پروژهٔ آزمایشی' }).waitFor()
  assert.deepEqual(errors, [], `Browser errors: ${errors.join('; ')}`)
  console.log(`PASS: demo without cookie/tab storage; live chunks ${transcriptions}, reply and playback; stopped tracks; agent and room UI`)
} finally { await browser.close() }
