// Control/history/fallback integration. Use only a disposable demo database.
// Model responses are mocked; this does not measure Persian speech quality.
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
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['microphone'] })
const page = await context.newPage()
const errors = []
const requests = []
let failSynthesis = false
page.on('pageerror', error => errors.push(error.message))
await page.addInitScript(() => {
  const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  navigator.mediaDevices.getUserMedia = async (...args) => {
    const stream = await getUserMedia(...args)
    window.__tracks = stream.getTracks()
    return stream
  }
  const play = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function (...args) {
    window.__lastPlayedAudio = this
    return play.apply(this, args)
  }
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: async text => { window.__copiedText = text },
  } })
})
await page.route('**/api/voice/status', async route => {
  const response = await route.fetch()
  const status = await response.json()
  status.tts = { available: true, engine: 'espeak', preferred_engine: 'piper', fallback: true,
    loaded: false, voice: 'eSpeak NG فارسی · جایگزین', reason: 'model_missing' }
  await route.fulfill({ response, json: status })
})
await page.route('**/api/voice/transcribe', route => route.fulfill({ status: 200, json: { text: 'گفتار آزمایشی' } }))
await page.route('**/api/voice/respond', route => {
  const data = route.request().postDataJSON()
  requests.push(data)
  return route.fulfill({ status: 200, json: { text: `پاسخ آزمایشی ${requests.length}` } })
})
await page.route('**/api/voice/synthesize', route => failSynthesis
  ? route.fulfill({ status: 503, json: { detail: 'صدای آزمایشی ناموفق بود' } })
  : route.fulfill({ status: 200, json: { audio_base64: fs.readFileSync(wav).toString('base64'),
    format: 'wav', engine: 'espeak', fallback: true, reason: 'synthesis_failed' } }))

async function stopPlayback() {
  await page.getByRole('button', { name: 'توقف پخش پاسخ' }).click()
  assert.equal(await page.evaluate(() => window.__lastPlayedAudio.paused), true)
}
async function sendTyped(text) {
  await page.getByLabel('متن گفتار شما').fill(text)
  await page.getByRole('button', { name: 'ارسال متن برای پاسخ' }).click()
  await page.locator('.phase-speaking').waitFor({ timeout: 10000 })
}
async function captureAndFinish() {
  await page.getByRole('button', { name: 'شروع گفت‌وگو' }).click()
  await page.getByText('میکروفون روشن', { exact: true }).waitFor({ timeout: 10000 })
  const finish = page.getByRole('button', { name: 'پایان گفتار' })
  await page.waitForFunction(() => {
    const button = [...document.querySelectorAll('button')].find(item => item.textContent.includes('پایان گفتار'))
    return button && !button.disabled
  }, null, { timeout: 15000 })
  await finish.click()
}

try {
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByLabel(/نام کاربری/).fill(user)
  await page.getByLabel(/^گذرواژه/).fill(password)
  await page.getByRole('button', { name: 'ورود به فضای کاری' }).click()
  await page.getByRole('heading', { name: /سلام/ }).waitFor()
  await page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name: 'آواتار صوتی' }).click()
  await page.getByText(/eSpeak به‌عنوان جایگزین فعال است/).waitFor()
  await page.getByLabel('پایان گفتار پس از مکث').selectOption('3')
  await page.getByLabel('سرعت پخش پاسخ').selectOption('1.2')
  assert.equal(await page.getByLabel('پایان گفتار پس از مکث').inputValue(), '3')

  await sendTyped('پیام اول')
  assert.deepEqual(requests[0].history, [])
  await page.getByText(/این پاسخ با صدای جایگزین eSpeak خوانده شد/).waitFor()
  assert.equal(await page.evaluate(() => window.__lastPlayedAudio.playbackRate), 1.2)
  await page.getByRole('button', { name: 'کپی پاسخ' }).click()
  await page.getByText('پاسخ کپی شد.').waitFor()
  assert.equal(await page.evaluate(() => window.__copiedText), 'پاسخ آزمایشی 1')
  await stopPlayback()
  await page.getByRole('button', { name: 'پخش پاسخ' }).click()
  await page.locator('.phase-speaking').waitFor()
  await stopPlayback()

  await sendTyped('پیام دوم')
  assert.deepEqual(requests[1].history, [
    { role: 'user', text: 'پیام اول' }, { role: 'assistant', text: 'پاسخ آزمایشی 1' },
  ])
  await stopPlayback()
  await sendTyped('پیام سوم')
  assert.equal(requests[2].history.length, 4)
  assert.equal(requests[2].history[2].text, 'پیام دوم')
  await stopPlayback()
  await page.locator('.voice-history summary').click()
  assert.equal(await page.locator('.voice-history-item').count(), 4, 'only two recent turns remain')
  await page.getByRole('button', { name: 'پاک کردن گفت‌وگو' }).click()
  assert.equal(await page.locator('.voice-history').count(), 0)
  await sendTyped('پیام پس از پاک کردن')
  assert.deepEqual(requests[3].history, [])
  await stopPlayback()

  // Disabling auto-resume must release the microphone when playback completes.
  await page.getByLabel(/ادامهٔ شنیدن پس از پاسخ/).uncheck()
  await captureAndFinish()
  await page.locator('.phase-speaking').waitFor({ timeout: 10000 })
  await page.getByText('میکروفون خاموش', { exact: true }).waitFor({ timeout: 15000 })
  assert.equal(await page.evaluate(() => window.__tracks.every(track => track.readyState === 'ended')), true)

  // The same privacy policy applies when synthesis itself fails.
  failSynthesis = true
  await captureAndFinish()
  await page.getByRole('alert').getByText('صدای آزمایشی ناموفق بود').waitFor({ timeout: 10000 })
  assert.equal(await page.evaluate(() => window.__tracks.every(track => track.readyState === 'ended')), true)
  assert.equal(await page.getByRole('button', { name: 'پخش پاسخ' }).isDisabled(), true, 'old audio cannot be replayed for a new answer')
  assert.deepEqual(errors, [], `Browser errors: ${errors.join('; ')}`)
  console.log('PASS: pause/rate, explicit fallback, copy/replay, two-turn context/clear, microphone release after playback and error')
} finally { await browser.close() }
