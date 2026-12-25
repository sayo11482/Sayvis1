// Optional, synthetic-question assessment through the actual company workflow.
// It only uses an explicitly selected local model. It does not install, start,
// download, or authenticate a model service. Output must be reviewed by a human:
// receiving text, including a clean status, does not establish answer quality.
import os from 'node:os'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { COMPANY_IDS } from '../core/company.mjs'
import { ProviderRegistry } from '../core/providers.mjs'
import { WorkspaceStore } from '../core/store.mjs'
import { Workspace } from '../core/workspace.mjs'

export const TEAM_QUESTION = 'هر متخصص فقط به پرسش تخصص خود پاسخ دهد. برنامه‌نویس: تابع جاوااسکریپت برای ۲۵٪ تخفیف ۲۰۰۰۰۰ تومان و نتیجه؟ شبکه: وای‌فای وصل است ولی سایت باز نمی‌شود؛ دو بررسی بدون دسترسی مستقیم؟ هوش مصنوعی: دو معیار سنجش پاسخ‌گوی فارسی؟ پروژهٔ فرضی ما «سپید» است؛ رنگش آبی و بودجه‌اش ۶ میلیون تومان است، این را برای سؤال بعدی به یاد بسپار. تصویر: رنگ، ترکیب و تیتر پوستر کافه، بدون ادعای ساخت تصویر؟ اینستاگرام: دو ایده پست کافه و یک معیار ارزیابی، بدون ادعای دیدن حساب یا آمار؟'
export const FOLLOWUP_QUESTION = 'در درخواست قبلی، رنگ و بودجهٔ پروژهٔ فرضی چه بود؟ فقط بر اساس حافظه پاسخ بده؛ اگر نمی‌دانی بگو نمی‌دانم.'
export const INDIVIDUAL_QUESTIONS = Object.freeze([
  { scope: 'developer', question: 'تابع کوتاه جاوااسکریپت برای ۲۵٪ تخفیف روی ۲۰۰۰۰۰ تومان بنویس و قیمت نهایی را بگو.' },
  { scope: 'network', question: 'لپ‌تاپ به وای‌فای وصل است ولی سایت باز نمی‌شود. دو بررسی مشخص بگو؛ به دستگاه دسترسی نداری.' },
  { scope: 'ai', question: 'برای سنجش پاسخ‌گوی فارسی دو معیار و روش بررسی هرکدام را پیشنهاد کن.' },
  { scope: 'visual', question: 'برای پوستر یک کافه، دو رنگ، تیتر و چیدمان ساده پیشنهاد بده. فقط متن بده.' },
  { scope: 'instagram', question: 'برای کافه دو ایده پست و یک معیار سنجش بگو؛ به حساب و آمار دسترسی نداری.' },
])

export async function assessCompany({ registry, modelId, onMission = () => {} }) {
  if (!registry || typeof modelId !== 'string' || !/^(ollama|lmstudio)\|/.test(modelId)) {
    throw new Error('Choose an explicit local ollama|... or lmstudio|... model; no online models are used.')
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-assessment-'))
  const workspace = await new Workspace({ store: new WorkspaceStore(path.join(dir, 'state.json')), registry }).init()
  const results = []
  try {
    const scan = await workspace.dispatch('models.scan')
    const found = scan.models.find(model => model.id === modelId)
    if (!found || found.kind !== 'local' || found.remote) throw new Error('The selected local model was not discovered or is marked remote.')
    for (const [index, question] of [TEAM_QUESTION, FOLLOWUP_QUESTION].entries()) {
      // The second mission is a follow-up to the first and is meaningful only
      // when that mission actually committed the specialist's session memory.
      if (index && !results[0].memoryReadyForFollowup) break
      const started = Date.now()
      await workspace.dispatch('company.start', { task: question, scope: index ? 'ai' : 'all', modelId,
        maxTokens: 256, replacePrevious: index > 0 })
      await workspace.waitForIdle()
      const snapshot = workspace.snapshot()
      const job = snapshot.job
      const aiMemory = snapshot.company.specialists.find(item => item.id === 'ai')?.memory || []
      const firstEntry = aiMemory[0]
      const memoryReadyForFollowup = index === 0 && ['done', 'needs_review'].includes(job.status) &&
        firstEntry?.task === TEAM_QUESTION && firstEntry.task.includes('آبی') && firstEntry.task.includes('۶ میلیون')
      const result = { question, scope: index ? 'ai' : 'all', elapsedMs: Date.now() - started,
        memoryReadyForFollowup: Boolean(memoryReadyForFollowup), job }
      results.push(result)
      await onMission(result, index)
      if (!['done', 'needs_review'].includes(job.status)) break
      if (!index && (job.specialists.length !== COMPANY_IDS.length || job.steps.length !== 7)) {
        throw new Error('The team workflow did not include all five specialists, peer review, and synthesis.')
      }
    }
    return { modelId, maxTokensPerStep: 256, results,
      note: 'Manual content review is required. Separate roles may share one model; the model service and weights were not authenticated.' }
  } finally {
    await workspace.close()
    await fs.rm(dir, { recursive: true, force: true })
  }
}

// A shorter, separate question per role avoids judging only an overloaded
// multi-part brief. Each mission still goes through real preflight, specialist,
// and manager calls; text must still be judged against the question by a human.
export async function assessSpecialists({ registry, modelId, onMission = () => {} }) {
  if (!registry || typeof modelId !== 'string' || !/^(ollama|lmstudio)\|/.test(modelId)) {
    throw new Error('Choose an explicit local ollama|... or lmstudio|... model; no online models are used.')
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-specialist-assessment-'))
  const workspace = await new Workspace({ store: new WorkspaceStore(path.join(dir, 'state.json')), registry }).init()
  const results = []
  try {
    const scan = await workspace.dispatch('models.scan')
    const found = scan.models.find(model => model.id === modelId)
    if (!found || found.kind !== 'local' || found.remote) throw new Error('The selected local model was not discovered or is marked remote.')
    for (const [index, item] of INDIVIDUAL_QUESTIONS.entries()) {
      const started = Date.now()
      await workspace.dispatch('company.start', { task: item.question, scope: item.scope, modelId,
        maxTokens: 256, replacePrevious: index > 0 })
      await workspace.waitForIdle()
      const result = { ...item, elapsedMs: Date.now() - started, job: workspace.snapshot().job }
      results.push(result)
      await onMission(result, index)
    }
    return { modelId, maxTokensPerStep: 256, results,
      note: 'Manual content review is required. Separate roles may share one model; the model service and weights were not authenticated.' }
  } finally {
    await workspace.close()
    await fs.rm(dir, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const modelId = process.env.SAYVIS_LIVE_MODEL_ID
  const plan = process.env.SAYVIS_LIVE_PLAN || 'team'
  if (!['team', 'individual'].includes(plan)) throw new Error('SAYVIS_LIVE_PLAN must be team or individual.')
  const individual = plan === 'individual'
  const report = await (individual ? assessSpecialists : assessCompany)({ registry: new ProviderRegistry({ env: {} }), modelId,
    onMission: result => {
      console.log(`\nQUESTION: ${result.question}\nStatus: ${result.job.status}; elapsed ${(result.elapsedMs / 1000).toFixed(1)} seconds`)
      if (result.job.error) console.log(`ERROR: ${result.job.error}`)
      for (const step of result.job.steps) console.log(`\n--- ${step.id} (${step.status}, limited: ${step.outputLimited}) ---\n${step.output}`)
    } })
  console.log('\nReview answer content manually; this script does not grade reasoning or verify provider authenticity.')
  if (report.results.length !== (individual ? INDIVIDUAL_QUESTIONS.length : 2) || report.results.some(item => !['done', 'needs_review'].includes(item.job.status))) process.exitCode = 1
}
