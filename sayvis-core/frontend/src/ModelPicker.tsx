import { useState } from 'react'
import { BrainCircuit, RefreshCw } from 'lucide-react'
import { api } from './api'
import type { LocalModelStatus } from './types'
import './model-picker.css'

/** Server-wide selection, shared by voice and every team role. */
export default function ModelPicker({ status, onChanged, disabled = false }: {
  status: LocalModelStatus | null
  onChanged: (status: LocalModelStatus) => void
  disabled?: boolean
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const models = status?.models ?? []
  const selected = models.find(item => item.id === status?.selected_model_id)
  async function refresh() {
    setPending(true); setError('')
    try { onChanged(await api.localModels()) }
    catch (err) { setError(err instanceof Error ? err.message : 'دریافت وضعیت مدل‌ها ناموفق بود.') }
    finally { setPending(false) }
  }
  async function select(id: string) {
    if (!id || id === status?.selected_model_id) return
    setPending(true); setError(''); setNotice('')
    try {
      const result = await api.selectLocalModel(id)
      onChanged(result)
      setNotice('مدل انتخاب شد؛ در اولین پاسخ بارگذاری می‌شود.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تغییر مدل انجام نشد.')
      // Keep the displayed selection in sync if another tab changed it.
      try { onChanged(await api.localModels()) } catch { /* retain the original error */ }
    } finally { setPending(false) }
  }
  return <section className="local-model-picker" aria-label="تنظیم مدل زبانی مشترک">
    <div className="local-model-picker-head"><span><BrainCircuit size={17} /> مدل زبانی مشترک</span>
      <button type="button" onClick={() => void refresh()} disabled={pending} aria-label="به‌روزرسانی مدل‌ها" title="به‌روزرسانی مدل‌ها"><RefreshCw size={15} /></button>
    </div>
    <label>انتخاب مدل<select aria-label="انتخاب مدل زبانی" value={status?.selected_model_id ?? ''} disabled={pending || disabled || !models.length || status?.reason === 'release_failed'} onChange={event => void select(event.target.value)}>
      {!models.length && <option value="">مدلی در سرور تنظیم نشده است</option>}
      {models.map(item => <option key={item.id} value={item.id} disabled={!item.available}>{item.label}{item.available ? '' : ' · آماده نیست'}</option>)}
    </select></label>
    {selected?.description && <p className="local-model-description">{selected.description}</p>}
    <p>انتخاب برای صدا، تیم، بخش محلی کنفرانس و پیشنهاد کد استودیو مشترک است. در هر فرایند فقط یک مدل زبانی نگه داشته می‌شود؛ تغییر هنگام پاسخ یا دور تیم ممکن نیست.</p>
    <p>انتخاب تا راه‌اندازی دوبارهٔ سرور می‌ماند. مدل‌های کوچک ممکن است در فارسی یا محاسبات اشتباه کنند؛ پاسخ‌ها را بررسی کنید.</p>
    {status?.busy && <p className="local-model-busy">مدل در حال استفاده است؛ برای وضعیت تازه، دکمهٔ به‌روزرسانی را بزنید.</p>}
    {status?.reason === 'release_failed' && <p className="local-model-error">آزادسازی مدل قبلی شکست خورده است؛ سرور را دوباره راه‌اندازی کنید.</p>}
    {notice && <p className="local-model-notice" role="status">{notice}</p>}
    {error && <p className="local-model-error" role="alert">{error}</p>}
  </section>
}
