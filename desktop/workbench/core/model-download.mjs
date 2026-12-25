// An intentionally small, fixed list: no model URL or arbitrary identifier is
// accepted from the renderer. The size is informational, not a disk/RAM limit.
export const RECOMMENDED_MODELS = Object.freeze([
  Object.freeze({ id: 'qwen2.5-coder:1.5b', label: 'Qwen2.5 Coder 1.5B', size: 'حدود ۹۸۶ مگابایت',
    description: 'مدل متنی سبک برای شروع برنامه‌نویسی؛ کیفیت، سرعت و سازگاری با دستگاه تضمین نمی‌شود.' }),
])

const MAX_LINE = 16384
const MAX_LINES = 100000

/** Request an explicitly approved, allowlisted download from the local Ollama.
 * Ollama performs the internet download and may keep partial files on cancel.
 */
export async function pullRecommendedModel({ modelId, endpoint, fetcher, signal, onProgress = () => {} }) {
  if (!RECOMMENDED_MODELS.some(item => item.id === modelId)) throw new Error('مدل پیشنهادی معتبر نیست.')
  const timeout = AbortSignal.timeout(30 * 60 * 1000)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response
  try {
    response = await fetcher(`${endpoint}/api/pull`, {
      method: 'POST', redirect: 'error', signal: combined,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: modelId, stream: true }),
    })
  } catch {
    if (signal?.aborted) throw new Error('درخواست دریافت متوقف شد.')
    throw new Error('ارتباط با Ollama برقرار نشد؛ برنامهٔ Ollama را بررسی کنید.')
  }
  if (!response.ok) throw new Error(`Ollama خطای HTTP ${response.status} برگرداند.`)
  if (!response.body) throw new Error('پاسخ دریافت مدل خالی است.')
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let pending = '', success = false, lines = 0
  const parseLine = text => {
    if (!text.trim()) return
    if (text.length > MAX_LINE || ++lines > MAX_LINES) throw new Error('گزارش دریافت بیش از حد مجاز است.')
    let item
    try { item = JSON.parse(text) } catch { throw new Error('گزارش دریافت Ollama معتبر نیست.') }
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('گزارش دریافت Ollama معتبر نیست.')
    if (typeof item.error === 'string' && item.error) throw new Error(`Ollama دریافت را ناموفق گزارش کرد: ${item.error.slice(0, 200)}`)
    if (item.status === 'success') success = true
    const total = Number.isSafeInteger(item.total) && item.total > 0 ? item.total : null
    const completed = total && Number.isSafeInteger(item.completed) && item.completed >= 0 ? Math.min(item.completed, total) : null
    const raw = typeof item.status === 'string' ? item.status.toLowerCase() : ''
    const stage = raw === 'success' ? 'success' : raw.startsWith('pulling') ? 'pulling'
      : raw.includes('verifying') ? 'verifying' : raw.includes('writing') ? 'writing' : 'working'
    onProgress({ stage, total, completed })
  }
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (signal?.aborted) throw new Error('درخواست دریافت متوقف شد.')
      if (done) { pending += decoder.decode(); break }
      pending += decoder.decode(value, { stream: true })
      let index
      while ((index = pending.indexOf('\n')) >= 0) { parseLine(pending.slice(0, index)); pending = pending.slice(index + 1) }
      if (pending.length > MAX_LINE) throw new Error('گزارش دریافت بیش از حد مجاز است.')
    }
    parseLine(pending)
    if (!success) throw new Error('Ollama پایان موفق دریافت را گزارش نکرد.')
  } catch (error) {
    await reader.cancel().catch(() => {})
    if (signal?.aborted) throw new Error('درخواست دریافت متوقف شد.')
    if (timeout.aborted) throw new Error('زمان دریافت مدل به پایان رسید؛ وضعیت Ollama را بررسی کنید.')
    throw error
  } finally { reader.releaseLock() }
}
