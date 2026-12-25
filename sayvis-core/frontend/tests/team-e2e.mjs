// Real local model, with a disposable demo database; outputs are not assumed accurate.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { chromium } from 'playwright-core'
const { SAYVIS_TEST_BASE_URL: base, SAYVIS_TEST_USERNAME: user, SAYVIS_TEST_PASSWORD: password,
  PLAYWRIGHT_CHROMIUM_PATH: executablePath } = process.env
if (!base || !user || !password) throw new Error('Provide disposable test URL and credentials')
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const unique = `تست ایجنت ${Date.now()}`
const project = `پروژه تیم ${Date.now()}`
try {
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByLabel(/نام کاربری/).fill(user); await page.getByLabel(/^گذرواژه/).fill(password)
  await page.getByRole('button', { name: 'ورود به فضای کاری' }).click()
  await page.getByRole('heading', { name: /سلام/ }).waitFor()
  await page.getByRole('navigation', { name: 'منوی اصلی' }).getByRole('button', { name: 'میز کار ایجنت‌ها' }).click()
  await page.getByRole('button', { name: 'ساخت ایجنت', exact: true }).click()
  let modal = page.getByRole('dialog')
  await modal.getByLabel('نام ایجنت').fill(unique)
  await modal.getByLabel('مأموریت یادگیری اولیه').fill('بررسی طراحی وب سه بعدی و کاربرد آن')
  await modal.getByLabel('عنوان تخصص هدف').fill('طراح وب')
  await modal.getByRole('button', { name: 'ساخت ایجنت' }).click()
  await page.getByRole('heading', { name: unique }).waitFor()
  await page.getByRole('tab', { name: /اتاق گفتگو/ }).click()
  await page.getByRole('button', { name: 'اتاق جدید' }).click()
  modal = page.getByRole('dialog')
  await modal.getByLabel('نام پروژه').fill(project)
  await modal.getByLabel('شرح پروژه').fill('بررسی یک وب‌سایت آزمایشی')
  for (const box of await modal.getByRole('checkbox').all()) await box.uncheck()
  await modal.getByLabel(new RegExp(unique)).check()
  await modal.getByRole('button', { name: 'ساخت اتاق' }).click()
  await page.getByRole('heading', { name: project }).waitFor()
  await page.getByLabel('پیام یا دستور به تیم').fill('یک پیشنهاد ساده برای شروع پروژه ارائه بده.')
  await page.getByRole('button', { name: 'ارسال پیام' }).click()
  await page.getByRole('button', { name: 'شروع گفت‌وگو' }).click()
  const progress = page.getByRole('progressbar', { name: 'پیشرفت دور گفت‌وگو' })
  await progress.waitFor({ timeout: 10000 })
  assert.equal(await progress.getAttribute('max'), '2')
  await page.getByText('دور گفت‌وگو پایان یافت.').waitFor({ timeout: 120000 })
  assert.equal(await progress.getAttribute('value'), '2')
  const decision = page.getByLabel('نتیجهٔ بررسی‌شده')
  const proposal = (await decision.inputValue()).trim()
  assert.ok(proposal.length, 'local model must produce a proposal')
  const downloadEvent = page.waitForEvent('download')
  await page.getByRole('button', { name: 'دریافت متن اتاق' }).click()
  const download = await downloadEvent
  assert.equal(download.suggestedFilename(), 'sayvis-team-room.txt')
  const exported = fs.readFileSync(await download.path(), 'utf8')
  assert.ok(exported.includes(project) && exported.includes('یک پیشنهاد ساده برای شروع پروژه ارائه بده.') && exported.includes(proposal))
  await decision.fill('تصمیم آزمایشی تأییدشده توسط مالک')
  await page.getByRole('button', { name: 'تأیید و ارسال به صف اجرا' }).click()
  await page.getByText('تصمیم آزمایشی تأییدشده توسط مالک', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'مشاهده مأموریت‌ها' }).click()
  await page.getByText(`اجرای: ${project}`, { exact: true }).first().waitFor()
  console.log('PASS: real team model run, progress and text export, review, approval and planned mission (no automatic execution)')
} finally { await browser.close() }
