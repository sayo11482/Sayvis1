// Browser end-to-end tests against an isolated preview and an injected, fully
// mocked desktop bridge. They never contact actual local/online model services.
// Run `npm run build` first. Set CHROMIUM_PATH to a local Chromium/Chrome binary.
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { chromium } from 'playwright-core'
import { createPreviewServer } from '../server/preview.mjs'
import { WorkspaceStore } from '../core/store.mjs'
import { ProviderRegistry } from '../core/providers.mjs'
import { Workspace } from '../core/workspace.mjs'

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-ui-e2e-'))
let browser, preview, desktop
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const fakeCalls = []
let localGeneration = 0
let fixtureMode = 'normal'
let projectActions = []
function challengeFrom(options) {
  const body = JSON.parse(options.body || '{}')
  return body.messages?.find(message => message.role === 'user')?.content.match(/SAYVIS-CODE:\s*(\d{6})/)?.[1] || ''
}
const fakeFetcher = async (url, options = {}) => {
  fakeCalls.push({ url, options })
  if (url.endsWith('/api/tags')) return json({ models: fixtureMode === 'empty' ? [] : [
    { name: 'qwen3:8b', details: { parameter_size: '8B' } },
    { name: 'qwen2.5-coder:1.5b', details: { parameter_size: '1.5B' } },
    { name: 'online-coder:cloud', remote_model: 'remote-alias', remote_host: 'https://private.example.invalid' },
  ] })
  if (url.endsWith('/v1/models')) throw new Error('test server offline')
  if (url.endsWith('/api/chat')) {
    const code = challengeFrom(options)
    if (code && fixtureMode === 'block') return new Promise((_, reject) => {
      if (options.signal.aborted) return reject(new Error('aborted'))
      options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    })
    if (code && fixtureMode === 'bad') return json({ message: { content: 'پاسخ نادرست' } })
    if (!code && fixtureMode === 'repeat') return json({ message: { content: 'پاسخ تکراری برای آزمون رابط\n۱. یک مورد طولانی برای آزمون تکرار\n۲. یک مورد طولانی برای آزمون تکرار\nاین عبارت نمونه برای آزمون تکرار است این عبارت نمونه برای آزمون تکرار است' }, done_reason: 'length' })
    if (!code && fixtureMode === 'project') {
      const action = projectActions.shift()
      if (!action) throw new Error('project mock action queue empty')
      return json({ message: { content: JSON.stringify(action) }, done_reason: 'stop' })
    }
    return json({ message: { content: code || `پاسخ ساختگی برای آزمون رابط ${++localGeneration}` } })
  }
  if (url.endsWith('/api/pull') && fixtureMode === 'pull') return new Response(
    '{"status":"pulling layer","total":10,"completed":5}\n{"status":"success"}\n', { headers: { 'Content-Type': 'application/x-ndjson' } })
  if (url === 'https://api.openai.com/v1/chat/completions') {
    if (JSON.parse(options.body).model === 'bad-model') return json({ error: 'test failure' }, 503)
    // The mocked online mission intentionally repeats and limits output to test warnings.
    const code = challengeFrom(options)
    return json({ choices: [{ message: { content: code || 'پاسخ آنلاین تکراری برای آزمون رابط\n۱. یک مورد طولانی برای آزمون تکرار\n۲. یک مورد طولانی برای آزمون تکرار\nاین عبارت نمونه برای آزمون تکرار است این عبارت نمونه برای آزمون تکرار است' }, finish_reason: code ? 'stop' : 'length' }] })
  }
  throw new Error(`Unexpected test URL: ${url}`)
}

function watchErrors(page) {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  return errors
}
async function countIs(locator, count) {
  await locator.first().waitFor({ state: count ? 'attached' : 'hidden', timeout: 10000 }).catch(() => {})
  await assertEventually(async () => (await locator.count()) === count, `Expected ${count} elements`)
}
async function assertEventually(predicate, message, timeout = 10000) {
  const end = Date.now() + timeout
  do {
    if (await predicate()) return
    await new Promise(resolve => setTimeout(resolve, 50))
  } while (Date.now() < end)
  throw new Error(message)
}
async function clickNav(page, name) {
  await page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name, exact: true }).click()
}

try {
  await fs.access(path.resolve('dist/index.html')).catch(() => { throw new Error('Build the UI first: npm run build') })
  preview = await createPreviewServer({ dataDir: path.join(temp, 'preview') })
  let previewNetworkCalls = 0
  preview.workspace.registry.fetcher = async () => { previewNetworkCalls++; throw new Error('preview network disabled') }
  await new Promise(resolve => preview.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${preview.server.address().port}`
  const api = (headers, method, payload = {}, extra = {}) => fetch(`${base}/api/call`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ method, payload }), ...extra,
  })
  const validHeaders = { Origin: base, 'X-Sayvis-Token': preview.token }
  assert.equal((await fetch(`${base}/api/call`)).status, 405)
  assert.equal((await api({}, 'snapshot')).status, 403)
  assert.equal((await api({ Origin: 'http://attacker.invalid', 'X-Sayvis-Token': preview.token }, 'snapshot')).status, 403)
  assert.equal((await api({ Origin: base, 'X-Sayvis-Token': 'wrong' }, 'snapshot')).status, 403)
  assert.equal((await api({ ...validHeaders, 'Content-Type': 'text/plain' }, 'snapshot')).status, 415)
  const snapshotResponse = await api(validHeaders, 'snapshot')
  assert.equal(snapshotResponse.status, 200)
  assert.equal((await snapshotResponse.json()).data.environment, 'preview')
  for (const method of ['models.scan', 'models.configure', 'models.importLegacyGemini', 'models.test', 'models.pull', 'models.pull.cancel', 'skills.installText', 'job.start', 'job.cancel', 'company.start', 'company.configure', 'company.memory.clear', 'company.memory.persist', 'project.select', 'project.start', 'project.decide', 'project.cancel', 'project.undo', 'project.command.start', 'project.command.cancel', 'hardware.inspect']) {
    const response = await api(validHeaders, method, { approved: true, consentExternal: true, task: 'test' })
    assert.equal(response.status, 400, `${method} was not blocked`)
  }
  assert.equal(previewNetworkCalls, 0)
  assert.equal((await fetch(`${base}/%2e%2e/%2e%2e/core/store.mjs`)).status, 404)

  const options = { headless: true }
  if (process.env.CHROMIUM_PATH) options.executablePath = process.env.CHROMIUM_PATH
  if (process.env.PLAYWRIGHT_NO_SANDBOX === '1') options.args = ['--no-sandbox']
  browser = await chromium.launch(options)
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  const errors = watchErrors(page)
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByRole('heading', { name: 'شبکهٔ هوش سایویس' }).waitFor()
  assert.equal(await page.locator('.company-nodes .agent-node').count(), 5)
  assert.ok(await page.getByText('پیش‌نمایش رابط ویندوز است', { exact: false }).isVisible())
  assert.equal(await page.getByRole('button', { name: 'شروع مأموریت' }).isEnabled(), false)
  await clickNav(page, 'مدل‌ها')
  assert.equal(await page.getByText('هنوز جست‌وجو نشده', { exact: true }).count(), 2)
  assert.equal(await page.locator('input[type=password]').count(), 0)
  assert.equal(await page.getByLabel('شناسهٔ مدل').count(), 0)
  assert.equal(await page.getByLabel('مدل مأموریت').inputValue(), 'auto')
  assert.equal(await page.getByRole('button', { name: 'انتخاب خودکار مدل' }).getAttribute('aria-pressed'), 'true')
  await page.getByRole('button', { name: 'جست‌وجوی دوباره' }).click()
  await page.getByText('شناسایی مدل‌ها فقط در برنامهٔ محلی ویندوز انجام می‌شود.').waitFor()

  // Real local canvas editing: no image bytes are posted to the preview server.
  await clickNav(page, 'استودیو تصویر')
  await page.getByRole('heading', { name: 'استودیوی تصویر' }).waitFor()
  assert.ok(await page.getByText('ابزار آن را به سرور یا مدل هوش مصنوعی ارسال نمی‌کند', { exact: false }).isVisible())
  await page.getByLabel('قالب خروجی تصویر').selectOption('square')
  await page.getByLabel('رنگ پس‌زمینه').fill('#123456')
  await page.waitForFunction(() => {
    const canvas = document.querySelector('canvas[aria-label="پیش‌نمایش تصویر"]')
    if (!canvas || canvas.width !== 1080 || canvas.height !== 1080) return false
    const p = canvas.getContext('2d').getImageData(10, 10, 1, 1).data
    return p[0] === 18 && p[1] === 52 && p[2] === 86
  })
  const samplePng = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 4; canvas.height = 2
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 4, 2)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  let imageRequests = 0
  const recordImageRequest = req => { if (req.method() === 'POST') imageRequests++ }
  page.on('request', recordImageRequest)
  await page.getByLabel('انتخاب عکس').setInputFiles({ name: 'local-red.png', mimeType: 'image/png', buffer: Buffer.from(samplePng, 'base64') })
  await page.getByText('عکس در مرورگر باز شد', { exact: false }).waitFor()
  await page.waitForFunction(() => {
    const p = document.querySelector('canvas[aria-label="پیش‌نمایش تصویر"]').getContext('2d').getImageData(10, 10, 1, 1).data
    return p[0] > 240 && p[1] < 10 && p[2] < 10
  })
  await page.getByLabel('روشنایی').press('Home')
  await page.waitForFunction(() => {
    const p = document.querySelector('canvas[aria-label="پیش‌نمایش تصویر"]').getContext('2d').getImageData(10, 10, 1, 1).data
    return p[0] === 0 && p[1] === 0 && p[2] === 0
  })
  await page.getByLabel('روشنایی').press('End')
  await page.getByLabel('متن روی تصویر').fill('نمونه پوستر')
  const [imageDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'دریافت تصویر PNG' }).click()])
  const imageBytes = await fs.readFile(await imageDownload.path())
  assert.deepEqual([...imageBytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  assert.equal(imageDownload.suggestedFilename(), 'sayvis-visual.png')
  assert.equal(imageBytes.readUInt32BE(16), 1080)
  assert.equal(imageBytes.readUInt32BE(20), 1080)
  await page.getByLabel('انتخاب عکس').setInputFiles({ name: 'bad.gif', mimeType: 'image/gif', buffer: Buffer.from('not an image') })
  await page.getByText('فقط عکس PNG، JPEG یا WebP', { exact: false }).waitFor()
  assert.ok(await page.getByText('local-red.png').isVisible()) // invalid input did not replace the selected image
  assert.equal(imageRequests, 0)
  page.off('request', recordImageRequest)
  await clickNav(page, 'مهارت‌ها')
  assert.equal(await page.locator('.skill-tile').count(), 3)
  await page.getByRole('button', { name: 'نصب مهارت‌های پایهٔ باقی‌مانده' }).click()
  let dialog = page.getByRole('dialog')
  await dialog.getByRole('heading', { name: 'نصب بستهٔ مهارت‌های پایه' }).waitFor()
  assert.equal(await dialog.locator('details').count(), 3)
  await dialog.locator('summary').first().click()
  assert.ok(await dialog.getByText('مسئلهٔ مالک را به چند مرحله', { exact: false }).isVisible())
  await dialog.getByRole('button', { name: 'انصراف' }).click()
  assert.equal(await page.locator('.installed-row').count(), 0)
  await page.getByRole('button', { name: 'نصب مهارت‌های پایهٔ باقی‌مانده' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'تأیید و نصب' }).click()
  await countIs(page.locator('.installed-row'), 3)
  assert.equal(await page.locator('.skill-tile').count(), 0) // installed skills aren't listed twice
  await page.locator('.installed-row').first().locator('summary').click()
  assert.ok(await page.locator('.installed-row').first().locator('pre').isVisible())
  await page.reload({ waitUntil: 'networkidle' })
  await clickNav(page, 'مهارت‌ها')
  await countIs(page.locator('.installed-row'), 3)
  await page.getByRole('button', { name: 'حذف مهارت بازبینی مسئولانه' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'حذف مهارت' }).click()
  await countIs(page.locator('.installed-row'), 2)
  assert.equal(await page.locator('.skill-tile').count(), 1)
  await page.getByRole('button', { name: 'نصب مهارت‌های پایهٔ باقی‌مانده' }).click()
  assert.equal(await page.getByRole('dialog').locator('details').count(), 1)
  await page.getByRole('dialog').getByRole('button', { name: 'انصراف' }).click()
  await clickNav(page, 'منابع دستگاه')
  assert.equal(await page.getByRole('button', { name: 'بررسی منابع' }).isEnabled(), false)
  await clickNav(page, 'پروژه وب')
  await page.getByRole('heading', { name: 'پروژهٔ وب' }).waitFor()
  assert.ok(await page.getByText('فقط پیش‌نمایش رابط', { exact: false }).isVisible())
  assert.equal(await page.getByRole('button', { name: 'انتخاب پوشهٔ پروژه' }).isEnabled(), false)
  assert.equal(await page.getByRole('button', { name: 'بررسی و شروع کار' }).isEnabled(), false)
  assert.equal(await page.getByRole('button', { name: /نصب وابستگی‌ها/ }).isEnabled(), false)
  assert.equal(previewNetworkCalls, 0)
  assert.deepEqual(errors, [])

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const mobileErrors = watchErrors(mobile)
  await mobile.goto(base, { waitUntil: 'networkidle' })
  await mobile.getByRole('heading', { name: 'شبکهٔ هوش سایویس' }).waitFor()
  assert.deepEqual(await mobile.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]), [390, 390])
  const mobileComposer = mobile.getByLabel('متن مأموریت آرنا')
  const mobileComposerPosition = await mobileComposer.evaluate(el => ({ top: el.getBoundingClientRect().top, font: parseFloat(getComputedStyle(el).fontSize) }))
  assert.ok(mobileComposerPosition.top >= 0 && mobileComposerPosition.top < 400, 'request box should be near the top on a phone')
  assert.ok(mobileComposerPosition.font >= 16, 'phone request text must be readable without browser input zoom')
  assert.equal(await mobile.getByRole('button', { name: 'شروع مأموریت' }).isDisabled(), true)
  await mobileComposer.fill('متن آزمایشی')
  await mobileComposer.press('Control+Enter')
  assert.equal(await mobileComposer.inputValue(), 'متن آزمایشی', 'preview shortcut must not submit or discard a draft')
  assert.equal(previewNetworkCalls, 0)
  await mobile.setViewportSize({ width: 320, height: 740 })
  assert.deepEqual(await mobile.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]), [320, 320])
  assert.ok((await mobileComposer.boundingBox()).y < 400)
  await mobile.setViewportSize({ width: 390, height: 844 })
  await clickNav(mobile, 'ایجنت‌ها')
  await mobile.getByRole('heading', { name: 'ایجنت‌های سایویس' }).waitFor()
  assert.equal(await mobile.locator('.company-tile').count(), 5)
  assert.equal(await mobile.locator('.agent-personality').count(), 5)
  assert.deepEqual(await mobile.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]), [390, 390])
  await mobile.setViewportSize({ width: 320, height: 740 })
  assert.deepEqual(await mobile.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]), [320, 320])
  await mobile.setViewportSize({ width: 390, height: 844 })
  await clickNav(mobile, 'مدل‌ها')
  await mobile.getByRole('heading', { name: 'انتخاب مدل' }).waitFor()
  assert.deepEqual(await mobile.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]), [390, 390])
  await clickNav(mobile, 'پروژه وب')
  await mobile.getByRole('heading', { name: 'پروژهٔ وب' }).waitFor()
  assert.deepEqual(await mobile.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]), [390, 390])
  assert.deepEqual(mobileErrors, [])

  const projectRoot = path.join(temp, 'desktop-project')
  await fs.mkdir(projectRoot)
  // Write the tiny fixture script directly to avoid shell-specific quote rules.
  await fs.writeFile(path.join(projectRoot, 'check.cjs'), "console.log('SAYVIS_UI_TEST_OK')\n")
  const originalManifest = JSON.stringify({ name: 'fixture-site', version: '1.0.0', private: true, scripts: { test: 'node check.cjs' } }, null, 2)
  await fs.writeFile(path.join(projectRoot, 'package.json'), originalManifest)
  await fs.writeFile(path.join(projectRoot, 'index.html'), '<h1>Before</h1>\n')
  await fs.writeFile(path.join(projectRoot, '.env'), 'TOP_SECRET=never-send')
  let pickerCalls = 0
  desktop = await new Workspace({ store: new WorkspaceStore(path.join(temp, 'desktop', 'state.json')),
    registry: new ProviderRegistry({ fetcher: fakeFetcher, env: {} }), legacyHome: path.join(temp, 'old-home'),
    selectProjectDirectory: async () => { pickerCalls++; return projectRoot } }).init()
  const desktopPage = await browser.newPage({ viewport: { width: 1500, height: 940 } })
  const desktopErrors = watchErrors(desktopPage)
  await desktopPage.exposeFunction('__fakeNativeCall', async (method, payload) => {
    try { return { ok: true, data: await desktop.dispatch(method, payload) } }
    catch (error) { return { ok: false, error: error?.message || 'test error' } }
  })
  await desktopPage.addInitScript(() => {
    window.sayvisNative = Object.freeze({ call: (method, payload) => window.__fakeNativeCall(method, payload) })
  })
  await desktopPage.goto(base, { waitUntil: 'networkidle' })
  await desktopPage.getByRole('heading', { name: 'شبکهٔ هوش سایویس' }).waitFor()
  await assertEventually(() => desktop.snapshot().models.length === 3, 'Automatic local scan did not finish')
  await clickNav(desktopPage, 'مدل‌ها')
  const autoChoice = desktopPage.getByRole('button', { name: 'انتخاب خودکار مدل' })
  const codeRow = desktopPage.locator('.model-row').filter({ hasText: 'qwen2.5-coder:1.5b' })
  const generalRow = desktopPage.locator('.model-row').filter({ hasText: 'qwen3:8b' })
  await codeRow.waitFor()
  assert.equal(await desktopPage.getByLabel('مدل مأموریت').inputValue(), 'auto')
  assert.equal(await autoChoice.getAttribute('aria-pressed'), 'true')
  assert.equal(await desktopPage.locator('input[type=password]').count(), 0)
  assert.equal(await desktopPage.getByLabel('شناسهٔ مدل').count(), 0)
  assert.equal(await desktopPage.getByLabel('مدل مأموریت').locator('option').count(), 3) // auto plus two local models
  assert.equal(await desktopPage.getByRole('button', { name: 'انتخاب مدل online-coder:cloud' }).count(), 0)
  assert.ok(await desktopPage.getByText('مدل دوردست یا ابری شناسایی شد', { exact: false }).isVisible())
  assert.equal(await codeRow.locator('.status-pill').innerText(), 'آزمون‌نشده')
  assert.ok(await desktopPage.locator('.engine-line').filter({ hasText: 'Ollama' }).getByText('در آخرین جست‌وجو پاسخ داد').isVisible())
  assert.ok(await desktopPage.locator('.engine-line').filter({ hasText: 'LM Studio' }).getByText('در آخرین جست‌وجو پاسخ نداد').isVisible())

  // Preserve and exercise the original three-role workflow through its explicit option.
  await desktopPage.getByLabel('گیرندهٔ مأموریت').selectOption('classic')
  // Default auto routing occurs only after the prompt and doesn't require an API key or skill setup.
  const codeTask = 'یک برنامه پایتون بنویس'
  await desktopPage.getByLabel('سقف درخواستی هر مرحله').selectOption('512')
  const desktopComposer = desktopPage.getByLabel('متن مأموریت آرنا')
  assert.ok(parseFloat(await desktopComposer.evaluate(el => getComputedStyle(el).fontSize)) >= 14)
  await desktopComposer.fill(codeTask)
  await desktopComposer.press('Enter')
  assert.equal(await desktopComposer.inputValue(), `${codeTask}\n`, 'Enter inserts a new line instead of submitting')
  assert.equal(desktop.snapshot().job, null)
  await desktopComposer.fill(codeTask)
  await desktopComposer.press('Control+Enter')
  await desktopPage.getByRole('heading', { name: codeTask }).waitFor()
  await assertEventually(() => desktop.snapshot().job?.status === 'done', 'Mock auto mission did not finish')
  await desktopPage.getByText('پاسخ‌ها دریافت شد', { exact: true }).first().waitFor()
  assert.equal(desktop.snapshot().skills.length, 0)
  assert.equal(desktop.snapshot().job.model, 'qwen2.5-coder:1.5b')
  assert.equal(desktop.snapshot().job.routing.topic, 'کدنویسی')
  assert.equal(desktop.snapshot().job.maxTokens, 512)
  assert.equal(desktop.snapshot().job.steps.filter(step => step.status === 'done').length, 4)
  await desktopPage.getByText('انتخاب خودکار مدل', { exact: true }).waitFor()
  await desktopPage.getByText('نام مدل نشانهٔ کدنویسی دارد', { exact: false }).waitFor()
  assert.ok((await desktopPage.locator('.selected-model-line').innerText()).includes('qwen2.5-coder:1.5b'))
  assert.ok(await desktopPage.getByText('موضوع حدسی: کدنویسی', { exact: false }).isVisible())
  await desktopPage.locator('.routing-box summary').click()
  assert.ok(await desktopPage.getByText('پاسخ داد و انتخاب شد', { exact: true }).isVisible())
  const autoCalls = fakeCalls.filter(call => call.url.endsWith('/api/chat'))
  assert.equal(autoCalls.length, 5)
  assert.ok(autoCalls.every(call => JSON.parse(call.options.body).model === 'qwen2.5-coder:1.5b'))
  assert.ok(!autoCalls[0].options.body.includes(codeTask))
  assert.ok(autoCalls.slice(1).every(call => JSON.parse(call.options.body).options.num_predict === 512))
  await desktopPage.locator('.timeline-content details').first().locator('summary').click()
  assert.ok(await desktopPage.getByText('پاسخ ساختگی برای آزمون رابط', { exact: false }).first().isVisible())
  assert.ok(parseFloat(await desktopPage.locator('.timeline-content pre').first().evaluate(el => getComputedStyle(el).fontSize)) >= 14)
  const [missionDownload] = await Promise.all([desktopPage.waitForEvent('download'), desktopPage.getByRole('button', { name: 'دریافت متن مأموریت' }).click()])
  assert.equal(missionDownload.suggestedFilename(), 'sayvis-mission.txt')
  const exportedMission = await fs.readFile(await missionDownload.path(), 'utf8')
  assert.ok(exportedMission.includes(codeTask) && exportedMission.includes('پاسخ ساختگی برای آزمون رابط'))
  assert.ok(exportedMission.includes('ممکن است ناقص یا نادرست باشد'))
  // On a narrow screen, the result remains before the composer on the task page.
  await desktopPage.setViewportSize({ width: 390, height: 844 })
  assert.deepEqual(await desktopPage.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]), [390, 390])
  const layoutOrder = await desktopPage.evaluate(() => ({ result: document.querySelector('.main-column').getBoundingClientRect().top,
    composer: document.querySelector('.detail-panel').getBoundingClientRect().top }))
  assert.ok(layoutOrder.result < layoutOrder.composer, 'task results should precede the request panel on a phone')
  await desktopPage.setViewportSize({ width: 1500, height: 940 })

  // Explicit choice survives polling and is never silently replaced by topic routing.
  await clickNav(desktopPage, 'مدل‌ها')
  await generalRow.getByRole('button', { name: 'انتخاب مدل qwen3:8b' }).click()
  assert.equal(await desktopPage.getByLabel('مدل مأموریت').inputValue(), 'ollama|qwen3:8b')
  assert.equal(await generalRow.getByRole('button', { name: 'انتخاب مدل qwen3:8b' }).getAttribute('aria-pressed'), 'true')
  await desktopPage.getByLabel('سقف درخواستی هر مرحله').selectOption('1024')
  const manualTask = 'پایتون کد مرا بررسی کن'
  await desktopPage.getByLabel('متن مأموریت آرنا').fill(manualTask)
  await desktopPage.getByRole('button', { name: 'شروع مأموریت' }).click()
  await desktopPage.getByRole('dialog').getByText('خروجی قبلی', { exact: false }).waitFor()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'انصراف' }).click()
  assert.equal(desktop.snapshot().job.task, codeTask)
  fixtureMode = 'repeat'
  const beforeManual = fakeCalls.length
  await desktopPage.getByRole('button', { name: 'شروع مأموریت' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید و شروع' }).click()
  await assertEventually(() => desktop.snapshot().job?.status === 'needs_review' && desktop.snapshot().job.task === manualTask, 'Mock manual mission did not report review')
  await desktopPage.getByText('پایان با نیاز به بازبینی', { exact: true }).first().waitFor()
  await desktopPage.getByText('انتخاب دستی مدل', { exact: true }).waitFor()
  assert.ok((await desktopPage.locator('.selected-model-line').innerText()).includes('qwen3:8b'))
  await desktopPage.getByText('مدل در یک یا چند مرحله متن یکسان یا بسیار مشابه تولید کرده', { exact: false }).waitFor()
  await desktopPage.getByText('به‌دلیل محدودیت طول یا پالایش سرویس ممکن است ناتمام باشد', { exact: false }).waitFor()
  await desktopPage.getByText('دست‌کم یک مورد فهرست در همین پاسخ تکرار شده است', { exact: false }).first().waitFor()
  await desktopPage.getByText('احتمال تکرار پیاپی یک عبارت در همین پاسخ', { exact: false }).first().waitFor()
  assert.equal(await desktopPage.locator('.timeline-marker.repeated').count(), 3)
  assert.equal(desktop.snapshot().job.model, 'qwen3:8b')
  assert.equal(desktop.snapshot().job.routing.mode, 'manual')
  assert.equal(desktop.snapshot().job.steps.filter(step => step.outputLimited).length, 4)
  const manualCalls = fakeCalls.slice(beforeManual).filter(call => call.url.endsWith('/api/chat'))
  assert.equal(manualCalls.length, 5)
  assert.ok(manualCalls.every(call => JSON.parse(call.options.body).model === 'qwen3:8b'))
  assert.ok(manualCalls.slice(1).every(call => JSON.parse(call.options.body).options.num_predict === 1024))
  assert.equal(await desktopPage.getByLabel('مدل مأموریت').inputValue(), 'ollama|qwen3:8b')

  // Failed manual preflight doesn't send the task or switch to another model.
  fixtureMode = 'bad'
  const failedTask = 'کار خصوصی برای مدل ناموفق'
  const beforeFailure = fakeCalls.length
  await desktopPage.getByLabel('متن مأموریت آرنا').fill(failedTask)
  await desktopPage.getByRole('button', { name: 'شروع مأموریت' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید و شروع' }).click()
  await assertEventually(() => desktop.snapshot().job?.status === 'error' && desktop.snapshot().job.task === failedTask, 'Failed manual test was not reported')
  await desktopPage.getByText('انتخاب مدل ناموفق بود', { exact: true }).waitFor()
  await desktopPage.locator('.inline-error').getByText('کد تصادفی آزمون را بازنگرداند', { exact: false }).waitFor()
  assert.equal(desktop.snapshot().job.routing.attempts.length, 1)
  assert.equal(await desktopPage.locator('.selected-model-line').count(), 0)
  assert.ok(desktop.snapshot().job.steps.every(step => step.status === 'waiting'))
  const failedCalls = fakeCalls.slice(beforeFailure).filter(call => call.url.endsWith('/api/chat'))
  assert.equal(failedCalls.length, 1)
  assert.ok(!failedCalls[0].options.body.includes(failedTask))

  // Empty discovery yields a visible error rather than a fabricated selection.
  fixtureMode = 'empty'
  await desktopPage.getByLabel('مدل مأموریت').selectOption('auto')
  await desktopPage.getByLabel('متن مأموریت آرنا').fill('بدون مدل محلی')
  await desktopPage.getByRole('button', { name: 'شروع مأموریت' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید و شروع' }).click()
  await assertEventually(() => desktop.snapshot().job?.status === 'error' && desktop.snapshot().job.task === 'بدون مدل محلی', 'Empty auto discovery was not reported')
  await desktopPage.getByText('مدل متنی محلی پیدا نشد', { exact: false }).waitFor()
  assert.equal(desktop.snapshot().job.model, '')
  assert.deepEqual(desktop.snapshot().job.routing.attempts, [])
  assert.equal(await desktopPage.getByLabel('مدل مأموریت').inputValue(), 'auto')

  // Model acquisition is always approved; the fetcher and progress are fake.
  await clickNav(desktopPage, 'مدل‌ها')
  const pullsBefore = fakeCalls.filter(call => call.url.endsWith('/api/pull')).length
  await desktopPage.getByRole('button', { name: 'دریافت مدل پیشنهادی' }).click()
  await desktopPage.getByRole('dialog').getByText('اینترنت', { exact: false }).waitFor()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'انصراف' }).click()
  assert.equal(fakeCalls.filter(call => call.url.endsWith('/api/pull')).length, pullsBefore)
  fixtureMode = 'pull'
  await desktopPage.getByRole('button', { name: 'دریافت مدل پیشنهادی' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید و شروع دریافت' }).click()
  await assertEventually(() => desktop.snapshot().modelPull?.status === 'done', 'Mock model pull did not finish')
  await desktopPage.getByText('Ollama پایان دریافت را گزارش کرد').waitFor()
  assert.equal(fakeCalls.filter(call => call.url.endsWith('/api/pull')).length, pullsBefore + 1)
  assert.equal(await desktopPage.getByRole('button', { name: 'مدل در فهرست موجود است' }).isEnabled(), false)

  // Stopping while routing cancels a challenge and leaves every stage unstarted.
  fixtureMode = 'block'
  await desktopPage.getByLabel('متن مأموریت آرنا').fill('توقف هنگام انتخاب')
  await desktopPage.getByRole('button', { name: 'شروع مأموریت' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید و شروع' }).click()
  await assertEventually(() => desktop.snapshot().job?.routing.phase === 'testing', 'Routing never reached the mocked challenge')
  await desktopPage.locator('.send-button.stop').waitFor()
  assert.equal(await desktopPage.getByLabel('مدل مأموریت').isEnabled(), false)
  await desktopPage.locator('.send-button.stop').click()
  await assertEventually(() => desktop.snapshot().job?.status === 'cancelled', 'Mock routing did not stop')
  await desktopPage.getByText('انتخاب متوقف شد', { exact: true }).waitFor()
  assert.equal(desktop.snapshot().job.routing.attempts[0].status, 'cancelled')
  assert.ok(desktop.snapshot().job.steps.every(step => step.status === 'waiting'))
  fixtureMode = 'normal'

  // Five role-specific calls, model overrides, shared-model disclosure and isolated session memory.
  await clickNav(desktopPage, 'ایجنت‌ها')
  await countIs(desktopPage.locator('.company-tile'), 5)
  const roleCard = name => desktopPage.locator('.company-tile').filter({ has: desktopPage.getByRole('heading', { name, exact: true }) })
  const developerCard = roleCard('متخصص برنامه‌نویسی')
  assert.match(await desktopPage.locator('.profile-personality').innerText(), /بی‌طرف/)
  await developerCard.getByRole('button', { name: 'انتخاب متخصص برنامه‌نویسی' }).click()
  assert.match(await desktopPage.locator('.profile-personality').innerText(), /سازنده و دقیق/)
  assert.ok(await developerCard.getByText('سازنده و دقیق', { exact: true }).isVisible())
  assert.match(await developerCard.locator('.agent-personality').innerText(), /متخصص شبکه/)
  assert.match(await developerCard.locator('.agent-personality').innerText(), /متخصص هوش مصنوعی/)
  assert.ok(await roleCard('متخصص شبکه').getByText('محتاط و تاب‌آور', { exact: true }).isVisible())
  assert.ok(await roleCard('متخصص هوش مصنوعی').getByText('پرسشگر و شواهد‌محور', { exact: true }).isVisible())
  assert.ok(await roleCard('متخصص تصویر').getByText('خلاق و کاربرمحور', { exact: true }).isVisible())
  assert.ok(await roleCard('متخصص اینستاگرام').getByText('مخاطب‌شناس و آزمون‌گر', { exact: true }).isVisible())
  assert.ok(await desktopPage.getByText('مدل عکس را نمی‌بیند و تصویر مولد نمی‌سازد', { exact: false }).first().isVisible())
  assert.ok(await desktopPage.getByText('پست، پیام یا زمان‌بندی واقعی انجام نمی‌دهد', { exact: false }).first().isVisible())
  const visualCard = roleCard('متخصص تصویر')
  await visualCard.getByLabel('مدل متخصص تصویر').selectOption('ollama|qwen3:8b')
  await assertEventually(() => desktop.snapshot().company.specialists.find(a => a.id === 'visual').modelChoice === 'ollama|qwen3:8b', 'Specialist model override was not stored')
  await desktopPage.getByLabel('گیرندهٔ مأموریت').selectOption('all')
  await desktopPage.getByLabel('مدل مأموریت').selectOption('auto')
  const teamTask = 'برای محصول، عکس و برنامه انتشار اینستاگرام طراحی کن'
  await desktopPage.getByLabel('متن مأموریت آرنا').fill(teamTask)
  await desktopPage.getByRole('button', { name: 'شروع مأموریت' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید و شروع' }).click()
  await assertEventually(() => desktop.snapshot().job?.workflow === 'company' && desktop.snapshot().job?.status === 'done', 'Mock company mission did not finish')
  await desktopPage.getByRole('heading', { name: teamTask }).waitFor()
  await desktopPage.getByText('مدل هر عضو', { exact: true }).waitFor()
  await desktopPage.getByText('یک بازبین از نقش‌های حاضر بر پایهٔ بیشترین هم‌پوشانی انتخاب می‌شود.', { exact: false }).waitFor()
  assert.equal(desktop.snapshot().job.steps.length, 7)
  assert.equal(desktop.snapshot().job.steps[5].agent, 'ai', 'a connected role should conduct the shared review')
  assert.deepEqual(desktop.snapshot().job.specialists, ['developer', 'network', 'ai', 'visual', 'instagram'])
  assert.equal(desktop.snapshot().job.routes.visual.id, 'ollama|qwen3:8b')
  assert.ok(desktop.snapshot().job.sharedModels.length > 0)
  await desktopPage.locator('.shared-model-note').waitFor()
  assert.ok(await desktopPage.getByText('مدل مشترک:', { exact: false }).isVisible())
  assert.equal(await desktopPage.locator('.company-route').count(), 6)
  const [companyDownload] = await Promise.all([desktopPage.waitForEvent('download'), desktopPage.getByRole('button', { name: 'دریافت متن مأموریت' }).click()])
  const companyText = await fs.readFile(await companyDownload.path(), 'utf8')
  assert.ok(companyText.includes(teamTask) && companyText.includes('متخصص برنامه‌نویسی') && companyText.includes('جمع‌بندی مدیر آرنا'))
  await clickNav(desktopPage, 'ایجنت‌ها')
  await desktopPage.getByRole('button', { name: 'فعال‌سازی حافظهٔ دائمی' }).click()
  await desktopPage.getByRole('dialog').getByText('بدون رمزگذاری', { exact: false }).first().waitFor()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'انصراف' }).click()
  assert.equal(desktop.snapshot().company.memoryPersisted, false)
  await desktopPage.getByRole('button', { name: 'فعال‌سازی حافظهٔ دائمی' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید و ذخیره' }).click()
  await assertEventually(() => desktop.snapshot().company.memoryPersisted === true, 'Memory persistence was not enabled')
  assert.ok((await fs.readFile(path.join(temp, 'desktop', 'state.json'), 'utf8')).includes(teamTask))
  const visualAgain = roleCard('متخصص تصویر')
  await visualAgain.locator('.agent-memory summary').click()
  assert.ok(await visualAgain.getByText(teamTask, { exact: false }).isVisible())
  await visualAgain.getByRole('button', { name: 'پاک‌کردن حافظهٔ این متخصص' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'انصراف' }).click()
  assert.equal(desktop.snapshot().company.specialists.find(a => a.id === 'visual').memory.length, 1)
  await visualAgain.getByRole('button', { name: 'پاک‌کردن حافظهٔ این متخصص' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'پاک‌کردن حافظه' }).click()
  assert.equal(desktop.snapshot().company.specialists.find(a => a.id === 'visual').memory.length, 0)
  assert.equal(desktop.snapshot().company.specialists.find(a => a.id === 'instagram').memory.length, 1)
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(temp, 'desktop', 'state.json'), 'utf8')).companyMemory.visual, [])
  await desktopPage.getByRole('button', { name: 'خاموش‌کردن حافظهٔ دائمی' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'حذف حافظهٔ ذخیره‌شده' }).click()
  await assertEventually(() => desktop.snapshot().company.memoryPersisted === false, 'Memory persistence was not disabled')
  assert.equal(Object.hasOwn(JSON.parse(await fs.readFile(path.join(temp, 'desktop', 'state.json'), 'utf8')), 'companyMemory'), false)
  assert.equal(desktop.snapshot().company.specialists.find(a => a.id === 'instagram').memory.length, 1) // current session remains
  const instagramCard = roleCard('متخصص اینستاگرام')
  await instagramCard.getByRole('button', { name: 'درخواست مستقیم' }).click()
  assert.equal(await desktopPage.getByLabel('گیرندهٔ مأموریت').inputValue(), 'instagram')
  await desktopPage.getByLabel('متن مأموریت آرنا').fill('یک کپشن کوتاه بنویس')
  await desktopPage.getByRole('button', { name: 'شروع مأموریت' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید و شروع' }).click()
  await assertEventually(() => desktop.snapshot().job?.scope === 'instagram' && desktop.snapshot().job?.status === 'done', 'Direct specialist mission did not finish')
  assert.deepEqual(desktop.snapshot().job.specialists, ['instagram'])
  assert.equal(desktop.snapshot().job.steps.length, 2)

  // End-to-end project UI uses the real workspace with a fake native picker
  // and fake Ollama, against a disposable project created by this test.
  fixtureMode = 'project'
  const changedHtml = '<h1>After</h1>\n<script>window.__project_xss = true</script>\n'
  const changedManifest = JSON.stringify({ name: 'fixture-site-new', version: '1.0.0', private: true, scripts: { test: 'node check.cjs' } }, null, 2)
  projectActions = [{ action: 'plan', summary: 'فایل‌ها را بررسی و تغییر محدود آماده می‌کنم.' },
    { action: 'read', path: 'index.html' }, { action: 'write', path: 'index.html', content: changedHtml },
    { action: 'read', path: 'package.json' }, { action: 'write', path: 'package.json', content: changedManifest },
    { action: 'finish', summary: 'تغییرها برای بررسی آماده‌اند؛ آزمون اجرا نشده است.' }]
  await clickNav(desktopPage, 'پروژه وب')
  await desktopPage.getByRole('button', { name: 'انتخاب پوشهٔ پروژه' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'انصراف' }).click()
  assert.equal(pickerCalls, 0)
  await desktopPage.getByRole('button', { name: 'انتخاب پوشهٔ پروژه' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'ادامه و انتخاب پوشه' }).click()
  await assertEventually(() => desktop.snapshot().webProject.project?.path === projectRoot, 'Project picker did not select fixture')
  assert.equal(pickerCalls, 1)
  assert.equal(await desktopPage.getByLabel('روش اعمال تغییر').inputValue(), 'review')
  await desktopPage.getByLabel('درخواست پروژه').fill('صفحهٔ نمونه را اصلاح کن')
  await desktopPage.getByRole('button', { name: 'بررسی و شروع کار' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'انصراف' }).click()
  assert.equal(desktop.snapshot().webProject.run, null)
  await desktopPage.getByRole('button', { name: 'بررسی و شروع کار' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید و شروع کار' }).click()
  let approval = desktopPage.getByLabel('تغییر منتظر تأیید')
  await approval.getByText('index.html', { exact: true }).waitFor()
  assert.equal(await approval.getByLabel('پیشنهاد: محتوای قبلی').locator('pre').innerText(), '<h1>Before</h1>\n')
  assert.ok((await approval.getByLabel('پیشنهاد: محتوای جدید').locator('pre').innerText()).includes('window.__project_xss'))
  assert.equal(await fs.readFile(path.join(projectRoot, 'index.html'), 'utf8'), '<h1>Before</h1>\n')
  await approval.getByRole('button', { name: 'تأیید و اعمال تغییر' }).click()
  await approval.getByText('package.json', { exact: true }).waitFor()
  assert.ok(await approval.getByText('تغییر تنظیمات حساس', { exact: false }).isVisible())
  assert.equal(await fs.readFile(path.join(projectRoot, 'index.html'), 'utf8'), changedHtml)
  assert.equal(await desktopPage.evaluate(() => window.__project_xss), undefined)
  await approval.getByRole('button', { name: 'تأیید و اعمال تغییر' }).click()
  await assertEventually(() => desktop.snapshot().webProject.run?.status === 'done', 'Mock project run did not finish')
  await desktopPage.getByText('گزارش مدل · نیازمند بازبینی').waitFor()
  assert.equal(await fs.readFile(path.join(projectRoot, 'package.json'), 'utf8'), changedManifest)
  assert.ok(!fakeCalls.filter(call => call.url.endsWith('/api/chat')).some(call => String(call.options.body).includes('TOP_SECRET=never-send')))
  await desktopPage.getByRole('button', { name: 'بازگرداندن آخرین تغییر' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'انصراف' }).click()
  assert.equal(await fs.readFile(path.join(projectRoot, 'package.json'), 'utf8'), changedManifest)
  await desktopPage.getByRole('button', { name: 'بازگرداندن آخرین تغییر' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید بازگردانی' }).click()
  assert.equal(await fs.readFile(path.join(projectRoot, 'package.json'), 'utf8'), originalManifest)
  await desktopPage.getByRole('button', { name: 'بازگرداندن آخرین تغییر' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید بازگردانی' }).click()
  assert.equal(await fs.readFile(path.join(projectRoot, 'index.html'), 'utf8'), '<h1>Before</h1>\n')

  // Three additional simulated missions exercise the actual UI labels for
  // unchanged proposals, per-mission read grants and repeated rejections.
  const startProjectFixture = async (task, actions) => {
    projectActions = actions
    await assertEventually(() => desktopPage.getByRole('button', { name: 'بررسی و شروع کار' }).isEnabled(), 'Project start did not unlock')
    await desktopPage.getByLabel('درخواست پروژه').fill(task)
    await desktopPage.getByRole('button', { name: 'بررسی و شروع کار' }).click()
    await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید و شروع کار' }).click()
  }
  await startProjectFixture('پیشنهاد یکسان', [
    { action: 'plan', summary: 'بررسی صفحه' }, { action: 'read', path: 'index.html' },
    { action: 'write', path: 'index.html', content: '<h1>Before</h1>\n' }, { action: 'finish', summary: 'گزارش مدل' },
  ])
  await assertEventually(() => desktop.snapshot().webProject.run?.task === 'پیشنهاد یکسان' && desktop.snapshot().webProject.run.status === 'needs_review', 'Identical proposal was not reported')
  await desktopPage.getByText('بدون تغییر', { exact: true }).waitFor()
  assert.equal(desktop.snapshot().webProject.run.pending, null)
  assert.equal(desktop.snapshot().webProject.project.changes.length, 0)
  assert.equal(await fs.readFile(path.join(projectRoot, 'index.html'), 'utf8'), '<h1>Before</h1>\n')

  await startProjectFixture('بازنویسی بدون خواندن تازه', [
    { action: 'plan', summary: 'ویرایش صفحه' }, { action: 'write', path: 'index.html', content: 'must-not-write' },
    { action: 'finish', summary: 'گزارش مدل' },
  ])
  await assertEventually(() => desktop.snapshot().webProject.run?.task === 'بازنویسی بدون خواندن تازه' && desktop.snapshot().webProject.run.status === 'needs_review', 'Previous mission read grant was reused')
  await desktopPage.getByText('انجام نشد', { exact: true }).waitFor()
  assert.equal(desktop.snapshot().webProject.project.changes.length, 0)
  assert.equal(await fs.readFile(path.join(projectRoot, 'index.html'), 'utf8'), '<h1>Before</h1>\n')

  const rejectedProposal = { action: 'write', path: 'rejected.js', content: 'export const rejected = true;\n' }
  await startProjectFixture('پیشنهاد ردشده', [
    { action: 'plan', summary: 'ساخت فایل' }, rejectedProposal, rejectedProposal,
  ])
  approval = desktopPage.getByLabel('تغییر منتظر تأیید')
  await approval.getByText('rejected.js', { exact: true }).waitFor()
  await approval.getByRole('button', { name: 'رد تغییر' }).click()
  await assertEventually(() => desktop.snapshot().webProject.run?.task === 'پیشنهاد ردشده' && desktop.snapshot().webProject.run.status === 'needs_review', 'Repeated rejected proposal was not stopped')
  await desktopPage.getByText('تکرار پیشنهاد ردشده', { exact: true }).waitFor()
  assert.equal(desktop.snapshot().webProject.run.pending, null)
  await assert.rejects(fs.access(path.join(projectRoot, 'rejected.js')))

  await desktopPage.getByRole('button', { name: /نصب وابستگی‌ها/ }).click()
  await desktopPage.getByRole('dialog').getByText('sandbox نیست', { exact: false }).waitFor()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'انصراف' }).click()
  assert.equal(desktop.snapshot().webProject.command, null) // no actual install/network
  await desktopPage.getByRole('button', { name: /اجرای آزمون/ }).click()
  await desktopPage.getByRole('dialog').getByText('sandbox نیست', { exact: false }).waitFor()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید و اجرای فرمان' }).click()
  await assertEventually(() => desktop.snapshot().webProject.command?.status === 'done', 'Approved fixture npm test failed')
  await desktopPage.getByText('SAYVIS_UI_TEST_OK', { exact: false }).waitFor()
  fixtureMode = 'normal'

  // Sensitive access and all skill changes still require explicit confirmation.
  await clickNav(desktopPage, 'منابع دستگاه')
  await desktopPage.getByRole('button', { name: 'بررسی منابع' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'انصراف' }).click()
  assert.equal(await desktopPage.locator('.resource-grid').count(), 0)
  await desktopPage.getByRole('button', { name: 'بررسی منابع' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید و بررسی' }).click()
  await desktopPage.locator('.resource-grid').waitFor()
  assert.ok(await desktopPage.getByText('حافظهٔ فرایند اصلی میز کار', { exact: false }).isVisible())
  assert.ok(await desktopPage.getByText('زمان بررسی:', { exact: false }).isVisible())
  await clickNav(desktopPage, 'مهارت‌ها')
  await desktopPage.getByRole('button', { name: 'نصب مهارت‌های پایهٔ باقی‌مانده' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید و نصب' }).click()
  await countIs(desktopPage.locator('.installed-row'), 3)
  const [chooser] = await Promise.all([
    desktopPage.waitForEvent('filechooser'), desktopPage.getByRole('button', { name: 'افزودن فایل مهارت' }).click(),
  ])
  const skillText = 'Reviewed instruction. <script>window.__skill_xss = true</script>'
  await chooser.setFiles({ name: 'reviewed.txt', mimeType: 'text/plain', buffer: Buffer.from(skillText) })
  dialog = desktopPage.getByRole('dialog')
  await dialog.getByRole('heading', { name: 'بازبینی مهارت متنی' }).waitFor()
  assert.equal(await dialog.locator('pre').innerText(), skillText)
  await dialog.getByRole('button', { name: 'تأیید و نصب' }).click()
  await countIs(desktopPage.locator('.installed-row'), 4)
  assert.equal(await desktopPage.evaluate(() => window.__skill_xss), undefined)
  const [duplicateChooser] = await Promise.all([
    desktopPage.waitForEvent('filechooser'), desktopPage.getByRole('button', { name: 'افزودن فایل مهارت' }).click(),
  ])
  await duplicateChooser.setFiles({ name: 'alias.txt', mimeType: 'text/plain', buffer: Buffer.from(skillText) })
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'تأیید و نصب' }).click()
  await desktopPage.getByText('همین متن قبلاً', { exact: false }).waitFor()
  assert.equal(await desktopPage.locator('.installed-row').count(), 4)
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'انصراف' }).click()

  // Legacy online adapters remain consent-gated at the core boundary; none are exposed in this UI.
  const onlineId = 'openai|gpt-test'
  await desktop.dispatch('models.configure', { provider: 'openai', model: 'gpt-test', apiKey: 'synthetic-secret' })
  const beforeOnline = fakeCalls.length
  await assert.rejects(desktop.dispatch('job.start', { task: 'never sent', modelId: onlineId, replacePrevious: true }), /تأیید/)
  assert.equal(fakeCalls.length, beforeOnline)
  await desktop.dispatch('job.start', { task: 'online consent test', modelId: onlineId, replacePrevious: true, consentExternal: true, maxTokens: 1024 })
  await desktop.waitForIdle()
  assert.equal(desktop.snapshot().job.status, 'needs_review')
  const onlineCalls = fakeCalls.slice(beforeOnline).filter(call => call.url.startsWith('https://api.openai.com'))
  assert.equal(onlineCalls.length, 5)
  assert.ok(onlineCalls.every(call => !call.url.includes('synthetic-secret')))
  assert.ok(onlineCalls.slice(1).every(call => JSON.parse(call.options.body).max_completion_tokens === 1024))
  assert.ok(!(await fs.readFile(path.join(temp, 'desktop', 'state.json'), 'utf8')).includes('synthetic-secret'))

  // Simulate a valid file written by an older version. Nothing is silently removed.
  await desktop.store.update(state => {
    const original = state.skills.find(skill => skill.id === 'builtin:planning')
    state.skills.push({ ...original, id: 'legacy:alias', name: 'نسخهٔ قدیمی تکراری', source: 'user-approved-text' })
    return state
  })
  await desktopPage.reload({ waitUntil: 'networkidle' })
  await clickNav(desktopPage, 'مهارت‌ها')
  await countIs(desktopPage.locator('.duplicate-label'), 2)
  await desktopPage.getByText('چیزی خودکار حذف نشده است', { exact: false }).waitFor()
  const duplicateRow = desktopPage.locator('.installed-row').filter({ hasText: 'نسخهٔ قدیمی تکراری' })
  await duplicateRow.locator('summary').click()
  assert.ok(await duplicateRow.locator('pre').isVisible())
  assert.equal(desktop.snapshot().skills.length, 5)
  await duplicateRow.getByRole('button', { name: 'حذف مهارت نسخهٔ قدیمی تکراری' }).click()
  await desktopPage.getByRole('dialog').getByRole('button', { name: 'حذف مهارت' }).click()
  await countIs(desktopPage.locator('.duplicate-label'), 0)
  assert.equal(desktop.snapshot().skills.length, 4)
  assert.deepEqual(desktopErrors, [])
  console.log('PASS: preview isolation; mocked model pull, project picker and model; approved temporary project changes, undo and fixture npm test; company roles, local memory, canvas, routing and cancellation.')
  console.log('Desktop bridge and online/model responses in this browser test are mocks, not proof of real Windows or provider connectivity.')
} finally {
  await browser?.close()
  await desktop?.close()
  await preview?.close()
  await fs.rm(temp, { recursive: true, force: true })
}
