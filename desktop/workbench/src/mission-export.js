// Explicit user-initiated, plain-text export; no model call or server request.
const jobLabels = { running: 'در حال اجرا', done: 'پاسخ‌ها دریافت شد', needs_review: 'نیاز به بازبینی', error: 'ناموفق', cancelled: 'متوقف شد' }
const stepLabels = { waiting: 'در انتظار', running: 'در حال اجرا', done: 'پاسخ دریافت شد', error: 'ناموفق', cancelled: 'متوقف شد' }

export function formatMission(job) {
  if (!job || typeof job.task !== 'string' || !Array.isArray(job.steps)) throw new Error('مأموریت قابل دریافت نیست.')
  const lines = [
    'SAYVIS — متن مأموریت',
    'این فایل فقط متن دریافت‌شده را دارد؛ ممکن است ناقص یا نادرست باشد و پیشنهادها خودکار اجرا نشده‌اند.',
    `وضعیت: ${jobLabels[job.status] || job.status}`,
    '', 'درخواست:', job.task,
  ]
  for (const [label, value] of [
    ['خطا', job.error], ['هشدار', job.warning], ['هشدار زمینه', job.contextWarning],
    ['هشدار طول پاسخ', job.outputWarning], ['هشدار حافظه', job.memoryWarning],
  ]) if (value) lines.push('', `${label}: ${value}`)
  job.steps.forEach((step, index) => {
    lines.push('', `--- ${index + 1}. ${step.title} · ${stepLabels[step.status] || step.status} ---`)
    if (step.model || job.model) lines.push(`مدل: ${step.model || job.model}${step.provider || job.provider ? ` · ${step.provider || job.provider}` : ''}`)
    if (step.outputLimited) lines.push('هشدار: این پاسخ ممکن است به دلیل محدودیت طول یا پالایش ناتمام باشد.')
    if (step.duplicateOf) lines.push(`هشدار: متن مشابه مرحلهٔ ${step.duplicateOf} شناسایی شد.`)
    if (step.repeatedPhrase || step.repeatedListItems) lines.push('هشدار: احتمال تکرار در این پاسخ شناسایی شد.')
    if (step.truncatedPrevious?.length) lines.push(`هشدار: بخش‌هایی از مراحل ${step.truncatedPrevious.join('، ')} به این مرحله نرسیده است.`)
    lines.push(step.output || '[پاسخی ثبت نشد]')
  })
  // The BOM lets older Windows text editors detect UTF-8 Persian correctly.
  return `\ufeff${lines.join('\n')}\n`
}

export function downloadMission(job) {
  const url = URL.createObjectURL(new Blob([formatMission(job)], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'sayvis-mission.txt'
  document.body.appendChild(link)
  try { link.click() } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
