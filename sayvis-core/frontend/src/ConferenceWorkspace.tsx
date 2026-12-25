import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Button as AstryxButton } from '@astryxdesign/core/Button'
import {
  ArrowLeft, BookOpen, Bot, BrainCircuit, Check, CircleHelp, ClipboardCopy, Cloud, Code2, ExternalLink,
  FileText, GitBranch, History, ListChecks, LoaderCircle, LockKeyhole, MessageSquarePlus, Plus, RefreshCw,
  Send, ShieldAlert, Smartphone, Sparkles, Square, Trash2, UsersRound, X,
} from 'lucide-react'
import { api } from './api'
import ModelPicker from './ModelPicker'
import { memoryAttribution } from './memoryAttribution'
import type { LocalModelStatus, Memory } from './types'
import type { ArenaAnswerSnapshot, ConferenceAnswer, ConferenceCategory, ConferenceProject, ConferenceProvider, ConferenceProviderId, ConferenceSession } from './conferenceTypes'
import './conference.css'

const fa = (value: number) => new Intl.NumberFormat('fa-IR').format(value)
const errorText = (error: unknown) => error instanceof Error ? error.message : 'درخواست انجام نشد.'
const active = (session: ConferenceSession | null) => Boolean(session && ['queued', 'running', 'summarizing'].includes(session.status))
// Keep the persisted `decision` category identifier for old sessions.
const categoryLabels: Record<ConferenceCategory, string> = { persian: 'فارسی و تحلیل متن', code: 'برنامه‌نویسی', decision: 'تصمیم‌گیری' }
const statusLabels: Record<ConferenceSession['status'], string> = {
  queued: 'در صف', running: 'در حال بررسی', summarizing: 'در حال جمع‌بندی', completed: 'پایان‌یافته',
  partial: 'پاسخ ناقص', failed: 'ناموفق', cancelled: 'متوقف‌شده', interrupted: 'قطع‌شده',
}
const displayStatus = (session: ConferenceSession) => session.status === 'completed' && (session.answers?.length === 0 || session.answer_count === 0) ? 'آماده برای ورود دستی' : statusLabels[session.status]
const sourceLabels: Record<ConferenceAnswer['source_kind'], string> = {
  local: 'تولید محلی', cloud: 'پاسخ API', agent: 'ایجنت جداگانه', manual: 'ورودی دستی، منبع تأییدنشده',
}
const dateLabel = (value: string) => {
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? '—' : new Intl.DateTimeFormat('fa-IR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date)
}

type Draft = { sourceId: string; sourceLabel: string; title: string; content: string }

function ProviderCard({ provider, category, checked, onToggle }: { provider: ConferenceProvider; category: ConferenceCategory; checked: boolean; onToggle: () => void }) {
  const Icon = provider.kind === 'local' ? BrainCircuit : provider.kind === 'agent' ? Bot : Cloud
  const unavailable = provider.reason === 'disabled_in_demo' ? 'در پیش‌نمایش ناامن غیرفعال' : provider.kind === 'local' ? 'مدل یا موتور محلی آماده نیست' : 'هنوز روی سرور تنظیم نشده'
  return <label className={`conference-provider ${checked ? 'selected' : ''} ${provider.configured ? '' : 'unavailable'}`}>
    <input type="checkbox" checked={checked} disabled={!provider.configured} onChange={onToggle} aria-label={`انتخاب ${provider.label}`} />
    <span className={`conference-provider-icon ${provider.kind}`}><Icon size={19} /></span>
    <span className="conference-provider-copy"><strong dir="auto">{provider.label}</strong><small>{provider.assignments[category]}</small>
      <em>{provider.configured ? provider.kind === 'local' ? 'فایل و موتور آماده؛ کیفیت نیازمند بررسی' : 'تنظیم‌شده؛ اتصال آزمایش نشده' : unavailable}</em>
      <small>سقف ورودی برنامه: {fa(provider.input_bytes)} بایت</small>
      {provider.model && <small className="conference-model-name" dir="ltr">{provider.model}</small>}
    </span><span className="conference-check">{checked && <Check size={13} />}</span>
  </label>
}

function ProjectDirectory({ projects }: { projects: ConferenceProject[] }) {
  return <details className="conference-projects"><summary><span><GitBranch size={18} /><strong>ایجنت‌های متن‌باز بررسی‌شده</strong><small>مقایسهٔ پروژه‌ها و وضعیت اتصال واقعی</small></span><span className="conference-details-plus">+</span></summary>
    <div className="conference-project-intro">کدهای زیر خودکار دانلود یا اجرا نشده‌اند. متن‌باز بودن به‌معنی رایگان بودن مدل متصل، امن بودن تنظیمات، یا فعال بودن یک اتصال نیست.</div>
    <div className="conference-project-grid">{projects.map(project => <article className="conference-project" key={project.id}>
      <div><strong dir="ltr">{project.name}</strong><span dir="ltr">{project.license}</span></div><p>{project.description}</p><small>{project.integration}</small>
      <a href={project.url} target="_blank" rel="noreferrer">پروژه در GitHub <ExternalLink size={13} /></a>
    </article>)}</div>
    <p className="conference-project-note">MuseBot یک پروژهٔ مستقل است و با Muse متا یکی نیست. مجوز و امنیت هر نصب و هر ابزار جانبی باید جداگانه بررسی شود.</p>
  </details>
}

function MausPhoneGuide() {
  return <details className="maus-phone-guide">
    <summary><span className="maus-phone-icon"><Smartphone size={18} /></span><span><strong>OpenMausBot روی گوشی من</strong><small>راهنمای شروع · Android 11 یا جدیدتر</small></span><span className="conference-details-plus">+</span></summary>
    <div className="maus-phone-body">
      <p><strong>پیشنهاد:</strong> تا وقتی اتصال مستقیم امن روی همین گوشی آزموده نشده، OpenMausBot را جداگانه اجرا کنید و نتیجه را دستی به این میز بیاورید. گزینهٔ کنفرانس، نصب‌کننده یا کنترل‌کنندهٔ گوشی نیست.</p>
      <ol>
        <li><strong>آماده‌سازی:</strong> از صفحهٔ رسمی Termux نسخهٔ F-Droid یا GitHub را روی گوشی نصب کنید. اگر قبلاً Termux دارید، پیش از تغییر منبع پشتیبان بگیرید؛ حذف آن داده‌هایش را پاک می‌کند و نسخه‌های منابع مختلف سازگار نیستند.</li>
        <li><strong>بررسی Node:</strong> دستورهای زیر در Termux بسته دریافت و به‌روزرسانی می‌کنند. اگر نسخهٔ نمایش‌داده‌شده کمتر از ۲۴ بود، ادامه ندهید.
          <pre dir="ltr" tabIndex={0}><code>{'pkg update\npkg install nodejs-lts\nnode --version'}</code></pre></li>
        <li><strong>نصب آزمایشی:</strong> این دستور نسخهٔ مشخصی از OpenMausBot را از npm دریافت می‌کند. نصب با Node 24 در Linux آزموده شده؛ اجرا روی Android/Termux هنوز آزموده نشده و ممکن است شکست بخورد. این بسته ممیزی امنیتی نشده است.
          <pre dir="ltr" tabIndex={0}><code>npm install -g --ignore-scripts openmausbot@0.1.78</code></pre></li>
        <li><strong>اجرای محلی:</strong> اگر نصب موفق شد، ابتدا هر سرور قبلی OpenMausBot را متوقف کنید، دستور زیر را بزنید و Termux را باز نگه دارید. تنظیم اولیه ممکن است مدل یا حساب بخواهد؛ نصب‌های اختیاری و هزینه‌ها را جداگانه بررسی کنید. اگر آدرس محلی نمایش داده شد، همان را در مرورگر گوشی باز کنید. برای توقف از Ctrl+C استفاده کنید.
          <pre dir="ltr" tabIndex={0}><code>openmausbot --local --no-pair --no-open</code></pre></li>
        <li><strong>انتقال نتیجه:</strong> در این کنفرانس تیک مدل محلی و هر شرکت‌کنندهٔ دیگر را بردارید و «ساخت جلسهٔ دستی» را بزنید. سپس «افزودن پاسخ دستی» و منبع OpenMausBot را انتخاب و متن پاسخ را وارد کنید؛ منشأ آن خودکار تأیید نمی‌شود.</li>
      </ol>
      <div className="maus-phone-warning"><ShieldAlert size={17} /><p><strong>کنترل صفحه هنوز وصل نیست.</strong> Mobilerun/Portal ابزار جداگانه‌ای است و به Accessibility و تنظیم امن نیاز دارد؛ به اطلاعات و اعمال صفحه دسترسی گسترده می‌دهد. آن را خودکار نصب یا فعال نکرده‌ایم. از اطلاعات حساس و عملیات مالی بدون بازبینی انسانی استفاده نکنید.</p></div>
      <p>اتصال API خود OpenMausBot فقط گفت‌وگوست، نه کنترل صفحه. مدل ابری ممکن است هزینه داشته باشد و داده را به بیرون بفرستد؛ کلید API در تنظیمات آن برنامه خوانا ذخیره می‌شود. حتی سرویس محلی ممکن است برای برنامه‌های دیگر همان گوشی قابل دسترس باشد؛ از دادهٔ حساس استفاده نکنید. پیش‌نمایش میزبان جداگانه‌ای دارد و «محلی» بودن آن به‌معنی اجرا روی گوشی شما نیست.</p>
      <div className="maus-phone-links"><a href="https://github.com/termux/termux-app#installation" target="_blank" rel="noreferrer">نصب رسمی Termux <ExternalLink size={13} /></a><a href="https://github.com/milind-soni/OpenMausBot" target="_blank" rel="noreferrer">راهنمای OpenMausBot <ExternalLink size={13} /></a><a href="https://github.com/droidrun/mobilerun-portal" target="_blank" rel="noreferrer">دربارهٔ Portal <ExternalLink size={13} /></a></div>
    </div>
  </details>
}

function AnswerCard({ answer, selected, onToggle, onRemember }: { answer: ConferenceAnswer; selected: boolean; onToggle: () => void; onRemember: () => void }) {
  const done = answer.status === 'success'
  return <article className="conference-answer">
    <div className="conference-answer-head"><div className="conference-answer-source"><span className={`conference-answer-icon ${answer.source_kind}`}><Bot size={17} /></span>
      <div><strong dir="auto">{answer.source_label}</strong><small>{sourceLabels[answer.source_kind]}{answer.model_label ? ` · ${answer.model_label}` : ''}</small></div></div>
      <span className={`conference-answer-status ${answer.status}`}>{answer.status === 'success' ? 'پاسخ دریافت شد' : answer.status === 'running' ? 'در حال پاسخ' : answer.status === 'pending' ? 'در صف' : answer.status === 'cancelled' ? 'متوقف' : 'ناموفق'}</span></div>
    {answer.content && <p className="conference-answer-text" dir="auto">{answer.content}</p>}
    {answer.error && <p className="conference-answer-warning">{answer.error}</p>}
    {done && <div className="conference-answer-actions"><label><input type="checkbox" checked={selected} onChange={onToggle} /> انتخاب برای جمع‌بندی</label>
      <button type="button" onClick={onRemember}><Plus size={14} /> بازبینی برای حافظه</button>
      {typeof answer.usage?.input_tokens === 'number' && <small>ورودی گزارش‌شده: {fa(answer.usage.input_tokens)} توکن</small>}
    </div>}
  </article>
}

export default function ConferenceWorkspace({ memories, onMemoryChanged }: { memories: Memory[]; onMemoryChanged: () => void }) {
  const [providers, setProviders] = useState<ConferenceProvider[]>([])
  const [projects, setProjects] = useState<ConferenceProject[]>([])
  const [localStatus, setLocalStatus] = useState<LocalModelStatus | null>(null)
  const [history, setHistory] = useState<ConferenceSession[]>([])
  const [session, setSession] = useState<ConferenceSession | null>(null)
  const [question, setQuestion] = useState('')
  const [category, setCategory] = useState<ConferenceCategory>('persian')
  const [selected, setSelected] = useState<ConferenceProviderId[]>([])
  const [selectedMemories, setSelectedMemories] = useState<string[]>([])
  const [externalConsentScope, setExternalConsentScope] = useState<string | null>(null)
  const [agentConsentScope, setAgentConsentScope] = useState<string | null>(null)
  const [selectedAnswers, setSelectedAnswers] = useState<string[]>([])
  const [showArenaReview, setShowArenaReview] = useState(false)
  const [arenaConsentScope, setArenaConsentScope] = useState<string | null>(null)
  const [showImport, setShowImport] = useState(false)
  const [importSource, setImportSource] = useState('OpenMausBot')
  const [customSource, setCustomSource] = useState('')
  const [importModel, setImportModel] = useState('')
  const [importContent, setImportContent] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const initialized = useRef<string | null>(null)

  const refreshHistory = useCallback(async () => { setHistory(await api.conferenceSessions()) }, [])
  const refreshCatalog = useCallback(async () => {
    const data = await api.conferenceProviders()
    setProviders(data.providers); setProjects(data.projects)
    setSelected(previous => previous.filter(id => data.providers.some(item => item.id === id && item.configured)))
    setExternalConsentScope(null); setAgentConsentScope(null)
    return data
  }, [])
  useEffect(() => {
    let alive = true
    async function load() {
      try {
        const [catalog, sessions, model] = await Promise.all([api.conferenceProviders(), api.conferenceSessions(), api.localModels()])
        if (!alive) return
        setProviders(catalog.providers); setProjects(catalog.projects); setHistory(sessions); setLocalStatus(model)
        setSelected(catalog.providers.some(item => item.id === 'local' && item.configured) ? ['local'] : [])
        if (sessions[0]) {
          const detail = await api.conferenceSession(sessions[0].id)
          if (alive) setSession(detail)
        }
      } catch (err) { if (alive) setError(errorText(err)) }
      finally { if (alive) setLoading(false) }
    }
    void load()
    return () => { alive = false }
  }, [])
  useEffect(() => {
    if (!session || !active(session)) return
    const id = session.id
    let alive = true
    const timer = window.setInterval(() => {
      void api.conferenceSession(id).then(data => {
        if (!alive) return
        setSession(previous => previous?.id === id ? data : previous)
        if (!active(data)) void refreshHistory().catch(() => {})
      }).catch(err => { if (alive) setError(errorText(err)) })
    }, 1500)
    return () => { alive = false; window.clearInterval(timer) }
  }, [session?.id, session?.status, refreshHistory])
  useEffect(() => {
    if (!session || active(session) || initialized.current === session.id) return
    setSelectedAnswers((session.answers ?? []).filter(item => item.status === 'success').slice(0, 5).map(item => item.id))
    initialized.current = session.id
  }, [session])
  // An active run can be viewed in another history item or another tab. The
  // database enforces the invariant; this refresh keeps the controls honest.
  const historyRunning = history.some(active)
  const running = active(session)
  useEffect(() => {
    if (!historyRunning || running) return
    const timer = window.setInterval(() => { void refreshHistory().catch(err => setError(errorText(err))) }, 2000)
    return () => window.clearInterval(timer)
  }, [historyRunning, running, refreshHistory])

  const external = providers.filter(item => selected.includes(item.id) && item.kind !== 'local')
  const hasAgent = selected.includes('openmaus')
  const selectedMemoryRecords = selectedMemories.map(id => memories.find(memory => memory.id === id))
  const selectedMemoriesComplete = selectedMemoryRecords.every((memory): memory is Memory => !!memory && !!memory.revision)
  // Consent belongs to these exact visible contents and destinations, not to a
  // boolean that can survive an asynchronous memory refresh from another tab.
  const consentScope = JSON.stringify([question, category, selected, selectedMemories.map((id, index) => {
    const memory = selectedMemoryRecords[index]
    return memory ? [id, memory.revision, memory.title, memory.content, memory.source] : [id, null]
  })])
  const externalConsent = externalConsentScope === consentScope && selectedMemoriesComplete
  const agentConsent = agentConsentScope === consentScope && selectedMemoriesComplete
  const anyRunning = running || historyRunning
  const arenaProvider = providers.find(item => item.id === 'arena')
  const arenaAnswers: ArenaAnswerSnapshot[] = selectedAnswers.flatMap(id => {
    const answer = session?.answers?.find(item => item.id === id && item.status === 'success')
    return answer ? [{ id: answer.id, source_label: answer.source_label, source_kind: answer.source_kind, model_label: answer.model_label, content: answer.content }] : []
  })
  const arenaScope = JSON.stringify([session?.id, session?.question, arenaProvider?.model, arenaAnswers])
  const arenaApproved = arenaConsentScope === arenaScope && Boolean(arenaProvider?.model) && arenaAnswers.length > 0 && arenaAnswers.length === selectedAnswers.length
  // Once the reviewed content changes, a later return to the previous value is
  // not an implicit new approval. A fresh checkbox action is required.
  useEffect(() => { setArenaConsentScope(null); setShowArenaReview(false) }, [arenaScope])
  function invalidateConsent() { setExternalConsentScope(null); setAgentConsentScope(null) }
  async function retryInitial() {
    setLoading(true); setError('')
    try {
      const [catalog, sessions, model] = await Promise.all([api.conferenceProviders(), api.conferenceSessions(), api.localModels()])
      setProviders(catalog.providers); setProjects(catalog.projects); setHistory(sessions); setLocalStatus(model)
      setSelected(catalog.providers.some(item => item.id === 'local' && item.configured) ? ['local'] : [])
      if (sessions[0]) setSession(await api.conferenceSession(sessions[0].id))
    } catch (err) { setError(errorText(err)) } finally { setLoading(false) }
  }
  function toggleProvider(id: ConferenceProviderId) {
    invalidateConsent()
    setSelected(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id])
  }
  function toggleMemory(id: string) {
    invalidateConsent()
    setSelectedMemories(previous => previous.includes(id) ? previous.filter(item => item !== id) : previous.length < 3 ? [...previous, id] : previous)
  }
  function toggleAnswer(id: string) {
    setSelectedAnswers(previous => previous.includes(id) ? previous.filter(item => item !== id) : previous.length < 5 ? [...previous, id] : previous)
  }
  async function create(event: FormEvent) {
    event.preventDefault(); setError(''); setNotice('')
    if (!selectedMemoriesComplete) { invalidateConsent(); setError('یکی از حافظه‌های انتخاب‌شده در دسترس نیست؛ حافظه‌ها را تازه کنید.'); return }
    if (external.length && !externalConsent) { setError('برای ارسال این نوبت به سرویس‌های بیرونی، تأیید لازم است.'); return }
    if (hasAgent && !agentConsent) { setError('خطرها و مجوزهای ایجنت بیرونی را جداگانه تأیید کنید.'); return }
    const memoryRevisions = Object.fromEntries(selectedMemoryRecords.filter((memory): memory is Memory => !!memory).map(memory => [memory.id, memory.revision]))
    setBusy(true)
    try {
      const result = await api.startConference({ question: question.trim(), category, providers: selected, memory_ids: selectedMemories, memory_revisions: memoryRevisions, external_consent: externalConsent, agent_consent: agentConsent })
      initialized.current = null; setSession(result); setShowImport(false); setDraft(null); setSelectedAnswers([]); invalidateConsent()
      setNotice(selected.length ? 'جلسه شروع شد. پاسخ‌ها جداگانه و با منبع نمایش داده می‌شوند.' : 'جلسهٔ دستی ساخته شد؛ هیچ سرویسی فراخوانی نشد. پاسخ‌ها را خودتان اضافه کنید.')
      await refreshHistory().catch(() => {})
    } catch (err) {
      invalidateConsent()
      if (selectedMemories.length) onMemoryChanged()
      setError(errorText(err))
    } finally { setBusy(false) }
  }
  async function openSession(id: string) {
    setError(''); setNotice(''); setBusy(true)
    try { const detail = await api.conferenceSession(id); initialized.current = null; setSession(detail); setShowImport(false); setDraft(null) }
    catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  async function cancel() {
    if (!session) return
    setBusy(true); setError('')
    try {
      await api.cancelConference(session.id)
      setNotice('درخواست توقف ثبت شد؛ کار آغازشده ممکن است در سرویس بیرونی ادامه داشته باشد.')
      try { setSession(await api.conferenceSession(session.id)) }
      catch { setNotice('درخواست توقف ثبت شد، اما دریافت وضعیت تازه ناموفق بود؛ جلسه را دوباره باز کنید.') }
    } catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  async function removeSession() {
    if (!session || !window.confirm('این جلسه، پاسخ‌ها و رونوشت حافظه‌های انتخاب‌شده از پایگاه‌داده حذف شوند؟ حافظه‌های جداگانه و پشتیبان‌ها باقی می‌مانند و حذف، پاک‌سازی امن دیسک را تضمین نمی‌کند.')) return
    setBusy(true); setError(''); setNotice('')
    try { await api.deleteConference(session.id); setSession(null); setDraft(null); await refreshHistory().catch(() => {}); setNotice('جلسه حذف شد.') }
    catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  async function importAnswer(event: FormEvent) {
    event.preventDefault(); if (!session) return
    const label = importSource === 'other' ? customSource.trim() : importSource
    if (!label) { setError('نام منبع را وارد کنید.'); return }
    setBusy(true); setError('')
    try {
      const result = await api.importConferenceAnswer(session.id, { source_label: label, model_label: importModel.trim(), content: importContent.trim() })
      setSession(result); setShowImport(false); setImportContent(''); setImportModel(''); setCustomSource('')
      const added = result.answers?.[result.answers.length - 1]
      if (added) setSelectedAnswers(previous => previous.length < 5 ? [...previous, added.id] : previous)
      setNotice('پاسخ دستی ثبت شد؛ هویت و درستی منبع به‌طور خودکار تأیید نشده است.')
      await refreshHistory().catch(() => {})
    } catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  async function summarize() {
    if (!session || !selectedAnswers.length) return
    setBusy(true); setError(''); setNotice('')
    try { setSession(await api.summarizeConference(session.id, selectedAnswers)); setNotice('جمع‌بندی از گزیدهٔ پاسخ‌های انتخابی و فقط با مدل محلی شروع شد.') }
    catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  async function summarizeWithArena() {
    if (!session || !arenaApproved || !arenaProvider?.configured) return
    const payload = { question: session.question, model: arenaProvider.model, answers: arenaAnswers, external_consent: true }
    // Consume consent on every attempt, even on failure: a request may already
    // have reached the provider and incurred a charge. Never auto-retry it.
    setArenaConsentScope(null); setShowArenaReview(false); setBusy(true); setError(''); setNotice('')
    try {
      setSession(await api.summarizeConferenceWithArena(session.id, payload))
      setNotice('درخواست جمع‌بندی متنی Arena ثبت شد؛ وضعیت آن را در همین جلسه بررسی کنید.')
      await refreshHistory().catch(() => {})
    } catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  function draftMemory(sourceId: string, sourceLabel: string, content: string) {
    setDraft({ sourceId, sourceLabel, title: `نکته از ${sourceLabel}`.slice(0, 120), content: content.slice(0, 1500) })
    setNotice(''); setError('')
  }
  async function saveMemory(event: FormEvent) {
    event.preventDefault(); if (!session || !draft) return
    setBusy(true); setError('')
    try {
      await api.rememberConference(session.id, { source_id: draft.sourceId, title: draft.title.trim(), content: draft.content.trim() })
      setDraft(null); setNotice('یادداشت بازبینی‌شده با ارجاع به منبع ذخیره شد؛ مدل آموزش مجدد ندید.')
      onMemoryChanged()
    } catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  const sourceList = (session?.summary_sources ?? []).map(id => session?.answers?.find(answer => answer.id === id)?.source_label ?? 'منبع حذف‌شده').join('، ')

  if (loading) return <section className="conference-loading"><LoaderCircle className="spin-icon" size={20} /> در حال آماده‌سازی میز کنفرانس…</section>
  return <div className="conference-workspace">
    <div className="page-intro conference-intro"><div><div className="eyebrow"><span className="mini-dot" /> SECOND INTELLIGENCE</div><h1>میز کنفرانس هوش‌ها</h1><p>سؤال را مطرح کنید، پاسخ‌های مستقل را کنار هم ببینید و خودتان دربارهٔ حافظه و نتیجه تصمیم بگیرید.</p></div><span className="conference-heading-icon"><UsersRound size={25} /></span></div>
    <div className="conference-hero"><div className="conference-hero-icon"><BrainCircuit size={23} /></div><div><span>YOUR THINKING PARTNERS</span><h2>چند نگاه، یک تصمیم آگاهانه</h2><p>هیچ سرویسی فقط با باز کردن این صفحه فراخوانی نمی‌شود. نقش‌های محلی از همان مدل انتخابی استفاده می‌کنند و نام سرویس‌ها به‌معنی اتصال یا برتری آن‌ها نیست.</p></div></div>
    <div className="conference-safety"><ShieldAlert size={18} /><p><strong>کنترل داده دست شماست.</strong> متن جلسه و حافظه‌های انتخابی در این نصب رمزگذاری نشده‌اند. سرویس‌های ابری ممکن است داده را نگه دارند یا هزینه بگیرند؛ SAYVIS خودکار حساب ایمیل یا فضای ابری را به ایجنت وصل نمی‌کند.</p></div>
    {error && <div className="form-error conference-alert" role="alert">{error}</div>}
    {!providers.length && <button type="button" className="conference-outline conference-retry" onClick={() => void retryInitial()}><RefreshCw size={15} /> تلاش دوباره برای بارگذاری</button>}
    {notice && <div className="conference-notice" role="status"><Check size={16} />{notice}</div>}
    <MausPhoneGuide />
    <div className="conference-main-layout"><div className="conference-main-column">
      <section className="conference-section"><div className="conference-section-heading"><div><span>01 / BRIEF</span><h2>موضوع میز</h2><p>حوزه را مشخص کنید تا نوع بررسی تغییر کند؛ این تقسیم نقش، ادعای مهارت اثبات‌شده نیست.</p></div><span className="conference-step-icon"><FileText size={18} /></span></div>
        <form onSubmit={create} className="conference-create-form">
          <div className="conference-category" role="group" aria-label="حوزهٔ بررسی">{([['persian', FileText], ['code', Code2], ['decision', ListChecks]] as const).map(([value, Icon]) => <button type="button" key={value} className={category === value ? 'selected' : ''} onClick={() => { setCategory(value); invalidateConsent() }}><Icon size={16} />{categoryLabels[value]}</button>)}</div>
          <label className="conference-field">سؤال یا متن برای تحلیل <span>{fa(question.length)} / {fa(6000)}</span><textarea value={question} onChange={event => { setQuestion(event.target.value); invalidateConsent() }} rows={5} minLength={3} maxLength={6000} placeholder="متن، مسئلهٔ برنامه‌نویسی یا تصمیمی را که می‌خواهید بررسی کنید اینجا بنویسید…" required /></label>
          {category === 'decision' && <div className="conference-inline-warning"><CircleHelp size={16} /> این تحلیل صرفاً اطلاعاتی است؛ فرض‌ها و محاسبات را مستقل بررسی کنید. تصمیم نهایی با شماست.</div>}
          <div className="conference-subheading"><div><h3>شرکت‌کنندگان این نوبت</h3><p>هر سرویس فقط سؤال و حافظه‌های انتخاب‌شده را دریافت می‌کند؛ پاسخ‌ها خودکار به سرویس‌های دیگر فرستاده نمی‌شوند.</p></div><span>{fa(selected.length)} انتخاب</span></div>
          <div className="conference-provider-grid">{providers.map(provider => <ProviderCard key={provider.id} provider={provider} category={category} checked={selected.includes(provider.id)} onToggle={() => toggleProvider(provider.id)} />)}</div>
          <p className="conference-help">تقسیم وظیفه از قواعد ثابت حوزه و نقش استفاده می‌کند، نه سنجش واقعی مهارت یا بهینه‌سازی خودکار. سقف‌های بایت، محدودیت محافظه‌کارانهٔ برنامه‌اند نه ظرفیت اعلام‌شدهٔ مدل. اگر متن جا نشود، پیش از ارسال خطا می‌گیرید. «تنظیم‌شده» اتصال یا سهمیه را تأیید نمی‌کند.</p>
          {!selected.length && <p className="conference-inline-warning"><ClipboardCopy size={16} /> بدون انتخاب شرکت‌کننده، جلسه فقط برای ثبت دستی ساخته می‌شود و هیچ سرویسی فراخوانی نمی‌شود.</p>}
          <details className="conference-memory-picker"><summary><BookOpen size={16} /> افزودن اختیاری حافظه <span>{fa(selectedMemories.length)} از ۳</span></summary>
            <p>متن کامل و برچسب منبع حافظه‌های تیک‌خورده به شرکت‌کنندگان همین نوبت ارسال و نسخه‌ای از آن در جلسه نگهداری می‌شود. حذف حافظه به‌تنهایی رونوشت جلسه را حذف نمی‌کند؛ حذف نیز پاک‌سازی امن دیسک یا پشتیبان‌ها نیست.</p>
            {!selectedMemoriesComplete && <div className="conference-inline-warning" role="alert">حافظهٔ انتخاب‌شده دیگر در دسترس نیست. <button type="button" onClick={() => { setSelectedMemories(previous => previous.filter(id => memories.some(memory => memory.id === id && !!memory.revision))); invalidateConsent() }}>حذف انتخاب‌های ناموجود</button></div>}
            {memories.length ? <div className="conference-memory-list">{memories.map(memory => <label key={memory.id}><input type="checkbox" checked={selectedMemories.includes(memory.id)} disabled={!selectedMemories.includes(memory.id) && selectedMemories.length >= 3} onChange={() => toggleMemory(memory.id)} /><span><strong>{memory.title}</strong><small>{memoryAttribution(memory.source)}</small><small className="conference-memory-content">{memory.content}</small></span></label>)}</div> : <div className="conference-muted">حافظه‌ای ثبت نشده است.</div>}
          </details>
          {external.length > 0 && <div className="conference-consent"><label><input type="checkbox" checked={externalConsent} onChange={event => setExternalConsentScope(event.target.checked ? consentScope : null)} /><span>اجازه می‌دهم <strong>سؤال، متن و برچسب منبع حافظه‌های انتخابی</strong> برای این اجرا به {external.map(item => item.label).join('، ')} فرستاده شود. احتمال هزینه و نگهداری داده طبق سیاست آن سرویس‌ها را می‌پذیرم.</span></label>
            {hasAgent && <label><input type="checkbox" checked={agentConsent} onChange={event => setAgentConsentScope(event.target.checked ? consentScope : null)} /><span>می‌دانم OpenMausBot برنامه‌ای جداگانه است و بسته به تنظیمات خودش ممکن است به ابزار، حساب، فایل یا مدل پولی دسترسی داشته باشد. حالت Ask محیط ایزوله نیست و جلوی همهٔ اقدام‌ها را نمی‌گیرد؛ مجوزها و محیط را جداگانه بررسی کرده‌ام. SAYVIS هیچ اقدامی را خودکار تأیید نمی‌کند.</span></label>}
          </div>}
          <AstryxButton type="submit" className="button button-primary conference-start" isDisabled={busy || anyRunning || !selectedMemoriesComplete || question.trim().length < 3 || (external.length > 0 && !externalConsent) || (hasAgent && !agentConsent)} label={busy ? 'در حال ثبت…' : selected.length ? 'شروع بررسی' : 'ساخت جلسهٔ دستی'} icon={<Send size={16} aria-hidden="true" />} endContent={<ArrowLeft size={15} aria-hidden="true" />} />
          {anyRunning && <p className="conference-help">تا پایان جلسهٔ در حال اجرا، اجرای تازه آغاز نمی‌شود. برای مشاهده یا توقف آن، از تاریخچه بازش کنید.</p>}
        </form>
      </section>
      <section className="conference-section conference-session-section"><div className="conference-section-heading"><div><span>02 / CONFERENCE</span><h2>گفت‌وگو و پاسخ‌ها</h2><p>هر پاسخ جداگانه نمایش داده می‌شود؛ ورودی دستی به‌عنوان پاسخ تأییدشدهٔ سرویس جا زده نمی‌شود.</p></div><span className="conference-step-icon"><UsersRound size={18} /></span></div>
        {!session ? <div className="conference-empty"><span><MessageSquarePlus size={24} /></span><strong>میز هنوز باز نشده است</strong><p>یک موضوع بنویسید؛ شرکت‌کننده انتخاب کنید یا یک جلسهٔ دستی بسازید.</p></div> : <>
          <div className="conference-session-head"><div><span className={`conference-session-status ${session.status}`}>{running && <LoaderCircle size={13} className="spin-icon" />}{displayStatus(session)}</span><span className="conference-session-category">{categoryLabels[session.category]}</span></div><div className="conference-session-tools">{running ? <button type="button" onClick={() => void cancel()} disabled={busy || session.cancel_requested}><Square size={14} /> {session.cancel_requested ? 'درخواست توقف ثبت شد' : 'توقف'}</button> : <button type="button" onClick={() => void removeSession()} disabled={busy}><Trash2 size={14} /> حذف جلسه</button>}</div></div>
          <div className="conference-question"><small>موضوع شما</small><p dir="auto">{session.question}</p>{session.selected_memories.length > 0 && <span>حافظه‌های ارسالی: {session.selected_memories.map(item => item.title).join('، ')}</span>}</div>
          {session.error && <div className="conference-inline-warning"><ShieldAlert size={16} />{session.error}</div>}
          <div className="conference-answer-list">{(session.answers ?? []).map(answer => <AnswerCard key={answer.id} answer={answer} selected={selectedAnswers.includes(answer.id)} onToggle={() => toggleAnswer(answer.id)} onRemember={() => draftMemory(answer.id, answer.source_label, answer.content)} />)}</div>
          {!running && <div className="conference-action-row"><button type="button" className="conference-outline" onClick={() => setShowImport(!showImport)}><ClipboardCopy size={15} /> افزودن پاسخ دستی</button><button type="button" className="conference-outline highlight" onClick={() => void summarize()} disabled={busy || anyRunning || !selectedAnswers.length || !localStatus?.available}><Sparkles size={15} /> جمع‌بندی محلی ({fa(selectedAnswers.length)})</button></div>}
          <p className="conference-help">جمع‌بندی محلی از گزیدهٔ حداکثر ۵ پاسخ ساخته می‌شود و مدل کوچک ممکن است اشتباه کند. گزینهٔ جداگانهٔ Arena متن کامل انتخاب‌ها را با اجازهٔ شما می‌فرستد.</p>
          {showImport && !running && <form className="conference-import-form" onSubmit={importAnswer}><div className="conference-form-title"><strong>ثبت پاسخ کپی‌شده</strong><button type="button" onClick={() => setShowImport(false)} aria-label="بستن فرم پاسخ دستی"><X size={16} /></button></div><p>شما متن را از سرویس دیگر کپی می‌کنید؛ این کار به آن سرویس وصل نمی‌شود و هویت منبع تأیید نمی‌شود.</p>
            <label>نام منبع<select value={importSource} onChange={event => setImportSource(event.target.value)} aria-label="منبع پاسخ دستی">{['OpenMausBot', 'MuseBot', 'Meta Muse', 'Manus', 'ChatGPT', 'Claude', 'Grok', 'Gemini', 'OpenClaw'].map(name => <option key={name}>{name}</option>)}<option value="other">منبع دیگر</option></select></label>
            {importSource === 'other' && <label>نام منبع<input value={customSource} onChange={event => setCustomSource(event.target.value)} maxLength={80} required /></label>}
            <label>مدل، در صورت اطلاع <input value={importModel} onChange={event => setImportModel(event.target.value)} maxLength={120} placeholder="اختیاری و اعلام‌شده توسط شما" /></label>
            <label>پاسخ کپی‌شده<textarea value={importContent} onChange={event => setImportContent(event.target.value)} rows={5} maxLength={6000} required /></label>
            <button className="button button-primary" type="submit" disabled={busy || !importContent.trim()}>ثبت پاسخ دستی</button>
          </form>}
          <div className="conference-arena-coordination">
            <div className="conference-subheading"><div><h3>بررسی هماهنگی با Arena API</h3><p>اختیاری و فقط متنی: مقایسهٔ پاسخ‌ها و پیشنهاد برنامهٔ پیاده‌سازی. این اتصال Arena Agent Mode نیست و به مخزن، فایل، اجرا یا ایجنت‌های دیگر دسترسی ندارد.</p></div><span>{!arenaProvider ? 'نیازمند سرور جدید' : arenaProvider.configured ? 'تنظیم‌شده' : 'غیرفعال'}</span></div>
            {!arenaProvider ? <p className="conference-help">سرور فعلی این قابلیت را گزارش نمی‌کند؛ پیش از به‌روزرسانی و راه‌اندازی دوباره، پشتیبان خصوصی بگیرید.</p> : !arenaProvider.configured && <p className="conference-help">برای فعال‌سازی، مدیر سرور باید اتصال ابری کنفرانس، کلید و مدل Arena را تنظیم کند؛ در حالت نمایشی غیرفعال است. «تنظیم‌شده» موفقیت اتصال را تضمین نمی‌کند.</p>}
            <button type="button" className="conference-outline" disabled={busy || anyRunning || !arenaProvider?.configured || !arenaAnswers.length || arenaAnswers.length !== selectedAnswers.length} onClick={() => { setArenaConsentScope(null); setShowArenaReview(true) }}>بازبینی داده برای Arena</button>
            {showArenaReview && <div className="conference-consent conference-arena-review">
              <p>در این درخواست، متن کامل زیر و برچسب‌های آن، همراه با دستور ثابت برنامه، به <strong>api.arena.ai</strong> با شناسهٔ تنظیم‌شدهٔ <strong dir="ltr">{arenaProvider?.model}</strong> ارسال می‌شود؛ در صورت استفاده از مسیریاب، مدل واقعی ممکن است مشخص نباشد. حافظه‌ها، پاسخ‌های انتخاب‌نشده و فایل‌ها جداگانه اضافه نمی‌شوند. اگر اطلاعات حساس داخل متن انتخابی باشد، همان هم ارسال می‌شود. سرویس ممکن است داده را طبق سیاست خود نگه دارد و هزینه بگیرد؛ توقف پس از ارسال، لغو هزینه را تضمین نمی‌کند.</p>
              <div className="conference-arena-payload"><strong>پرسش</strong><p dir="auto">{session.question}</p>{arenaAnswers.map((answer, index) => <div key={answer.id}><strong>{fa(index + 1)}. {answer.source_label} · {sourceLabels[answer.source_kind]} {answer.model_label && `· ${answer.model_label}`}</strong><p dir="auto">{answer.content}</p></div>)}</div>
              <label><input type="checkbox" checked={arenaApproved} onChange={event => setArenaConsentScope(event.target.checked ? arenaScope : null)} /><span>همین پرسش و همین پاسخ‌های انتخابی را بازبینی کرده‌ام و برای <strong>یک درخواست</strong> به Arena API و هزینهٔ احتمالی آن اجازه می‌دهم.</span></label>
              <div className="conference-arena-buttons"><button type="button" className="conference-outline highlight" disabled={!arenaApproved || busy || anyRunning} onClick={() => void summarizeWithArena()}>ارسال یک‌باره برای جمع‌بندی متنی</button><button type="button" className="conference-outline" onClick={() => { setArenaConsentScope(null); setShowArenaReview(false) }}>انصراف</button></div>
            </div>}
          </div>
          {session.summary && <div className="conference-summary"><div><span className="conference-summary-icon"><Sparkles size={17} /></span><div><strong>{session.summary_provider === 'arena' ? 'جمع‌بندی Arena API · متنی' : 'جمع‌بندی محلی'}</strong><small>{session.summary_model} · {session.summary_status === 'current' ? 'بر اساس پاسخ‌های انتخابی' : 'نیازمند به‌روزرسانی'}</small></div></div><p dir="auto">{session.summary}</p><small>منابع: {sourceList || '—'}{typeof session.summary_usage?.input_tokens === 'number' ? ` · ورودی گزارش‌شده: ${fa(session.summary_usage.input_tokens)} توکن` : ''}</small>{session.summary_clipped && <small className="conference-summary-warning">به‌دلیل ظرفیت مدل، فقط بخش‌هایی از سؤال یا پاسخ‌ها در جمع‌بندی استفاده شده است.</small>}{session.summary_warning && <small className="conference-summary-warning">{session.summary_warning}</small>}
            {session.summary_status === 'current' && <button type="button" onClick={() => draftMemory('summary', session.summary_provider === 'arena' ? 'جمع‌بندی Arena API' : 'جمع‌بندی محلی', session.summary)}><Plus size={14} /> بازبینی برای حافظه</button>}</div>}
          {draft && <form className="conference-import-form conference-memory-draft" onSubmit={saveMemory}><div className="conference-form-title"><strong>بازبینی پیش از ثبت در حافظه</strong><button type="button" onClick={() => setDraft(null)} aria-label="بستن فرم حافظه"><X size={16} /></button></div><p>منبع: {draft.sourceLabel}. این یک یادداشت قابل‌ویرایش است، نه آموزش مجدد مدل؛ در جلسه‌های بعد فقط با انتخاب شما استفاده می‌شود.</p><label>عنوان<input value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} maxLength={120} required /></label><label>متن بازبینی‌شده<textarea value={draft.content} onChange={event => setDraft({ ...draft, content: event.target.value })} rows={4} maxLength={4000} required /></label><button type="submit" className="button button-primary" disabled={busy || !draft.title.trim() || !draft.content.trim()}>تأیید و ثبت یادداشت</button></form>}
        </>}
      </section>
      <ProjectDirectory projects={projects} />
    </div><aside className="conference-side-column"><section className="conference-side-card"><div className="conference-side-heading"><div><History size={17} /><strong>جلسات اخیر</strong></div><button type="button" aria-label="به‌روزرسانی جلسات" onClick={() => void refreshHistory().catch(err => setError(errorText(err)))}><RefreshCw size={14} /></button></div>
      {history.length ? <div className="conference-history">{history.map(item => <button type="button" className={session?.id === item.id ? 'selected' : ''} key={item.id} onClick={() => void openSession(item.id)} disabled={busy}><strong>{item.question.slice(0, 65)}{item.question.length > 65 ? '…' : ''}</strong><small>{categoryLabels[item.category]} · {dateLabel(item.updated_at)}</small><span>{displayStatus(item)}</span></button>)}</div> : <p className="conference-muted">هنوز جلسه‌ای ثبت نشده است.</p>}</section>
      <ModelPicker status={localStatus} disabled={anyRunning} onChanged={value => { setLocalStatus(value); void refreshCatalog().catch(err => setError(errorText(err))) }} />
      <div className="conference-side-note"><LockKeyhole size={17} /><p>کلید سرویس‌ها در مرورگر یا چت وارد نمی‌شود. اتصال‌ها و حساب‌ها جداگانه و توسط مدیر همان سرور تنظیم می‌شوند.</p></div>
    </aside></div>
  </div>
}
