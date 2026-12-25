// Lightweight, deterministic routing over models actually discovered on this
// device. Names and task keywords are hints, not benchmarks or guarantees.
export const AUTO_MODEL_ID = 'auto'
export const MAX_AUTO_ATTEMPTS = 3

const CODE_TASK = /```|\b(?:python|javascript|typescript|java|kotlin|swift|rust|golang|csharp|dotnet|php|ruby|scala|bash|sql|html|css|react|regex|debug|programming|source\s+code|code)\b|(?<![\p{L}\p{N}_])c(?:\+\+|#)(?![\p{L}\p{N}_])|برنامه[\s‌-]*نویس|کدنویس|(?<![\p{L}\p{N}_])(?:کد|جاوا)(?![\p{L}\p{N}_])|پایتون|جاوااسکریپت|دیباگ|اسکریپت|خطای\s+برنامه/iu
const MATH_TASK = /\b(?:mathematics|math|equation|calculus|algebra|geometry|probability)\b|ریاضی|معادله|انتگرال|مشتق|هندسه|آمار|احتمال/iu
const MEDICAL_TASK = /\b(?:medical|medicine|healthcare|diagnosis|symptom|medication)\b|پزشکی|بیماری|علائم|دارو|درمان/iu
const LEGAL_TASK = /\b(?:legal|lawsuit|attorney|litigation|contract)\b|حقوقی|قانون|قرارداد|شکایت/iu
const FINANCE_TASK = /\b(?:finance|financial|accounting|investment|economics)\b|مالی|حسابداری|بودجه|سرمایه[\s‌-]*گذار|اقتصاد/iu
const WRITING_TASK = /\b(?:translate|translation|rewrite|poem|essay)\b|ترجمه|بازنویسی|شعر|انشا/iu
const CODE_MODEL = /(?:^|[\s\/:_.-])(?:code|coder|codegemma|codellama|codeqwen|starcoder2?|codestral|devstral)(?=$|[\s\/:_.-])/i
const MATH_MODEL = /(?:^|[\s\/:_.-])(?:math|reasoning|reasoner|r1)(?=$|[\s\/:_.-])/i
const MEDICAL_MODEL = /(?:^|[\s\/:_.-])(?:medical|meditron|medgemma|medllama|biomedical)(?=$|[\s\/:_.-])/i
const LEGAL_MODEL = /(?:^|[\s\/:_.-])(?:legal|law|lawyer)(?=$|[\s\/:_.-])/i
const FINANCE_MODEL = /(?:^|[\s\/:_.-])(?:finance|financial|finllama)(?=$|[\s\/:_.-])/i
const WRITING_MODEL = /(?:^|[\s\/:_.-])(?:writer|writing|translator|translate|translation)(?=$|[\s\/:_.-])/i
const PERSIAN_MODEL = /(?:^|[\s\/:_.-])(?:persian|farsi|multilingual)(?=$|[\s\/:_.-])/i
const NON_CHAT_MODEL = /(?:^|[\/:_.-])(?:embed|embedding|embeddings|rerank|reranker|whisper|tts|asr)(?=$|[\/:_.-])/i

export function classifyTask(task) {
  // Common Arabic keyboard variants should still match Persian keywords.
  const text = typeof task === 'string'
    ? task.normalize('NFKC').toLowerCase().replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک').replace(/[\u064b-\u065f\u0670]/gu, '')
    : ''
  if (CODE_TASK.test(text)) return { id: 'code', label: 'کدنویسی' }
  if (MATH_TASK.test(text)) return { id: 'math', label: 'ریاضی و استدلال' }
  if (MEDICAL_TASK.test(text)) return { id: 'medical', label: 'پزشکی و سلامت' }
  if (LEGAL_TASK.test(text)) return { id: 'legal', label: 'حقوقی' }
  if (FINANCE_TASK.test(text)) return { id: 'finance', label: 'مالی و اقتصادی' }
  if (WRITING_TASK.test(text)) return { id: 'writing', label: 'نوشتن یا ترجمه' }
  return { id: 'general', label: 'عمومی' }
}

export function likelyTextModel(model) {
  if (!model || model.kind !== 'local' || model.remote || typeof model.model !== 'string') return false
  const type = typeof model.type === 'string' ? model.type.toLowerCase() : ''
  return !['embedding', 'embeddings', 'reranker', 'rerank', 'speech', 'audio'].includes(type) && !NON_CHAT_MODEL.test(model.model)
}

function parameterBillions(model) {
  const value = `${model.parameterSize || ''} ${model.model || ''}`
  const match = value.match(/(?:^|[\s\/:_.-])(\d+(?:\.\d+)?)\s*([bm])(?:$|[\s\/:_.-])/i)
  if (!match) return 0
  const result = Number(match[1]) * (match[2].toLowerCase() === 'm' ? 0.001 : 1)
  return Number.isFinite(result) && result > 0 && result < 10000 ? result : 0
}

export function rankLocalModels(task, models) {
  const topic = classifyTask(task)
  const persianText = /[\u0600-\u06ff]/u.test(task || '')
  const candidates = models.filter(likelyTextModel).map(model => {
    const name = `${model.model} ${model.family || ''}`
    const specialties = {
      code: CODE_MODEL.test(name), math: MATH_MODEL.test(name), medical: MEDICAL_MODEL.test(name),
      legal: LEGAL_MODEL.test(name), finance: FINANCE_MODEL.test(name), writing: WRITING_MODEL.test(name),
    }
    const specific = Object.values(specialties).some(Boolean)
    const matched = Boolean(specialties[topic.id])
    const persian = PERSIAN_MODEL.test(name)
    let score = matched ? 100 : specific ? 0 : 20
    if (persianText && persian) score += 35
    const parameters = parameterBillions(model)
    if (parameters) score += Math.min(15, Math.log2(1 + parameters) * 3)
    let reason = 'نام مدل تخصص مشخصی برای موضوع نشان نمی‌دهد؛ رتبه‌بندی تقریبی است.'
    if (matched) reason = `نام مدل نشانهٔ ${topic.label} دارد؛ رتبه‌بندی تقریبی است.`
    else if (persianText && persian) reason = 'نام مدل به فارسی یا چندزبانگی اشاره دارد؛ رتبه‌بندی تقریبی است.'
    else if (!specific) reason = 'نام مدل تخصص محدود دیگری نشان نمی‌دهد؛ رتبه‌بندی تقریبی است.'
    if (matched && persianText && persian) reason += ' نام آن به فارسی یا چندزبانگی نیز اشاره دارد.'
    if (parameters) reason += ` اندازهٔ اسمی حدود ${parameters}B نیز در ترتیب اثر دارد، نه به‌عنوان تضمین کیفیت.`
    return { id: model.id, model: model.model, provider: model.label, score, reason }
  })
  candidates.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id, 'en'))
  return { topic, candidates }
}
