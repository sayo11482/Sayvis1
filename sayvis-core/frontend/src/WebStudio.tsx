import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Bot, Code2, Download, Eye, FileUp, FolderOpen, Monitor, Play, Plus, Save, ShieldAlert, Square, Trash2 } from 'lucide-react'
import { api } from './api'
import ModelPicker from './ModelPicker'
import type { LocalModelStatus } from './types'
import type { WebProject, WebProjectDraft, WebProjectSummary } from './webStudioTypes'
import './web-studio.css'

const MAX_CHARS = 20_000
const MAX_MODEL_CHARS = 1_800
const labels = { html: 'HTML', css: 'CSS', javascript: 'JavaScript' } as const
type FileName = keyof typeof labels
type Preview = { number: number; interactive: boolean; draft: WebProjectDraft }
type Proposal = { projectId: string; file: FileName; original: string; text: string; raw: string; fenceRemoved: boolean; model: string; warning: string }
const draftOf = (project: WebProject): WebProjectDraft => ({ title: project.title, html: project.html, css: project.css, javascript: project.javascript })
const differs = (project: WebProject | null, draft: WebProjectDraft | null) => Boolean(project && draft &&
  (['title', 'html', 'css', 'javascript'] as const).some(key => project[key] !== draft[key]))
const messageOf = (error: unknown) => error instanceof Error ? error.message : 'درخواست انجام نشد.'
const fa = (value: number) => new Intl.NumberFormat('fa-IR').format(value)

export default function WebStudio({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const [projects, setProjects] = useState<WebProjectSummary[]>([])
  const [project, setProject] = useState<WebProject | null>(null)
  const [draft, setDraft] = useState<WebProjectDraft | null>(null)
  const [newTitle, setNewTitle] = useState('')
  const [file, setFile] = useState<FileName>('html')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [modelStatus, setModelStatus] = useState<LocalModelStatus | null>(null)
  const [instruction, setInstruction] = useState('')
  const [suggesting, setSuggesting] = useState(false)
  const [proposal, setProposal] = useState<Proposal | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const previewNumber = useRef(0)
  const dirty = differs(project, draft)

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const list = await api.webProjects()
        if (!active) return
        setProjects(list)
        if (list[0]) {
          const detail = await api.webProject(list[0].id)
          if (active) { setProject(detail); setDraft(draftOf(detail)) }
        }
      } catch (err) { if (active) setError(messageOf(err)) }
      finally { if (active) setLoading(false) }
    }
    void load()
    // A missing model must not prevent manual editing or preview.
    void api.localModels().then(status => { if (active) setModelStatus(status) }).catch(() => {})
    return () => { active = false }
  }, [])
  useEffect(() => { onDirtyChange(dirty || suggesting) }, [dirty, suggesting, onDirtyChange])
  useEffect(() => () => { onDirtyChange(false) }, [onDirtyChange])
  useEffect(() => {
    if (!dirty && !suggesting) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, suggesting])

  function mayDiscard() {
    return !dirty || window.confirm('تغییرات ذخیره‌نشدهٔ این پروژه کنار گذاشته شوند؟')
  }
  async function refreshList() { setProjects(await api.webProjects()) }
  async function create(event: FormEvent) {
    event.preventDefault()
    if (!newTitle.trim() || !mayDiscard()) return
    setBusy(true); setError(''); setNotice('')
    try {
      const created = await api.createWebProject(newTitle.trim())
      setProject(created); setDraft(draftOf(created)); setNewTitle(''); setPreview(null); setProposal(null); setFile('html')
      setNotice('پروژهٔ نمونه ساخته شد؛ فایل‌های آن متن مجازی هستند، نه فایل‌های سرور.')
      await refreshList().catch(() => setNotice('پروژه ساخته شد، اما فهرست تازه نشد؛ صفحه را بعداً بازخوانی کنید.'))
    } catch (err) { setError(messageOf(err)) } finally { setBusy(false) }
  }
  async function open(id: string) {
    if (id === project?.id || !mayDiscard()) return
    setBusy(true); setError(''); setNotice('')
    try { const item = await api.webProject(id); setProject(item); setDraft(draftOf(item)); setPreview(null); setProposal(null); setFile('html') }
    catch (err) { setError(messageOf(err)) } finally { setBusy(false) }
  }
  async function reloadProject() {
    if (!project || !mayDiscard()) return
    setBusy(true); setError(''); setNotice('')
    try { const item = await api.webProject(project.id); setProject(item); setDraft(draftOf(item)); setPreview(null); setProposal(null); setNotice('نسخهٔ ذخیره‌شده بارگذاری شد.') }
    catch (err) { setError(messageOf(err)) } finally { setBusy(false) }
  }
  async function save() {
    if (!project || !draft || !draft.title.trim()) return
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await api.saveWebProject(project.id, { ...draft, title: draft.title.trim() }, project.revision)
      setProject(result); setDraft(draftOf(result)); setNotice('تغییرات در پایگاه‌دادهٔ این نصب ذخیره شد.')
      await refreshList().catch(() => setNotice('تغییرات ذخیره شد، اما فهرست پروژه‌ها تازه نشد.'))
    } catch (err) { setError(`${messageOf(err)} متن ویرایش‌نشده در همین صفحه حفظ شده است.`) }
    finally { setBusy(false) }
  }
  async function remove() {
    if (!project || !window.confirm('پروژهٔ ذخیره‌شده حذف شود؟ نسخه‌های پشتیبان و داده‌های WAL ممکن است باقی بمانند و حذف امن دیسک تضمین نمی‌شود.')) return
    if (!mayDiscard()) return
    setBusy(true); setError(''); setNotice('')
    try {
      await api.deleteWebProject(project.id, project.revision)
      setProject(null); setDraft(null); setPreview(null); setProposal(null); setNotice('پروژه حذف شد.')
      await refreshList().catch(() => setNotice('پروژه حذف شد، اما فهرست تازه نشد.'))
    } catch (err) { setError(messageOf(err)) } finally { setBusy(false) }
  }
  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const selected = input.files?.[0]
    input.value = ''
    if (!selected || !draft) return
    if (selected.size > MAX_CHARS * 4) { setError('فایل از سقف مجاز بزرگ‌تر است.'); return }
    // Prevent switching projects while asynchronous File.text() is in flight.
    setBusy(true)
    try {
      const content = await selected.text()
      if (content.length > MAX_CHARS) { setError('هر فایل حداکثر ۲۰٬۰۰۰ نویسه می‌پذیرد.'); return }
      setDraft(current => current ? { ...current, [file]: content } : current)
      setError(''); setNotice(`فایل ${labels[file]} در ویرایشگر وارد شد؛ برای ثبت در سرور «ذخیره» را بزنید.`)
    } catch { setError('خواندن فایل در مرورگر ناموفق بود.') }
    finally { setBusy(false) }
  }
  async function requestSuggestion() {
    if (!project || !draft || !modelStatus?.selected_model_id || !instruction.trim() || draft[file].length > MAX_MODEL_CHARS) return
    const snapshot = { projectId: project.id, file, original: draft[file] }
    setSuggesting(true); setError(''); setNotice(''); setProposal(null)
    try {
      const result = await api.suggestWebFile({ file: snapshot.file, source: snapshot.original,
        instruction: instruction.trim(), model_id: modelStatus.selected_model_id })
      setProposal({ ...snapshot, text: result.suggestion, raw: result.raw_suggestion,
        fenceRemoved: result.fence_removed, model: result.model_label, warning: result.warning })
      setNotice('پیشنهاد فقط برای بازبینی آماده است؛ هیچ فایلی تغییر یا ذخیره نشده است.')
    } catch (err) { setError(messageOf(err)) }
    finally { setSuggesting(false) }
  }
  function applyProposal() {
    if (!proposal || !project || !draft || !proposal.text.trim()) return
    if (proposal.projectId !== project.id || draft[proposal.file] !== proposal.original) {
      setError('فایل از زمان درخواست تغییر کرده است؛ برای جلوگیری از بازنویسی، پیشنهاد تازه بگیرید یا متن را دستی کپی کنید.')
      return
    }
    if (!window.confirm(`متن بازبینی‌شده جای کل فایل ${labels[proposal.file]} را بگیرد؟ هنوز ذخیره یا اجرا نمی‌شود.`)) return
    setDraft({ ...draft, [proposal.file]: proposal.text }); setFile(proposal.file); setProposal(null); setError('')
    setNotice('پیشنهاد در ویرایشگر قرار گرفت؛ پیش از ذخیره و اجرای اختیاری، آن را بررسی کنید.')
  }
  function runPreview(interactive: boolean) {
    if (!draft) return
    if (interactive && !window.confirm('JavaScript و رویدادهای درون HTML در مرورگر شما اجرا می‌شوند. این قاب به نشست و فایل‌های SAYVIS دسترسی مستقیم ندارد، اما محصورسازی کامل شبکه یا منابع نیست؛ کد ناشناس ممکن است مرورگر را متوقف کند یا با تغییر آدرس قاب به شبکه درخواست بفرستد. فقط کد قابل‌اعتماد و بدون اطلاعات حساس را اجرا کنید. ادامه می‌دهید؟')) return
    setPreview({ number: ++previewNumber.current, interactive, draft: { ...draft } })
    setNotice(interactive ? 'پیش‌نمایش تعاملی فقط با تأیید شما در مرورگر آغاز شد.' : 'پیش‌نمایش بدون اجرای JavaScript آماده می‌شود.')
    setError('')
  }
  function frameLoaded(frame: HTMLIFrameElement, snapshot: Preview) {
    if (frame.dataset.sent === 'yes') {
      // A navigation after the initial shell is not sent the source again.
      setPreview(current => current?.number === snapshot.number ? null : current)
      setNotice('قاب پیش‌نمایش تغییر مسیر داد و بسته شد؛ ممکن است درخواست شبکه قبلاً ارسال شده باشد.')
      return
    }
    frame.dataset.sent = 'yes'
    frame.contentWindow?.postMessage({ type: 'sayvis-web-preview-v1', html: snapshot.draft.html,
      css: snapshot.draft.css, javascript: snapshot.draft.javascript }, '*')
  }
  function download() {
    if (!draft || !window.confirm('فایل خروجی هنگام باز شدن خارج از SAYVIS می‌تواند JavaScript اجرا کند یا به شبکه متصل شود. فقط در صورت اعتماد به محتوا آن را اجرا یا منتشر کنید. دانلود شود؟')) return
    const css = draft.css.replace(/<\/style/gi, '<\\/style')
    const javascript = draft.javascript.replace(/<\/script/gi, '<\\/script')
    const content = `<!doctype html>\n<html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Web project</title><style>\n${css}\n</style></head><body>\n${draft.html}\n<script>\n${javascript}\n</script></body></html>`
    const url = URL.createObjectURL(new Blob([content], { type: 'text/html;charset=utf-8' }))
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'sayvis-web-project.html'
    document.body.appendChild(anchor); anchor.click(); anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setNotice('فایل مستقل در مرورگر دانلود شد؛ انتشار یا ذخیره در مخزن انجام نشد.')
  }

  return <div className="studio-workspace">
    <div className="page-intro"><div><div className="eyebrow"><span className="mini-dot" /> WEB STUDIO</div><h1>استودیوی ساخت وب</h1><p>یک صفحهٔ وب بسازید، سه فایل متنی را ویرایش کنید و پیش از دانلود نتیجه را ببینید.</p></div><span className="studio-heading-icon"><Code2 size={24} /></span></div>
    <div className="studio-safety"><ShieldAlert size={18} /><p><strong>محدودهٔ فعلی:</strong> پروژه‌ها متن‌های مجازی در SQLite خوانا هستند؛ دسترسی به فایل‌های سرور، مخزن GitHub، نصب بسته و اجرای دستور وجود ندارد. پیش‌نمایش فقط در قاب مرورگر است و sandbox کامل شبکه یا منابع نیست. از داده و کد حساس یا ناشناس استفاده نکنید.</p></div>
    {error && <div className="form-error studio-alert" role="alert">{error}</div>}
    {notice && <div className="studio-notice" role="status">{notice}</div>}
    {loading ? <div className="studio-loading">در حال دریافت پروژه‌ها…</div> : <div className="studio-layout">
      <aside className="studio-sidebar panel"><div className="studio-section-title"><div><span>YOUR PROJECTS</span><h2>پروژه‌های من</h2></div><FolderOpen size={18} /></div>
        <form className="studio-create" onSubmit={create}><label htmlFor="studio-new-title">نام پروژهٔ تازه</label><input id="studio-new-title" value={newTitle} onChange={event => setNewTitle(event.target.value)} maxLength={80} placeholder="مثلاً صفحهٔ معرفی" disabled={busy || suggesting} /><button type="submit" className="button button-primary" disabled={busy || suggesting || !newTitle.trim()}><Plus size={15} /> ساخت پروژه</button></form>
        <div className="studio-project-list" aria-label="فهرست پروژه‌ها">{projects.map(item => <button type="button" key={item.id} className={project?.id === item.id ? 'selected' : ''} disabled={busy || suggesting} onClick={() => void open(item.id)}><span><Code2 size={15} /> <strong>{item.title}</strong></span><small>نسخهٔ {fa(item.revision)}</small></button>)}</div>
        {!projects.length && <p className="studio-muted">هنوز پروژه‌ای ندارید. با ساخت پروژه، یک نمونهٔ قابل ویرایش آماده می‌شود.</p>}
      </aside>
      <div className="studio-main">
        {!project || !draft ? <div className="panel studio-empty"><span><Code2 size={25} /></span><h2>از یک ایده شروع کنید</h2><p>یک پروژهٔ تازه بسازید؛ سپس HTML، CSS و JavaScript را در همین صفحه تغییر دهید.</p></div> : <>
          <section className="panel studio-editor"><div className="studio-editor-head"><div><span>PROJECT EDITOR</span><label htmlFor="studio-project-title">نام پروژه</label><input id="studio-project-title" value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} maxLength={80} disabled={busy} /></div><div className="studio-editor-actions"><span className={`studio-save-state ${dirty ? 'dirty' : ''}`}>{dirty ? 'ذخیره‌نشده' : `ذخیره‌شده · نسخهٔ ${fa(project.revision)}`}</span><button type="button" className="button button-primary" onClick={() => void save()} disabled={busy || !dirty || !draft.title.trim()}><Save size={15} /> ذخیره</button></div></div>
            <div className="studio-tabs" role="tablist" aria-label="فایل‌های پروژه">{(Object.keys(labels) as FileName[]).map(key => <button key={key} role="tab" type="button" aria-selected={file === key} onClick={() => setFile(key)}>{labels[key]}</button>)}</div>
            <div className="studio-code-meta"><span dir="ltr">{file === 'javascript' ? 'script.js' : `index.${file}`}</span><span>{fa(draft[file].length)} / {fa(MAX_CHARS)} نویسه</span></div>
            <textarea className="studio-code" aria-label={`ویرایش ${labels[file]}`} value={draft[file]} onChange={event => setDraft({ ...draft, [file]: event.target.value })} maxLength={MAX_CHARS} spellCheck={false} dir="ltr" disabled={busy} />
            <div className="studio-editor-footer"><label className="studio-file-button"><FileUp size={15} /> ورود فایل {labels[file]}<input type="file" accept={file === 'html' ? '.html,.htm,text/html' : file === 'css' ? '.css,text/css' : '.js,.mjs,text/javascript'} onChange={event => void importFile(event)} disabled={busy} /></label><div><button type="button" className="studio-quiet" onClick={() => void reloadProject()} disabled={busy || suggesting}>بارگذاری نسخهٔ ذخیره‌شده</button><button type="button" className="studio-quiet danger" onClick={() => void remove()} disabled={busy || suggesting}><Trash2 size={14} /> حذف پروژه</button></div></div>
            <p className="studio-help">برگهٔ HTML برای محتوای body است؛ CSS و کد را در برگه‌های جدا قرار دهید. فایل واردشده فقط پس از ذخیره به سرور می‌رود. در پیش‌نمایش، تگ‌های script داخل HTML اجرا نمی‌شوند.</p>
          </section>
          <section className="panel studio-assistant"><div className="studio-section-title"><div><span>LOCAL CODE ASSIST</span><h2>پیشنهاد کد با مدل محلی</h2></div><Bot size={19} /></div>
            <p className="studio-help">فقط متن فایل انتخاب‌شده و درخواست زیر به مدل روی همین سرور فرستاده می‌شود، نه به Arena یا سرویس ابری. مدل به فایل‌ها و ابزارهای سرور دسترسی ندارد و ممکن است کد نادرست یا ناقص بدهد. پردازش در حال انجام پس از خروج از صفحه ممکن است تا پایان ادامه یابد.</p>
            <ModelPicker status={modelStatus} onChanged={setModelStatus} disabled={busy || suggesting} />
            <label className="studio-assistant-label" htmlFor="studio-instruction">برای فایل {labels[file]} چه تغییری می‌خواهید؟</label>
            <textarea id="studio-instruction" className="studio-instruction" value={instruction} onChange={event => setInstruction(event.target.value)} maxLength={400} placeholder="مثلاً عنوان صفحه را کوتاه‌تر کن و یک زیرعنوان اضافه کن." disabled={suggesting} />
            <div className="studio-assistant-actions"><span>فایل انتخاب‌شده: {fa(draft[file].length)} / {fa(MAX_MODEL_CHARS)} نویسه برای مدل</span><button type="button" className="studio-outline accent" onClick={() => void requestSuggestion()} disabled={busy || suggesting || !instruction.trim() || !modelStatus?.available || !modelStatus.selected_model_id || draft[file].length > MAX_MODEL_CHARS}><Bot size={15} /> {suggesting ? 'در حال تولید محلی…' : 'ارسال همین فایل به مدل محلی'}</button></div>
            {draft[file].length > MAX_MODEL_CHARS && <p className="studio-help">فایل برای ظرفیت این مدل بزرگ است؛ درخواست قطعه‌ای را جداگانه و دستی انجام دهید.</p>}
            {!modelStatus?.available && <p className="studio-help">برای پیشنهاد کد، یک مدل محلی آماده از انتخابگر بالا لازم است؛ ویرایش دستی و پیش‌نمایش همچنان کار می‌کنند.</p>}
            {proposal && <div className="studio-proposal"><h3>بازبینی پیشنهاد {labels[proposal.file]} · {proposal.model}</h3><p>{proposal.warning} خروجی ممکن است شامل توضیح یا علامت Markdown باشد؛ پیش از جایگزینی اصلاحش کنید.</p>{proposal.fenceRemoved && <details className="studio-raw-output"><summary>قالب Markdown یک بلوک کامل برداشته شد؛ نمایش خروجی خام مدل</summary><pre dir="ltr">{proposal.raw}</pre></details>}<div className="studio-compare"><label>فایل فرستاده‌شده<textarea aria-label="فایل اصلی فرستاده‌شده" readOnly value={proposal.original} dir="ltr" /></label><label>پیشنهاد قابل ویرایش<textarea aria-label="پیشنهاد کد قابل ویرایش" value={proposal.text} maxLength={MAX_CHARS} dir="ltr" onChange={event => setProposal({ ...proposal, text: event.target.value })} /></label></div><div className="studio-proposal-actions"><button type="button" className="studio-outline accent" onClick={applyProposal} disabled={!proposal.text.trim()}>جایگزینی فایل پس از بازبینی</button><button type="button" className="studio-outline" onClick={() => setProposal(null)}>رد پیشنهاد</button></div></div>}
          </section>
          <section className="panel studio-preview"><div className="studio-preview-head"><div><span>BROWSER PREVIEW</span><h2><Monitor size={17} /> پیش‌نمایش مرورگر</h2><p>تصویر متن لحظهٔ کلیک نمایش داده می‌شود؛ برای ویرایش تازه دوباره پیش‌نمایش را باز کنید. اجرای JavaScript اختیاری و نیازمند تأیید جداگانه است.</p></div><div className="studio-preview-actions"><button type="button" className="studio-outline" onClick={() => runPreview(false)}><Eye size={15} /> بدون JavaScript</button><button type="button" className="studio-outline accent" onClick={() => runPreview(true)}><Play size={15} /> اجرای تعاملی</button><button type="button" className="studio-outline" onClick={download}><Download size={15} /> دانلود HTML</button></div></div>
            {preview ? <><div className="studio-preview-bar"><span>{preview.interactive ? 'جاوااسکریپت با تأیید شما فعال است' : 'حالت بدون JavaScript'}</span><button type="button" onClick={() => setPreview(null)}><Square size={13} /> بستن پیش‌نمایش</button></div><iframe key={preview.number} className="studio-frame" title="پیش‌نمایش پروژهٔ وب" sandbox="allow-scripts" referrerPolicy="no-referrer" src={`/studio-preview/${preview.interactive ? 'interactive' : 'static'}`} onLoad={event => frameLoaded(event.currentTarget, preview)} /></> : <div className="studio-preview-empty"><Monitor size={24} /><strong>پیش‌نمایش هنوز باز نشده است</strong><p>پس از ویرایش، یکی از حالت‌های بالا را انتخاب کنید.</p></div>}
          </section>
        </>}
      </div>
    </div>}
  </div>
}
