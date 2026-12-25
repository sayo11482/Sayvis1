// Real optional Vosk and tiny-ava on a disposable server/database; this tests
// function, not general ASR accuracy, voice quality or a user's microphone.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const { SAYVIS_TEST_BASE_URL: base, SAYVIS_TEST_USERNAME: user, SAYVIS_TEST_PASSWORD: password,
  SAYVIS_TEST_MIC_WAV: mic, PLAYWRIGHT_CHROMIUM_PATH: executablePath, SAYVIS_SCREENSHOT_DIR: shots } = process.env
if (!base || !user || !password || !mic) throw new Error('Use disposable test URL, credentials and fake microphone WAV')
const browser = await chromium.launch({ executablePath, headless: true, args: [
  '--no-sandbox', '--disable-dev-shm-usage', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  `--use-file-for-fake-audio-capture=${mic}%noloop`, '--autoplay-policy=no-user-gesture-required',
] })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['microphone'] })
const page = await context.newPage()
const errors = []
const engineRequests = []
let llmRequests = 0
page.on('pageerror', error => errors.push(error.message))
page.on('request', request => {
  if (request.url().endsWith('/api/voice/transcribe')) engineRequests.push(request.postDataJSON()?.engine)
  if (request.url().endsWith('/api/voice/respond')) llmRequests++
})
await page.addInitScript(() => {
  const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  navigator.mediaDevices.getUserMedia = async (...args) => {
    const stream = await original(...args)
    window.__testTracks = stream.getTracks()
    return stream
  }
})
try {
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByLabel(/نام کاربری/).fill(user)
  await page.getByLabel(/^گذرواژه/).fill(password)
  await page.getByRole('button', { name: 'ورود به فضای کاری' }).click()
  await page.getByRole('heading', { name: /سلام/ }).waitFor()
  await page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name: 'آواتار صوتی' }).click()
  await page.getByLabel('صدای فارسی').waitFor()
  await page.getByLabel('موتور تشخیص گفتار').waitFor()
  await page.getByText('Powered by', { exact: false }).waitFor()
  assert.equal(await page.getByLabel('صدای فارسی').inputValue(), 'parisa')
  assert.equal(await page.getByLabel('موتور تشخیص گفتار').inputValue(), 'whisper')
  if (shots) await page.screenshot({ path: `${shots}/voice-neural-desktop.png`, fullPage: true })

  for (const voice of ['parisa', 'mana']) {
    await page.getByLabel('صدای فارسی').selectOption(voice)
    const responsePromise = page.waitForResponse(response => response.url().endsWith('/api/voice/synthesize') && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'شنیدن نمونه صدا' }).click()
    const response = await responsePromise
    assert.equal(response.status(), 200)
    const result = await response.json()
    assert.equal(result.engine, 'tinyava')
    assert.equal(result.voice, voice)
    assert.equal(result.fallback, false)
    const stage = page.locator('.avatar-stage')
    await stage.waitFor({ state: 'visible' })
    await page.locator('.phase-speaking[data-playback-meter="available"]').waitFor({ timeout: 10000 })
    await page.waitForFunction(() => Number(document.querySelector('.avatar-stage')?.getAttribute('data-voice-level') || 0) > 0, null, { timeout: 10000 })
    await page.getByRole('button', { name: 'توقف پاسخ' }).click()
    assert.equal(await stage.getAttribute('data-voice-level'), '0', 'meter must stop when playback is stopped')
  }
  assert.equal(llmRequests, 0, 'voice samples must not query the language model')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('button', { name: 'شنیدن نمونه صدا' }).click()
  await page.locator('.phase-speaking[data-playback-meter="available"]').waitFor({ timeout: 10000 })
  await page.waitForFunction(() => Number(document.querySelector('.avatar-stage')?.getAttribute('data-voice-level') || 0) > 0, null, { timeout: 10000 })
  const reduced = await page.evaluate(() => ({
    heights: [...document.querySelectorAll('.voice-wave i')].map(item => getComputedStyle(item).height),
    halo: getComputedStyle(document.querySelector('.avatar-halo')).transform,
  }))
  assert.ok(reduced.heights.every(height => height === '6px'), 'wave stays still with reduced motion')
  assert.equal(reduced.halo, 'none', 'halo stays still with reduced motion')
  await page.getByRole('button', { name: 'توقف پاسخ' }).click()
  // Regression: the tiny Persian G2P sometimes loops on repeated words. The
  // server must retry smaller spans without silently switching the voice.
  const repeated = await page.evaluate(async () => {
    const token = sessionStorage.getItem('sayvis_preview_session')
    const headers = token ? { 'X-Sayvis-Preview-Session': token } : {}
    const status = await (await fetch('/api/auth/status', { headers })).json()
    const response = await fetch('/api/voice/synthesize', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', 'X-CSRF-Token': status.csrf }, body: JSON.stringify({ text: 'روشن روشن روشن روشن.', voice: 'parisa' }) })
    const body = await response.json()
    return { status: response.status, engine: body.engine, fallback: body.fallback }
  })
  assert.deepEqual(repeated, { status: 200, engine: 'tinyava', fallback: false })

  await page.getByLabel('موتور تشخیص گفتار').selectOption('vosk')
  await page.getByLabel(/بازبینی متن پیش از پاسخ/).check()
  await page.getByRole('button', { name: 'شروع گفت‌وگو' }).click()
  await page.getByText('میکروفون روشن', { exact: true }).waitFor({ timeout: 10000 })
  await page.waitForFunction(() => document.querySelector('#voice-transcript')?.value.trim().length > 0, null, { timeout: 30000 })
  const finish = page.getByRole('button', { name: 'پایان گفتار' })
  if (await finish.isEnabled()) await finish.click()
  await page.getByText('میکروفون خاموش', { exact: true }).waitFor({ timeout: 20000 })
  assert.ok(engineRequests.length >= 1 && engineRequests.every(engine => engine === 'vosk'))
  assert.ok((await page.getByLabel('متن گفتار شما').inputValue()).trim())
  assert.equal(await page.evaluate(() => window.__testTracks.every(track => track.readyState === 'ended')), true)
  assert.equal(llmRequests, 0, 'review mode must wait for user approval')

  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'voice page overflows 390px')
  if (shots) await page.screenshot({ path: `${shots}/voice-neural-mobile.png`, fullPage: true })
  await page.setViewportSize({ width: 320, height: 740 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'voice page overflows 320px')
  assert.deepEqual(errors, [], `Browser errors: ${errors.join('; ')}`)
  console.log('PASS: real tiny-ava voice selection/samples, WAV-driven avatar meter, reduced motion, Vosk selection and review, track cleanup, mobile layouts')
} finally { await browser.close() }
