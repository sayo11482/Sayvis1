import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  ArrowLeft, BookOpen, Bot, BrainCircuit, Check, CheckCircle2, ChevronLeft,
  CircleHelp, ClipboardList, Clock3, Code2, Download, Layers3, Lightbulb, LoaderCircle, MessageCircle,
  Pencil, Plus, Radio, Send, ShieldCheck, Sparkles, Square, Trash2, UsersRound, X,
} from 'lucide-react'
import { api } from './api'
import ModelPicker from './ModelPicker'
import type { AgentKnowledge, AgentValues, LocalModelStatus, TeamAgent, TeamRoom, TeamRoomSummary } from './types'
import './team.css'

type WorkspaceTab = 'agents' | 'rooms' | 'queue'
type ModalState = { type: 'agent'; agent: TeamAgent | null; example?: boolean } | { type: 'knowledge'; agent: TeamAgent } | { type: 'room' } | null
const fa = (value: number) => new Intl.NumberFormat('fa-IR').format(value)
const errorText = (error: unknown) => error instanceof Error ? error.message : 'درخواست انجام نشد.'
const isRunning = (room: TeamRoom | null) => room?.run?.status === 'queued' || room?.run?.status === 'running'

function TeamModal({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    ref.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input:not([type=checkbox]), textarea')?.focus()
    const handle = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', handle)
    return () => { document.removeEventListener('keydown', handle); previous?.focus() }
  }, [onClose])
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section ref={ref} className="modal team-modal" role="dialog" aria-modal="true" aria-labelledby="team-dialog-title">
      <div className="modal-heading"><div><span className="team-modal-eyebrow">SAYVIS / WORKSPACE</span><h2 id="team-dialog-title">{title}</h2><p>{subtitle}</p></div><button className="icon-button" type="button" onClick={onClose} aria-label="بستن"><X size={19} /></button></div>
      {children}
    </section>
  </div>
}

const example: AgentValues = {
  name: 'طراح سه‌بعدی', specialty: 'متخصص طراحی وب سه‌بعدی',
  learning_mission: 'خودت را برای یادگیری طراحی وب‌سایت‌های سه‌بعدی، تعاملی و گرافیکی آماده کن؛ عملکرد، دسترس‌پذیری و تجربه کاربر را هم در نظر بگیر.',
  continuous_learning: true,
}
function suggestTitle(mission: string): string {
  const text = mission.trim()
  if (!text) return ''
  if (/(سه[‌\s-]?بعدی|3d|۳بعدی)/i.test(text) && /(سایت|وب|web)/i.test(text)) return 'متخصص طراحی وب سه‌بعدی'
  return `ایجنت ${text.split(/\s+/).slice(0, 6).join(' ')}`.slice(0, 100)
}

function AgentDialog({ initial, useExample, onClose, onSave }: { initial: TeamAgent | null; useExample: boolean; onClose: () => void; onSave: (values: AgentValues) => Promise<void> }) {
  const [name, setName] = useState(initial?.name ?? (useExample ? example.name : ''))
  const [mission, setMission] = useState(initial?.learning_mission ?? (useExample ? example.learning_mission : ''))
  const [specialty, setSpecialty] = useState(initial?.specialty ?? (useExample ? example.specialty : ''))
  const [continuous, setContinuous] = useState(initial?.continuous_learning ?? true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const suggested = suggestTitle(mission)
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try { await onSave({ name: name.trim(), specialty: specialty.trim(), learning_mission: mission.trim(), continuous_learning: continuous }); onClose() }
    catch (err) { setError(errorText(err)) }
    finally { setBusy(false) }
  }
  return <TeamModal title={initial ? 'ویرایش ایجنت' : 'یک هم‌تیمی جدید'} subtitle="نقش و مأموریت اولیه را تعریف کنید؛ عنوان به معنی تأیید مهارت واقعی نیست." onClose={onClose}>
    <form className="modal-form" onSubmit={submit}>
      <label>نام ایجنت<input value={name} onChange={event => setName(event.target.value)} maxLength={60} placeholder="مثلاً طراح سه‌بعدی" required /></label>
      <label>مأموریت یادگیری اولیه<textarea value={mission} onChange={event => setMission(event.target.value)} rows={4} minLength={3} maxLength={1600} placeholder="مثلاً خودت را برای یادگیری طراحی سایت‌های سه‌بعدی آماده کن…" required /></label>
      <label>عنوان تخصص هدف<input value={specialty} onChange={event => setSpecialty(event.target.value)} maxLength={100} placeholder="مثلاً متخصص طراحی وب سه‌بعدی" required /></label>
      {suggested && <button type="button" className="suggestion-button" onClick={() => setSpecialty(suggested)}><Sparkles size={14} /> پیشنهاد ساده از مأموریت: {suggested}</button>}
      <label className="check-line"><input type="checkbox" checked={continuous} onChange={event => setContinuous(event.target.checked)} /><span><strong>هدف یادگیری مداوم</strong><small>هدف ذخیره می‌شود؛ پژوهش خودکار و آموزش مجدد مدل هنوز فعال نیستند.</small></span></label>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="modal-actions"><button className="button button-primary" type="submit" disabled={busy}>{busy ? 'در حال ذخیره…' : initial ? 'ذخیره تغییرات' : 'ساخت ایجنت'} <ArrowLeft size={16} /></button><button className="button button-quiet" type="button" onClick={onClose}>انصراف</button></div>
    </form>
  </TeamModal>
}

function KnowledgeDialog({ agent, onClose, onChanged }: { agent: TeamAgent; onClose: () => void; onChanged: () => void }) {
  const [items, setItems] = useState<AgentKnowledge[] | null>(null)
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    api.agentKnowledge(agent.id).then(data => { if (active) setItems(data) }).catch(err => { if (active) setError(errorText(err)) })
    return () => { active = false }
  }, [agent.id])
  async function add(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true)
    try { const item = await api.addAgentKnowledge(agent.id, content.trim()); setItems(previous => [item, ...(previous ?? [])]); setContent(''); onChanged() }
    catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  async function remove(item: AgentKnowledge) {
    if (!window.confirm('این یادداشت از حافظهٔ ایجنت حذف شود؟')) return
    setError('')
    try { await api.deleteAgentKnowledge(agent.id, item.id); setItems(previous => previous?.filter(value => value.id !== item.id) ?? []); onChanged() }
    catch (err) { setError(errorText(err)) }
  }
  return <TeamModal title={`حافظهٔ ${agent.name}`} subtitle="نکات تأییدشدهٔ خودتان را ثبت کنید تا در گفت‌وگوهای بعدی به مدل داده شوند." onClose={onClose}>
    <div className="knowledge-note"><ShieldCheck size={17} /><span>این یادداشت‌ها وزن‌های مدل را آموزش نمی‌دهند و پژوهش خودکار نیستند. داده‌ها رمزگذاری نشده‌اند.</span></div>
    <form className="modal-form" onSubmit={add}>
      <label>نکته یا منبع یادگیری<textarea value={content} onChange={event => setContent(event.target.value)} rows={3} maxLength={1600} placeholder="مثلاً در طراحی وب سه‌بعدی، عملکرد موبایل را بررسی کن." required /></label>
      <button className="button button-primary" disabled={busy} type="submit"><Plus size={16} /> {busy ? 'در حال ثبت…' : 'ثبت در حافظه ایجنت'}</button>
    </form>
    {error && <div className="form-error team-inline-error" role="alert">{error}</div>}
    <div className="knowledge-list"><h3>یادداشت‌های ثبت‌شده <span>{items ? fa(items.length) : '…'}</span></h3>
      {items === null ? <p>در حال دریافت…</p> : items.length === 0 ? <p>هنوز یادداشتی ثبت نشده است.</p> : items.map(item => <div className="knowledge-item" key={item.id}><p>{item.content}</p><button className="icon-button delete" onClick={() => void remove(item)} aria-label="حذف یادداشت"><Trash2 size={15} /></button></div>)}
    </div>
  </TeamModal>
}

function RoomDialog({ agents, onClose, onSave }: { agents: TeamAgent[]; onClose: () => void; onSave: (values: { title: string; brief: string; agent_ids: string[] }) => Promise<void> }) {
  const [title, setTitle] = useState('')
  const [brief, setBrief] = useState('')
  const [selected, setSelected] = useState<string[]>(agents.map(agent => agent.id))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function toggle(id: string) { setSelected(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]) }
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('')
    if (!selected.length) { setError('حداقل یک ایجنت انتخاب کنید.'); return }
    setBusy(true)
    try { await onSave({ title: title.trim(), brief: brief.trim(), agent_ids: selected }); onClose() }
    catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  return <TeamModal title="اتاق گفت‌وگوی جدید" subtitle="پروژه را شرح دهید و هم‌تیمی‌هایی را که باید دربارهٔ آن نظر بدهند انتخاب کنید." onClose={onClose}>
    <form className="modal-form" onSubmit={submit}>
      <label>نام پروژه<input value={title} onChange={event => setTitle(event.target.value)} maxLength={100} placeholder="مثلاً سایت سه‌بعدی معرفی محصول" required /></label>
      <label>شرح پروژه<textarea value={brief} onChange={event => setBrief(event.target.value)} maxLength={1600} rows={4} placeholder="هدف، محدودیت‌ها و نتیجه‌ای که انتظار دارید را بنویسید…" required /></label>
      <fieldset className="agent-pick"><legend>ایجنت‌های اتاق <span>{fa(selected.length)} انتخاب‌شده</span></legend><div className="agent-pick-list">{agents.map(agent => <label key={agent.id}><input type="checkbox" checked={selected.includes(agent.id)} onChange={() => toggle(agent.id)} /><span><strong>{agent.name}</strong><small>{agent.specialty}</small></span></label>)}</div></fieldset>
      <p className="team-form-hint">هر ایجنت یک نوبت از همان مدل محلی می‌گیرد؛ تعداد بیشتر زمان بیشتری می‌خواهد.</p>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="modal-actions"><button className="button button-primary" type="submit" disabled={busy}>{busy ? 'در حال ساخت…' : 'ساخت اتاق'} <ArrowLeft size={16} /></button><button className="button button-quiet" type="button" onClick={onClose}>انصراف</button></div>
    </form>
  </TeamModal>
}

function AgentCard({ agent, index, onEdit, onKnowledge, onDelete }: { agent: TeamAgent; index: number; onEdit: () => void; onKnowledge: () => void; onDelete: () => void }) {
  return <article className="team-agent-card">
    <div className="agent-card-top"><div className={`agent-avatar agent-tone-${index % 4}`}><Bot size={21} /><span className="agent-avatar-dot" /></div><div className="agent-card-actions"><button className="icon-button" onClick={onEdit} aria-label={`ویرایش ایجنت ${agent.name}`}><Pencil size={15} /></button><button className="icon-button delete" onClick={onDelete} aria-label={`حذف ایجنت ${agent.name}`}><Trash2 size={15} /></button></div></div>
    <h3>{agent.name}</h3><span className="agent-specialty">{agent.specialty}</span>
    <div className="agent-mission"><small>مأموریت اولیه</small><p>{agent.learning_mission}</p></div>
    <div className="agent-card-bottom"><span><span className="tiny-purple-dot" /> {agent.continuous_learning ? 'هدف یادگیری مداوم' : 'یادگیری مداوم خاموش'}</span><button onClick={onKnowledge}><BookOpen size={14} /> حافظه <b>{fa(agent.knowledge_count)}</b></button></div>
  </article>
}

function RoomDetail({ room, model, onChange, onQueued, onRoomsChanged }: { room: TeamRoom; model: LocalModelStatus | null; onChange: (room: TeamRoom) => void; onQueued: () => void; onRoomsChanged: () => void }) {
  const [message, setMessage] = useState('')
  const [selected, setSelected] = useState<string[]>(room.agents.map(agent => agent.id))
  const [decision, setDecision] = useState(room.approved_decision || room.proposed_decision)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const feedRef = useRef<HTMLDivElement>(null)
  const followingLatest = useRef(true)
  const lastMessageId = room.messages.at(-1)?.id
  const running = isRunning(room)
  const agentReplies = room.messages.some(item => item.author_type === 'agent')
  // Follow new messages only while the reader is already near the bottom.
  // Opening a room and explicitly sending a message both follow the latest.
  useLayoutEffect(() => {
    const feed = feedRef.current
    if (feed && followingLatest.current) feed.scrollTop = feed.scrollHeight
  }, [room.id, lastMessageId])
  useEffect(() => { setDecision(room.approved_decision || room.proposed_decision) }, [room.id, room.approved_decision, room.proposed_decision])
  async function reloadAfterSaved(what: string) {
    try { onChange(await api.room(room.id)); onRoomsChanged() }
    catch { setNotice(`${what}، اما بازخوانی اتاق انجام نشد؛ اتاق را دوباره باز کنید.`) }
  }
  async function send(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('')
    try { await api.sendRoomMessage(room.id, message.trim()); followingLatest.current = true; setMessage(''); await reloadAfterSaved('پیام ثبت شد') }
    catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  async function start(mode: 'discussion' | 'summary') {
    setBusy(true); setError(''); setNotice('')
    try {
      const run = await api.startRoomRun(room.id, mode, mode === 'discussion' ? selected : [])
      onChange({ ...room, run }); setNotice(mode === 'discussion' ? 'گفت‌وگو در پس‌زمینه شروع شد.' : 'جمع‌بندی در حال تولید است.')
    } catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  async function cancel() {
    if (!room.run) return
    setBusy(true); setError('')
    try { await api.cancelRoomRun(room.id, room.run.id); await reloadAfterSaved('درخواست توقف ثبت شد') }
    catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  async function approve(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('')
    try { await api.approveRoomDecision(room.id, decision.trim()); onQueued() }
    catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  function exportRoom() {
    const lines = [
      `اتاق: ${room.title}`, `شرح پروژه: ${room.brief}`, `اعضا: ${room.agents.map(agent => agent.name).join('، ') || '—'}`,
      'این فایل حداکثر شامل ۲۰۰ پیام نمایش‌داده‌شدهٔ اخیر است. بررسی و خروج داده‌ها بر عهدهٔ شماست.',
      '', ...room.messages.flatMap(item => [`${item.author_name} (${item.created_at}):`, item.content, '']),
      `نتیجهٔ پیشنهادی ذخیره‌شده: ${room.proposed_decision || '—'}`,
      `نتیجهٔ تأییدشده: ${room.approved_decision || '—'}`,
    ]
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a'); link.href = url; link.download = 'sayvis-team-room.txt'; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setNotice('فایل متن اتاق در دستگاه شما آماده شد؛ مراقب اطلاعات آن باشید.')
  }
  return <section className="team-room-detail">
    <div className="room-detail-head"><div><div className="room-kicker"><span className="mini-dot" /> اتاق پروژه</div><h2>{room.title}</h2><p>{room.brief}</p></div><span className={`room-status ${room.status}`}>{room.status === 'queued' ? 'ارسال به صف' : 'در حال بررسی'}</span></div>
    <div className="room-participants"><UsersRound size={15} /><span>اعضای اتاق</span>{room.agents.length ? room.agents.map(agent => <span className="member-chip" key={agent.id}>{agent.name}</span>) : <small>عضوی باقی نمانده است.</small>}</div>
    {room.status === 'queued' && <div className="room-info"><CheckCircle2 size={16} /> نتیجهٔ این اتاق قبلاً به صف فرستاده شده؛ تغییرات بعدی آن مأموریت را تغییر نمی‌دهند.</div>}
    <div className="conversation-title"><div><h3>گفت‌وگوی پروژه</h3><p>پیام شما و پاسخ واقعی مدل محلی، با نقش ایجنت‌ها · حداکثر ۲۰۰ پیام اخیر</p></div><div className="room-export-actions"><span>{fa(room.messages.length)} پیام</span><button type="button" onClick={exportRoom} aria-label="دریافت متن اتاق"><Download size={14} /> دریافت متن</button></div></div>
    <div className="conversation-feed" role="region" aria-label="پیام‌های اتاق" tabIndex={0} ref={feedRef} onScroll={event => {
      const feed = event.currentTarget
      followingLatest.current = feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 32
    }}>
      {room.messages.length === 0 ? <div className="conversation-empty"><MessageCircle size={22} /><strong>اینجا آغاز گفت‌وگوست</strong><p>یک دستور بنویسید یا از ایجنت‌ها بخواهید پروژه را بررسی کنند.</p></div> : room.messages.map(item => <div className={`conversation-message ${item.author_type}`} key={item.id}><span className={`message-avatar ${item.author_type}`}>{item.author_type === 'owner' ? <span>ش</span> : <Bot size={16} />}</span><div className="message-body"><div><strong>{item.author_name}</strong><small>{item.author_type === 'owner' ? 'پیام مالک' : 'پاسخ مدل محلی در این نقش'}</small></div><p>{item.content}</p></div></div>)}
    </div>
    <form className="conversation-compose" onSubmit={send}><label className="visually-hidden" htmlFor="team-message">پیام یا دستور به تیم</label><textarea id="team-message" value={message} onChange={event => setMessage(event.target.value)} rows={2} maxLength={1600} placeholder="پیام یا دستور شما به تیم…" aria-describedby="team-message-help" required disabled={busy || running} /><button className="button button-primary" type="submit" disabled={busy || running || !message.trim()} aria-label="ارسال پیام"><Send size={17} /><span>ارسال</span></button></form>
    <p className="conversation-hint" id="team-message-help">ارسال، پیام را ثبت می‌کند؛ برای دریافت پاسخ، «شروع گفت‌وگو» را بزنید.</p>
    <div className="round-panel"><div className="round-title"><div><h3><Radio size={16} /> یک دور گفت‌وگو</h3><p>نوبت‌ها به‌ترتیب اجرا می‌شوند و پس از آن یک جمع‌بندی پیشنهادی ساخته می‌شود.</p></div><span className="round-count">{fa(selected.length)} نقش</span></div>
      <div className="round-agents">{room.agents.map(agent => <label key={agent.id}><input type="checkbox" checked={selected.includes(agent.id)} onChange={() => setSelected(previous => previous.includes(agent.id) ? previous.filter(id => id !== agent.id) : [...previous, agent.id])} disabled={running} /><span>{agent.name}</span></label>)}</div>
      <div className="round-actions"><button className="button button-primary" type="button" onClick={() => void start('discussion')} disabled={busy || running || !selected.length || !model?.available}><Sparkles size={16} /> شروع گفت‌وگو</button><button className="button button-quiet" type="button" onClick={() => void start('summary')} disabled={busy || running || !agentReplies || !model?.available}><Layers3 size={15} /> جمع‌بندی دوباره</button></div>
      {!model?.available && <p className="team-warning-text">برای پاسخ واقعی باید یک مدل GGUF محلی و موتور آن روی سرور تنظیم شود.</p>}
      {room.run && <><div className={`run-state ${room.run.status}`} role="status">{running ? <><LoaderCircle size={15} className="spin-icon" /><span>در حال پردازش: {fa(room.run.completed)} از {fa(room.run.total)} مرحله {room.run.cancel_requested && '· توقف بعد از پاسخ فعلی'}</span><button type="button" onClick={() => void cancel()} disabled={busy || room.run.cancel_requested}><Square size={13} /> توقف</button></> : <><CheckCircle2 size={15} /><span>{room.run.status === 'completed' ? 'دور گفت‌وگو پایان یافت.' : room.run.status === 'cancelled' ? 'گفت‌وگو متوقف شد.' : room.run.error || 'اجرای قبلی قطع شد.'}</span></>}</div><progress className="team-run-progress" max={Math.max(1, room.run.total)} value={Math.min(room.run.completed, Math.max(1, room.run.total))} aria-label="پیشرفت دور گفت‌وگو" /></>}
    </div>
    <form className="decision-panel" onSubmit={approve}><div className="decision-heading"><div className="decision-icon"><Lightbulb size={18} /></div><div><h3>نتیجهٔ پیشنهادی</h3><p>خروجی مدل ممکن است اشتباه باشد؛ پیش از ارسال آن را بررسی و ویرایش کنید.</p></div></div><label className="visually-hidden" htmlFor="team-decision">نتیجهٔ بررسی‌شده</label><textarea id="team-decision" value={decision} onChange={event => setDecision(event.target.value)} rows={5} maxLength={2000} placeholder="پس از گفت‌وگو، جمع‌بندی اینجا نمایش داده می‌شود؛ می‌توانید آن را ویرایش کنید." disabled={room.status === 'queued'} /><button className="button button-primary" type="submit" disabled={busy || running || !agentReplies || !decision.trim() || room.status === 'queued'}><Check size={16} /> تأیید و ارسال به صف اجرا</button><small>ارسال به صف یک مأموریت برنامه‌ریزی‌شده می‌سازد؛ هیچ کد یا اقدامی خودکار اجرا نمی‌شود.</small></form>
    {error && <div className="form-error team-inline-error" role="alert">{error}</div>}{notice && <div className="team-inline-notice" role="status">{notice}</div>}
  </section>
}

export default function TeamWorkspace({ onMissions }: { onMissions: () => void }) {
  const [tab, setTab] = useState<WorkspaceTab>('agents')
  const [agents, setAgents] = useState<TeamAgent[]>([])
  const [rooms, setRooms] = useState<TeamRoomSummary[]>([])
  const [model, setModel] = useState<LocalModelStatus | null>(null)
  const [room, setRoom] = useState<TeamRoom | null>(null)
  const [modal, setModal] = useState<ModalState>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [roomBusy, setRoomBusy] = useState(false)
  const [scrollToRoom, setScrollToRoom] = useState<string | null>(null)
  const roomMainRef = useRef<HTMLDivElement>(null)

  // Opening or creating a room on a phone should reveal it rather than leave
  // the conversation several screens below the project list. Polling a run
  // never triggers this scroll, so it won't fight a reader's position.
  useEffect(() => {
    if (!scrollToRoom || tab !== 'rooms' || room?.id !== scrollToRoom) return
    if (window.matchMedia('(max-width: 700px)').matches) roomMainRef.current?.scrollIntoView({ block: 'start', behavior: 'auto' })
    setScrollToRoom(null)
  }, [scrollToRoom, tab, room?.id])

  const refresh = useCallback(async () => {
    const [nextAgents, nextRooms, nextModel] = await Promise.all([api.agents(), api.rooms(), api.teamStatus()])
    setAgents(nextAgents); setRooms(nextRooms); setModel(nextModel)
  }, [])
  useEffect(() => {
    let active = true
    refresh().catch(err => { if (active) setError(errorText(err)) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [refresh])
  const activeRun = Boolean(isRunning(room))
  const selectedId = room?.id
  useEffect(() => {
    if (!selectedId || !activeRun) return
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    async function check() {
      try {
        const next = await api.room(selectedId!)
        if (!alive) return
        setRoom(next)
        if (!isRunning(next)) { void refresh().catch(() => {}); return }
      } catch (err) { if (alive) setError(errorText(err)) }
      if (alive) timer = setTimeout(() => void check(), 1800)
    }
    timer = setTimeout(() => void check(), 1200)
    return () => { alive = false; clearTimeout(timer) }
  }, [selectedId, activeRun, refresh])
  async function openRoom(id: string) {
    setRoomBusy(true); setError(''); setNotice('')
    try { setRoom(await api.room(id)); setTab('rooms'); setScrollToRoom(id) } catch (err) { setError(errorText(err)) } finally { setRoomBusy(false) }
  }
  async function saveAgent(values: AgentValues) {
    const initial = modal?.type === 'agent' ? modal.agent : null
    const saved = initial ? await api.updateAgent(initial.id, values) : await api.createAgent(values)
    setAgents(previous => initial ? previous.map(agent => agent.id === saved.id ? saved : agent) : [...previous, saved])
    setNotice(initial ? 'ایجنت به‌روزرسانی شد.' : 'ایجنت ساخته شد؛ مأموریت یادگیری به‌عنوان هدف ثبت شد.')
  }
  async function removeAgent(agent: TeamAgent) {
    if (!window.confirm(`ایجنت «${agent.name}» و یادداشت‌هایش حذف شوند؟ پیام‌های قبلی اتاق حفظ می‌شوند.`)) return
    setError(''); setNotice('')
    try { await api.deleteAgent(agent.id); setAgents(previous => previous.filter(item => item.id !== agent.id)); if (room) setRoom(await api.room(room.id)); setNotice('ایجنت حذف شد.') }
    catch (err) { setError(errorText(err)) }
  }
  async function saveRoom(values: { title: string; brief: string; agent_ids: string[] }) {
    const created = await api.createRoom(values)
    setRoom(created); setTab('rooms'); setScrollToRoom(created.id); setNotice('اتاق پروژه ساخته شد.')
    void refresh().catch(() => setNotice('اتاق ساخته شد، اما فهرست اتاق‌ها هنوز تازه نشده است.'))
  }
  async function removeRoom(item: TeamRoomSummary) {
    if (!window.confirm(`اتاق «${item.title}» و پیام‌هایش حذف شوند؟ مأموریت ارسال‌شده به صف حذف نمی‌شود.`)) return
    setError('')
    try { await api.deleteRoom(item.id); setRooms(previous => previous.filter(value => value.id !== item.id)); if (room?.id === item.id) setRoom(null); setNotice('اتاق حذف شد.') }
    catch (err) { setError(errorText(err)) }
  }
  const queued = rooms.filter(item => item.status === 'queued')
  if (loading) return <div className="content-loading"><span className="loader" /> در حال آماده‌سازی میز کار ایجنت‌ها…</div>
  if (error && !model) return <section className="panel error-panel" role="alert"><h2>میز کار بارگیری نشد</h2><p>{error}</p><button className="button button-primary" onClick={() => { setLoading(true); setError(''); void refresh().catch(err => setError(errorText(err))).finally(() => setLoading(false)) }}>تلاش دوباره</button></section>
  return <div className="team-workspace">
    <div className="page-intro team-page-intro"><div><div className="eyebrow"><span className="mini-dot" /> فضای همکاری هوشمند</div><h1>میز کار ایجنت‌ها <span>✦</span></h1><p>تیم خودتان را بسازید، ایده‌ها را کنار هم بررسی کنید و نتیجه را به صف بسپارید.</p></div><button className="button button-primary" onClick={() => setModal({ type: 'agent', agent: null })} disabled={agents.length >= 20}><Plus size={17} /> ساخت ایجنت</button></div>
    <section className="team-hero"><div className="team-hero-copy"><div className="team-hero-label"><Sparkles size={13} /> YOUR AGENT WORKSPACE</div><h2>از یک ایده،<br /><span>یک تیم بسازید.</span></h2><p>برای هر هم‌تیمی یک نقش و مسیر یادگیری تعریف کنید؛ سپس پروژه را در اتاق گفتگو بررسی کنید.</p><div className="team-hero-actions"><button className="team-hero-button" onClick={() => setModal({ type: 'agent', agent: null, example: true })} disabled={agents.length >= 20}>شروع با نمونهٔ سه‌بعدی <ArrowLeft size={15} /></button><button className="team-hero-link" onClick={() => setTab('rooms')}>رفتن به اتاق گفتگو <ChevronLeft size={15} /></button></div></div><div className="team-hero-art" aria-hidden="true"><div className="orbit orbit-outer" /><div className="orbit orbit-inner" /><div className="orbit-core"><BrainCircuit size={39} strokeWidth={1.3} /></div><span className="orbit-node n1"><Code2 size={17} /></span><span className="orbit-node n2"><Sparkles size={16} /></span><span className="orbit-node n3"><Bot size={17} /></span><span className="orbit-node n4"><Lightbulb size={16} /></span><span className="orbit-caption">THINK · DISCUSS · PLAN</span></div></section>
    <div className="team-stats"><div><span className="team-stat-icon lavender"><UsersRound size={18} /></span><span><strong>{fa(agents.length)} <small>/ ۲۰</small></strong><small>ایجنت ساخته‌شده</small></span><div className="capacity-line"><i style={{ width: `${agents.length * 5}%` }} /></div></div><div><span className="team-stat-icon cyan"><MessageCircle size={18} /></span><span><strong>{fa(rooms.length)}</strong><small>اتاق پروژه</small></span></div><div><span className="team-stat-icon amber"><ClipboardList size={18} /></span><span><strong>{fa(queued.length)}</strong><small>نتیجه در صف اجرا</small></span></div><div><span className={`team-stat-icon ${model?.available ? 'mint' : 'neutral'}`}><BrainCircuit size={18} /></span><span><strong className="model-stat">{model?.available ? 'محلی' : 'تنظیم نشده'}</strong><small>{model?.available ? (model.loaded ? 'مدل بارگذاری‌شده' : 'مدل آمادهٔ بارگذاری') : 'مدل آفلاین'}</small></span></div></div>
    <div className={`model-banner ${model?.available ? 'model-ready' : ''}`}><span className="model-banner-icon"><ShieldCheck size={17} /></span><div><strong>{model?.available ? `مدل آفلاین: ${model.model_label}` : 'مدل آفلاین هنوز تنظیم نشده است'}</strong><p>{model?.available ? 'همهٔ نقش‌ها از یک مدل محلی مشترک استفاده می‌کنند. خروجی را پیش از اجرا بررسی کنید.' : 'برای گفت‌وگوی واقعی، فایل مدل GGUF و موتور محلی باید روی سرور تنظیم شوند؛ داده‌ای به سرویس ابری فرستاده نمی‌شود.'}</p>{model?.model_label.toLowerCase().includes('0.6b') && <p className="model-caution">مدل سبک ۰٫۶B برای آزمون است و به‌ویژه در فارسی ممکن است ضعیف باشد؛ مدل بزرگ‌تر ممکن است کمک کند، اما کیفیت آن باید جداگانه سنجیده شود.</p>}</div><span className="model-pill">{model?.available ? 'آفلاین' : 'نیاز به تنظیم'}</span></div>
    <ModelPicker status={model} onChanged={setModel} disabled={activeRun} />
    {notice && <div className="notice team-page-notice" role="status"><span>{notice}</span><button className="icon-button" onClick={() => setNotice('')} aria-label="بستن پیام"><X size={15} /></button></div>}{error && <div className="form-error team-page-notice" role="alert">{error}</div>}
    <div className="team-tabs" role="tablist" aria-label="بخش‌های میز کار"><button role="tab" aria-selected={tab === 'agents'} className={tab === 'agents' ? 'active' : ''} onClick={() => setTab('agents')}><UsersRound size={16} /> تیم ایجنت‌ها <span>{fa(agents.length)}</span></button><button role="tab" aria-selected={tab === 'rooms'} className={tab === 'rooms' ? 'active' : ''} onClick={() => setTab('rooms')}><MessageCircle size={16} /> اتاق گفتگو <span>{fa(rooms.length)}</span></button><button role="tab" aria-selected={tab === 'queue'} className={tab === 'queue' ? 'active' : ''} onClick={() => setTab('queue')}><ClipboardList size={16} /> صف اجرا <span>{fa(queued.length)}</span></button></div>
    {tab === 'agents' && <section className="team-section"><div className="team-section-head"><div><span className="section-eyebrow">MEET YOUR TEAM</span><h2>هم‌تیمی‌های شما</h2><p>تا ۲۰ ایجنت با نقش‌ها و مأموریت‌های متفاوت بسازید.</p></div><button className="team-outline-button" onClick={() => setModal({ type: 'agent', agent: null })} disabled={agents.length >= 20}><Plus size={15} /> افزودن ایجنت</button></div>
      {agents.length ? <div className="team-agent-grid">{agents.map((agent, index) => <AgentCard key={agent.id} agent={agent} index={index} onEdit={() => setModal({ type: 'agent', agent })} onKnowledge={() => setModal({ type: 'knowledge', agent })} onDelete={() => void removeAgent(agent)} />)}{agents.length < 20 && <button className="add-agent-card" onClick={() => setModal({ type: 'agent', agent: null })}><span><Plus size={22} /></span><strong>افزودن هم‌تیمی</strong><small>{fa(20 - agents.length)} جای خالی باقی مانده</small></button>}</div> : <div className="team-empty"><div className="team-empty-orb"><Bot size={31} /></div><div><span className="team-empty-kicker">YOUR FIRST TEAMMATE</span><h3>اولین هم‌تیمی‌تان منتظر یک مأموریت است.</h3><p>یک تخصص هدف و مأموریت یادگیری اولیه تعیین کنید. می‌توانید از نمونهٔ طراحی وب سه‌بعدی شروع کنید.</p><div className="team-empty-actions"><button className="button button-primary" onClick={() => setModal({ type: 'agent', agent: null })}><Plus size={15} /> ساخت اولین ایجنت</button><button className="button button-quiet" onClick={() => setModal({ type: 'agent', agent: null, example: true })}>استفاده از نمونه</button></div></div></div>}
      <div className="team-footnote"><CircleHelp size={15} /><span>عنوان و یادگیری مداوم اهداف تعریف‌شده‌اند، نه تأیید مهارت؛ یادداشت‌های مالک به زمینهٔ مدل اضافه می‌شوند و وزن مدل خودکار آموزش نمی‌بیند.</span></div>
    </section>}
    {tab === 'rooms' && <section className="team-section"><div className="team-section-head"><div><span className="section-eyebrow">THE DISCUSSION ROOM</span><h2>اتاق گفت‌وگو</h2><p>ایجنت‌های انتخابی به نوبت دربارهٔ پروژه پاسخ می‌دهند.</p></div><button className="team-outline-button" onClick={() => setModal({ type: 'room' })} disabled={!agents.length}><Plus size={15} /> اتاق جدید</button></div>
      {!agents.length ? <div className="team-empty compact"><div className="team-empty-orb"><UsersRound size={28} /></div><div><h3>اول تیم‌تان را بسازید.</h3><p>برای ساخت اتاق گفتگو دست‌کم یک ایجنت لازم است.</p><button className="button button-subtle" onClick={() => setTab('agents')}>رفتن به تیم ایجنت‌ها <ArrowLeft size={14} /></button></div></div> : <div className="rooms-layout"><div className="room-list"><div className="room-list-title"><strong>پروژه‌ها</strong><span>{fa(rooms.length)}</span></div>{rooms.length ? rooms.map(item => <div className={`room-list-item ${room?.id === item.id ? 'active' : ''}`} key={item.id}><button className="room-list-main" onClick={() => void openRoom(item.id)} disabled={roomBusy}><span className="room-list-icon"><MessageCircle size={17} /></span><span><strong>{item.title}</strong><small>{fa(item.agent_count)} ایجنت · {fa(item.message_count)} پیام</small></span><ChevronLeft size={14} /></button><button className="icon-button delete room-remove" onClick={() => void removeRoom(item)} aria-label={`حذف اتاق ${item.title}`}><Trash2 size={14} /></button></div>) : <div className="room-list-empty"><MessageCircle size={21} /><p>هنوز اتاقی نساخته‌اید.</p><button onClick={() => setModal({ type: 'room' })}>ساخت اتاق اول <ArrowLeft size={13} /></button></div>}</div><div className="room-main" ref={roomMainRef}>{room ? <RoomDetail key={room.id} room={room} model={model} onChange={setRoom} onRoomsChanged={() => { void refresh().catch(() => {}) }} onQueued={() => { setNotice('نتیجه تأیید شد و به صف مأموریت‌ها رفت.'); setTab('queue'); void refresh().catch(() => {}) }} /> : <div className="room-placeholder"><span><MessageCircle size={30} /></span><h3>یک اتاق را انتخاب کنید</h3><p>یا اتاق تازه‌ای بسازید تا تیم دربارهٔ پروژهٔ شما گفتگو کند.</p><button className="button button-subtle" onClick={() => setModal({ type: 'room' })}><Plus size={15} /> ساخت اتاق</button></div>}</div></div>}
    </section>}
    {tab === 'queue' && <section className="team-section"><div className="team-section-head"><div><span className="section-eyebrow">REVIEWED AND READY</span><h2>صف اجرا</h2><p>تصمیم‌هایی که شما پس از گفت‌وگو تأیید کرده‌اید.</p></div><button className="team-outline-button" onClick={onMissions}>مشاهده مأموریت‌ها <ArrowLeft size={15} /></button></div><div className="queue-disclaimer"><ShieldCheck size={17} /><p><strong>کنترل با شماست.</strong> اینجا صف برنامه‌ریزی است؛ اجرای خودکار کد، مرور وب و اقدام روی دستگاه هنوز پیاده‌سازی نشده‌اند.</p></div>{queued.length ? <div className="queue-list">{queued.map(item => <article className="queue-card" key={item.id}><span className="queue-icon"><CheckCircle2 size={19} /></span><div><div className="queue-title"><h3>{item.title}</h3><span>{item.mission_id ? 'در صف مأموریت‌ها' : 'مأموریت حذف شده'}</span></div><p>{item.approved_decision}</p><button onClick={() => void openRoom(item.id)}>دیدن گفت‌وگو <ArrowLeft size={14} /></button></div></article>)}</div> : <div className="team-empty compact"><div className="team-empty-orb"><Clock3 size={29} /></div><div><h3>هنوز نتیجه‌ای به صف نرسیده است.</h3><p>پس از گفت‌وگو، نتیجه را بررسی و تأیید کنید تا یک مأموریت برنامه‌ریزی‌شده ساخته شود.</p><button className="button button-subtle" onClick={() => setTab('rooms')}>رفتن به اتاق گفتگو <ArrowLeft size={14} /></button></div></div>}</section>}
    {modal?.type === 'agent' && <AgentDialog initial={modal.agent} useExample={Boolean(modal.example)} onClose={() => setModal(null)} onSave={saveAgent} />}
    {modal?.type === 'knowledge' && <KnowledgeDialog agent={modal.agent} onClose={() => setModal(null)} onChanged={() => { void refresh().catch(() => {}) }} />}
    {modal?.type === 'room' && <RoomDialog agents={agents} onClose={() => setModal(null)} onSave={saveRoom} />}
  </div>
}
