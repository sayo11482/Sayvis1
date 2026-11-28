import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { Memory, MemoryKind, Mission, Priority } from './types'

type ModalProps = { title: string; subtitle: string; onClose: () => void; children: ReactNode }
function Modal({ title, subtitle, onClose, children }: ModalProps) {
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    box.current?.querySelector<HTMLInputElement>('input')?.focus()
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('keydown', key); previous?.focus() }
  }, [onClose])
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="modal" role="dialog" aria-modal="true" aria-labelledby="dialog-title" ref={box}>
      <div className="modal-heading"><div><h2 id="dialog-title">{title}</h2><p>{subtitle}</p></div><button className="icon-button" onClick={onClose} aria-label="بستن"><X size={19} /></button></div>
      {children}
    </section>
  </div>
}

type MissionValues = { title: string; description: string; priority: Priority }
export function MissionDialog({ initial, onClose, onSave }: { initial: Mission | null; onClose: () => void; onSave: (values: MissionValues) => Promise<void> }) {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [priority, setPriority] = useState<Priority>(initial?.priority ?? 'normal')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true)
    try { await onSave({ title: title.trim(), description: description.trim(), priority }); onClose() }
    catch (err) { setError(err instanceof Error ? err.message : 'ذخیره انجام نشد.') }
    finally { setBusy(false) }
  }
  return <Modal title={initial ? 'ویرایش مأموریت' : 'مأموریت جدید'} subtitle="هدفتان را مشخص کنید؛ وضعیت آن را هر زمان می‌توانید تغییر دهید." onClose={onClose}>
    <form className="modal-form" onSubmit={submit}>
      <label>عنوان مأموریت<input value={title} onChange={e => setTitle(e.target.value)} maxLength={120} placeholder="مثلاً طراحی نسخه اول سایویس" required /></label>
      <label>توضیحات <span className="label-hint">اختیاری</span><textarea value={description} onChange={e => setDescription(e.target.value)} rows={4} maxLength={2000} placeholder="این مأموریت قرار است به چه نتیجه‌ای برسد؟" /></label>
      <label>اولویت<select value={priority} onChange={e => setPriority(e.target.value as Priority)}><option value="normal">متوسط</option><option value="high">بالا</option><option value="low">معمولی</option></select></label>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="modal-actions"><button type="submit" className="button button-primary" disabled={busy}>{busy ? 'در حال ذخیره…' : initial ? 'ذخیره تغییرات' : 'ساخت مأموریت'}</button><button type="button" className="button button-quiet" onClick={onClose}>انصراف</button></div>
    </form>
  </Modal>
}

type MemoryValues = { title: string; content: string; kind: MemoryKind }
export function MemoryDialog({ initial, onClose, onSave }: { initial: Memory | null; onClose: () => void; onSave: (values: MemoryValues) => Promise<void> }) {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [content, setContent] = useState(initial?.content ?? '')
  const [kind, setKind] = useState<MemoryKind>(initial?.kind ?? 'note')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true)
    try { await onSave({ title: title.trim(), content: content.trim(), kind }); onClose() }
    catch (err) { setError(err instanceof Error ? err.message : 'ذخیره انجام نشد.') }
    finally { setBusy(false) }
  }
  return <Modal title={initial ? 'ویرایش حافظه' : 'ثبت در حافظه'} subtitle="چیزی را که می‌خواهید به خاطر بسپارید، خودتان ثبت کنید." onClose={onClose}>
    <form className="modal-form" onSubmit={submit}>
      <label>عنوان<input value={title} onChange={e => setTitle(e.target.value)} maxLength={120} placeholder="مثلاً یک ایده یا ترجیح" required /></label>
      <label>متن حافظه<textarea value={content} onChange={e => setContent(e.target.value)} rows={5} maxLength={4000} placeholder="جزئیات را اینجا بنویسید…" required /></label>
      <label>نوع<select value={kind} onChange={e => setKind(e.target.value as MemoryKind)}><option value="note">یادداشت</option><option value="preference">ترجیح</option><option value="fact">واقعیت</option><option value="idea">ایده</option></select></label>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="modal-actions"><button type="submit" className="button button-primary" disabled={busy}>{busy ? 'در حال ذخیره…' : initial ? 'ذخیره تغییرات' : 'افزودن به حافظه'}</button><button type="button" className="button button-quiet" onClick={onClose}>انصراف</button></div>
    </form>
  </Modal>
}
