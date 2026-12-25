// Non-destructive smoke test for an existing demo: login/logout and ephemeral
// audio only. Simulates a cross-origin parent that explicitly allows microphone.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
const { SAYVIS_TEST_BASE_URL: base, SAYVIS_TEST_IFRAME_URL: parent, SAYVIS_TEST_USERNAME: user, SAYVIS_TEST_PASSWORD: password,
  SAYVIS_TEST_MIC_WAV: mic, PLAYWRIGHT_CHROMIUM_PATH: executablePath } = process.env
if (!base || !parent || !user || !password || !mic) throw new Error('Provide demo URL, a loopback iframe parent URL, credentials and microphone WAV')
const child = new URL(base)
if (!['127.0.0.1', 'localhost'].includes(child.hostname) || !['127.0.0.1', 'localhost'].includes(new URL(parent).hostname)) throw new Error('Smoke harness accepts loopback test servers only')
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--block-third-party-cookies', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${mic}%noloop`, '--autoplay-policy=no-user-gesture-required'] })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['microphone'] })
const page = await context.newPage()
const errors = []
page.on('pageerror', err => errors.push(err.message))
await page.addInitScript(() => {
  try { Object.defineProperty(window, 'sessionStorage', { get() { throw new Error('blocked') } }) } catch { /* ignore */ }
  const original = navigator.mediaDevices?.getUserMedia.bind(navigator.mediaDevices)
  if (original) navigator.mediaDevices.getUserMedia = async (...args) => { const stream = await original(...args); window.__tracks = stream.getTracks(); return stream }
})
try {
  await page.goto(parent)
  const frame = page.frameLocator('iframe[title="SAYVIS"]')
  await frame.getByLabel(/نام کاربری/).fill(user)
  await frame.getByLabel(/^گذرواژه/).fill(password)
  await frame.getByRole('button', { name: 'ورود به فضای کاری' }).click()
  await frame.getByRole('heading', { name: /سلام/ }).waitFor()
  await frame.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name: 'آواتار صوتی' }).click()
  await frame.getByRole('heading', { name: 'با سایویس صحبت کنید' }).waitFor()
  await frame.getByRole('button', { name: 'شروع گفت‌وگو' }).click()
  await frame.getByText('میکروفون روشن', { exact: true }).waitFor({ timeout: 10000 })
  await frame.locator('.has-answer').waitFor({ timeout: 120000 })
  await frame.locator('.phase-speaking').waitFor({ timeout: 20000 })
  const transcript = await frame.locator('#voice-transcript').inputValue()
  assert.ok(transcript.trim())
  console.log('Local iframe real transcript:', transcript)
  await frame.getByRole('button', { name: 'توقف میکروفون' }).click()
  const iframe = page.frames().find(value => value.url().startsWith(child.origin))
  assert.equal(await iframe.evaluate(() => window.__tracks.every(track => track.readyState === 'ended')), true)
  await frame.getByRole('button', { name: 'خروج از حساب' }).click()
  await frame.getByRole('button', { name: 'ورود به فضای کاری' }).waitFor()
  assert.equal((await context.cookies()).length, 0)
  assert.deepEqual(errors, [])
  console.log('PASS: embedded demo without cookies/storage, real speech path and microphone stop')
} finally { await browser.close() }
