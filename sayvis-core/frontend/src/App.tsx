import { useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  Activity, ArrowLeft, ArrowUpLeft, BookOpen, Bot, Brain, Check, CheckCircle2, ChevronLeft,
  CircleDot, ClipboardList, Clock3, Code2, Database, FolderKanban, Globe2, LayoutDashboard,
  Layers3, Lightbulb, ListTodo, LockKeyhole, LogOut, Menu, Mic, Pencil, Plus, Search, ShieldCheck,
  Sparkles, Trash2, UsersRound, X,
} from 'lucide-react'
import { api, ApiError, setCsrf } from './api'
import AuthScreen from './AuthScreen'
import { MemoryDialog, MissionDialog } from './Dialogs'
import TeamWorkspace from './TeamWorkspace'
import ConferenceWorkspace from './ConferenceWorkspace'
import VoiceWorkspace from './VoiceWorkspace'
import WebStudio from './WebStudio'
import { memoryLabels, priorityLabels, statusLabels } from './types'
import { memoryAttribution } from './memoryAttribution'
import type { AuditEvent, AuthResult, AuthStatus, Memory, Mission, MissionStatus, User, View } from './types'
import avatar from './assets/sayvis-icon.png'

type Icon = typeof Activity
const navItems: { view: View; label: string; icon: Icon }[] = [
  { view: 'overview', label: 'نمای کلی', icon: LayoutDashboard },
  { view: 'voice', label: 'آواتار صوتی', icon: Mic },
  { view: 'team', label: 'میز کار ایجنت‌ها', icon: UsersRound },
  { view: 'conference', label: 'کنفرانس هوش‌ها', icon: Globe2 },
  { view: 'missions', label: 'مأموریت‌ها', icon: FolderKanban },
  { view: 'studio', label: 'استودیوی وب', icon: Code2 },
  { view: 'memories', label: 'حافظه', icon: Brain },
  { view: 'activity', label: 'فعالیت‌ها', icon: Activity },
  { view: 'security', label: 'امنیت و حساب', icon: ShieldCheck },
]
const viewTitles: Record<View, string> = { overview: 'نمای کلی', voice: 'آواتار صوتی', team: 'میز کار ایجنت‌ها', conference: 'کنفرانس هوش‌ها', missions: 'مأموریت‌ها', studio: 'استودیوی وب', memories: 'حافظه', activity: 'فعالیت‌ها', security: 'امنیت و حساب', roadmap: 'مسیر توسعه' }
const persianNumber = (num: number) => new Intl.NumberFormat('fa-IR').format(num)
const dateLabel = (value: string) => {
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? '—' : new Intl.DateTimeFormat('fa-IR', { day: 'numeric', month: 'long', year: 'numeric' }).format(date)
}
const dateTimeLabel = (value: string) => {
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? '—' : new Intl.DateTimeFormat('fa-IR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date)
}

function ButtonLink({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <button type="button" className="text-link" onClick={onClick}>{children}<ArrowLeft size={15} /></button>
}
function PanelHeader({ eyebrow, title, action }: { eyebrow?: string; title: string; action?: ReactNode }) {
  return <div className="panel-header"><div>{eyebrow && <span className="section-eyebrow">{eyebrow}</span>}<h2>{title}</h2></div>{action}</div>
}
function EmptyState({ icon: IconComponent, title, description, action }: { icon: Icon; title: string; description: string; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-icon"><IconComponent size={23} /></span><h3>{title}</h3><p>{description}</p>{action}</div>
}
function EventLabel({ event }: { event: AuditEvent }) {
  if (event.action === 'restored') return <>پایگاه‌داده بازیابی شد</>
  const subjects: Record<string, string> = { mission: 'مأموریت', memory: 'حافظه', security: 'حساب مالک', agent: 'ایجنت', agent_knowledge: 'یادداشت ایجنت', team_room: 'اتاق تیم', team_message: 'پیام تیم', team_run: 'گفت‌وگوی تیم', conference: 'کنفرانس', conference_summary: 'جمع‌بندی کنفرانس' }
  const actions: Record<string, string> = { created: 'ثبت شد', updated: 'ویرایش شد', deleted: 'حذف شد', owner_setup: 'ساخته شد', login: 'وارد شد', logout: 'خارج شد', started: 'شروع شد', finished: 'پایان یافت', imported: 'پاسخ دستی دریافت کرد', cancel_requested: 'درخواست توقف گرفت', replied: 'پاسخ داد', proposed: 'جمع‌بندی پیشنهاد کرد', queued: 'به صف برنامه‌ریزی رفت' }
  return <>{subjects[event.subject] || 'رویداد'} {actions[event.action] || 'به‌روزرسانی شد'}</>
}
function EventList({ events }: { events: AuditEvent[] }) {
  return events.length ? <div className="event-list">{events.map(event => <div className="event-row" key={event.id}><span className="event-icon"><Activity size={15} /></span><div><strong><EventLabel event={event} /></strong><small>{event.subject === 'security' ? 'رویداد امنیتی' : 'تغییر در فضای کاری'}</small></div><time>{dateTimeLabel(event.created_at)}</time></div>)}</div> : <EmptyState icon={Activity} title="هنوز فعالیتی ثبت نشده" description="رویدادهای واقعی فضای کاری اینجا نمایش داده می‌شوند." />
}
function StatCard({ icon: IconComponent, value, label, detail, tone }: { icon: Icon; value: number; label: string; detail: string; tone: string }) {
  return <article className="stat-card"><div className="stat-top"><span className={`stat-icon ${tone}`}><IconComponent size={19} /></span><ArrowUpLeft size={16} className="stat-arrow" /></div><strong>{persianNumber(value)}</strong><span className="stat-label">{label}</span><small>{detail}</small></article>
}
function Sidebar({ view, navigate, user, onLogout }: { view: View; navigate: (view: View) => void; user: User; onLogout: () => void }) {
  return <aside className="sidebar">
    <div className="sidebar-brand"><span className="brand-mark"><Sparkles size={19} /></span><div><strong>SAYVIS</strong><small>فضای کاری هوشمند</small></div></div>
    <div className="nav-heading">فضای کاری <span>WORKSPACE</span></div>
    <nav aria-label="منوی اصلی" className="side-nav">{navItems.map(({ view: target, label, icon: IconComponent }) => <button key={target} className={view === target ? 'nav-link active' : 'nav-link'} onClick={() => navigate(target)}><IconComponent size={18} /><span>{label}</span>{view === target && <span className="active-mark" />}</button>)}</nav>
    <div className="sidebar-divider" />
    <div className="nav-heading">در مسیر ساخت <span>COMING NEXT</span></div>
    <button className={view === 'roadmap' ? 'nav-link active' : 'nav-link'} onClick={() => navigate('roadmap')}><Layers3 size={18} /><span>مسیر توسعه</span><span className="soon-pill">جدید</span></button>
    <div className="sidebar-spacer" />
    <div className="sidebar-note"><span className="sidebar-note-icon"><Sparkles size={16} /></span><strong>هر ایده، یک شروع است.</strong><p>قدم‌های کوچک امروز، پروژه‌های بزرگ فردا را می‌سازند.</p><button onClick={() => navigate('roadmap')}>آشنایی با مسیر <ArrowLeft size={13} /></button></div>
    <div className="sidebar-profile"><span className="profile-avatar">{user.display_name.slice(0, 1)}</span><div><strong>{user.display_name}</strong><small>حساب مالک</small></div><button className="icon-button" onClick={onLogout} title="خروج از حساب" aria-label="خروج از حساب"><LogOut size={17} /></button></div>
  </aside>
}
function MissionRow({ mission, onEdit, onDelete, onStatus }: { mission: Mission; onEdit: () => void; onDelete: () => void; onStatus: (status: MissionStatus) => void }) {
  return <div className="mission-row"><span className={`mission-symbol ${mission.status === 'done' ? 'is-done' : ''}`}>{mission.status === 'done' ? <Check size={17} /> : <ClipboardList size={17} />}</span><div className="mission-main"><strong>{mission.title}</strong><small>{mission.description || 'بدون توضیحات'} <span>·</span> اولویت {priorityLabels[mission.priority]}</small></div><select className={`status-select ${mission.status}`} value={mission.status} onChange={event => onStatus(event.target.value as MissionStatus)} aria-label={`وضعیت مأموریت ${mission.title}`}>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><div className="row-actions"><button className="icon-button" onClick={onEdit} title="ویرایش" aria-label={`ویرایش ${mission.title}`}><Pencil size={16} /></button><button className="icon-button delete" onClick={onDelete} title="حذف" aria-label={`حذف ${mission.title}`}><Trash2 size={16} /></button></div></div>
}
function MemoryCard({ memory, onEdit, onDelete }: { memory: Memory; onEdit: () => void; onDelete: () => void }) {
  return <article className="memory-card"><div className="memory-top"><span className="memory-kind"><BookOpen size={14} />{memoryLabels[memory.kind]}</span><div className="row-actions"><button className="icon-button" onClick={onEdit} aria-label={`ویرایش ${memory.title}`}><Pencil size={16} /></button><button className="icon-button delete" onClick={onDelete} aria-label={`حذف ${memory.title}`}><Trash2 size={16} /></button></div></div><h3>{memory.title}</h3><p>{memory.content}</p><div className="memory-footer"><span>{memoryAttribution(memory.source)}</span><time>{dateLabel(memory.updated_at)}</time></div></article>
}

function Overview({ user, missions, memories, events, navigate, newMission, newMemory, editMission, deleteMission, changeStatus }: {
  user: User; missions: Mission[]; memories: Memory[]; events: AuditEvent[]; navigate: (view: View) => void; newMission: () => void; newMemory: () => void; editMission: (mission: Mission) => void; deleteMission: (mission: Mission) => void; changeStatus: (mission: Mission, status: MissionStatus) => void
}) {
  const active = missions.filter(item => item.status === 'in_progress').length
  const done = missions.filter(item => item.status === 'done').length
  const latestMissions = missions.filter(item => item.status !== 'done').slice(0, 3)
  return <>
    <div className="page-intro"><div><div className="eyebrow"><span className="mini-dot" /> فضای کاری شخصی شما</div><h1>سلام {user.display_name}، خوش آمدید <span>✦</span></h1><p>یک جای منظم برای ایده‌ها، مأموریت‌ها و چیزهایی که مهم‌اند.</p></div><div className="today-label"><Clock3 size={16} /> {dateLabel(new Date().toISOString())}</div></div>
    <section className="hero-card"><div className="hero-content"><span className="hero-tag"><Sparkles size={14} /> هستهٔ مستقل سایویس</span><h2>فکر بزرگ،<br /><span>قدم‌های روشن.</span></h2><p>اهدافتان را به مأموریت تبدیل کنید و اطلاعات مهم را در حافظهٔ محلی نگه دارید.</p><div className="hero-actions"><button className="button button-light" onClick={() => navigate('voice')}><Mic size={17} /> گفت‌وگو با آواتار</button><button className="hero-secondary" onClick={newMission}>مأموریت جدید <ArrowLeft size={16} /></button></div></div><div className="hero-art"><div className="hero-ring ring-one" /><div className="hero-ring ring-two" /><img src={avatar} alt="" /><span className="hero-art-caption">SAYVIS <i /> CORE</span></div><span className="hero-corner">01 / START HERE</span></section>
    <div className="stats-grid"><StatCard icon={FolderKanban} value={missions.length} label="کل مأموریت‌ها" detail="تمام مأموریت‌های ثبت‌شده" tone="violet" /><StatCard icon={CircleDot} value={active} label="در حال انجام" detail="مأموریت‌های فعال شما" tone="blue" /><StatCard icon={CheckCircle2} value={done} label="تکمیل‌شده" detail="قدم‌های به پایان رسیده" tone="green" /><StatCard icon={Brain} value={memories.length} label="حافظه‌ها" detail="موارد ثبت‌شده توسط شما" tone="orange" /></div>
    <div className="dashboard-grid"><div className="dashboard-main"><section className="panel missions-panel"><PanelHeader eyebrow="FOCUS ON WHAT MATTERS" title="مأموریت‌های شما" action={<ButtonLink onClick={() => navigate('missions')}>همه مأموریت‌ها</ButtonLink>} />{latestMissions.length ? <div className="mission-list">{latestMissions.map(mission => <MissionRow key={mission.id} mission={mission} onEdit={() => editMission(mission)} onDelete={() => deleteMission(mission)} onStatus={status => changeStatus(mission, status)} />)}</div> : <EmptyState icon={ListTodo} title={missions.length ? 'مأموریت بازی ندارید' : 'هنوز مأموریتی ثبت نشده'} description={missions.length ? 'همه مأموریت‌های شما تکمیل شده‌اند.' : 'با ثبت اولین مأموریت، مسیرتان را مشخص کنید.'} action={<button className="button button-subtle" onClick={newMission}><Plus size={16} /> ساخت مأموریت</button>} />}</section>
      <section className="panel recent-panel"><PanelHeader eyebrow="YOUR WORKSPACE" title="فعالیت‌های اخیر" action={<ButtonLink onClick={() => navigate('activity')}>مشاهده همه</ButtonLink>} /><EventList events={events.slice(0, 3)} /></section></div>
      <div className="dashboard-side"><section className="panel core-panel"><PanelHeader eyebrow="SYSTEM STATUS" title="وضعیت هسته" /><div className="core-status"><div><span className="status-icon ok"><Database size={17} /></span><span><strong>ذخیره‌سازی محلی</strong><small>پایگاه‌داده این نصب</small></span><b className="status-tag ok">فعال</b></div><div><span className="status-icon muted"><Bot size={17} /></span><span><strong>مدل هوش مصنوعی</strong><small>وضعیت در میز کار ایجنت‌ها</small></span><b className="status-tag">اختیاری</b></div><div><span className="status-icon muted"><Globe2 size={17} /></span><span><strong>عامل خودمختار</strong><small>اجرای مأموریت‌ها</small></span><b className="status-tag">در برنامه</b></div></div><button className="core-more" onClick={() => navigate('roadmap')}>مشاهده مسیر توسعه <ChevronLeft size={16} /></button></section>
        <section className="memory-callout"><span className="callout-icon"><Brain size={20} /></span><h3>چیزی را از یاد نبرید.</h3><p>یادداشت‌ها و ترجیحاتتان را در حافظه ثبت و هر زمان ویرایش کنید.</p><button onClick={newMemory}>ثبت در حافظه <ArrowLeft size={15} /></button><span className="callout-spark">✧</span></section></div></div>
  </>
}

function MissionsView({ missions, onNew, onEdit, onDelete, onStatus }: { missions: Mission[]; onNew: () => void; onEdit: (item: Mission) => void; onDelete: (item: Mission) => void; onStatus: (item: Mission, status: MissionStatus) => void }) {
  const [filter, setFilter] = useState<MissionStatus | 'all'>('all')
  const [query, setQuery] = useState('')
  const filtered = missions.filter(item => (filter === 'all' || item.status === filter) && `${item.title} ${item.description}`.toLowerCase().includes(query.trim().toLowerCase()))
  return <><div className="page-intro"><div><div className="eyebrow"><span className="mini-dot" /> مدیریت اهداف</div><h1>مأموریت‌های شما</h1><p>ایده‌ها را ثبت کنید، اولویت بدهید و مسیر پیشرفت را دنبال کنید.</p></div><button className="button button-primary" onClick={onNew}><Plus size={17} /> مأموریت جدید</button></div><section className="panel directory-panel"><div className="directory-top"><div><h2>همه مأموریت‌ها <span className="count-pill">{persianNumber(missions.length)}</span></h2><p>وضعیت هر مأموریت به‌صورت دستی توسط شما مدیریت می‌شود.</p></div><label className="search-box"><Search size={17} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="جست‌وجو در مأموریت‌ها" aria-label="جست‌وجو در مأموریت‌ها" /></label></div><div className="filter-tabs" aria-label="فیلتر وضعیت">{([['all', 'همه'], ...Object.entries(statusLabels)] as [MissionStatus | 'all', string][]).map(([value, label]) => <button key={value} onClick={() => setFilter(value)} className={filter === value ? 'selected' : ''}>{label}</button>)}</div>{filtered.length ? <div className="mission-list directory-list">{filtered.map(mission => <MissionRow key={mission.id} mission={mission} onEdit={() => onEdit(mission)} onDelete={() => onDelete(mission)} onStatus={status => onStatus(mission, status)} />)}</div> : <EmptyState icon={ClipboardList} title={missions.length ? 'موردی پیدا نشد' : 'اولین قدم را بردارید'} description={missions.length ? 'فیلتر یا عبارت جست‌وجو را تغییر دهید.' : 'مأموریت جدید بسازید تا در این فضا نمایش داده شود.'} action={!missions.length && <button className="button button-subtle" onClick={onNew}><Plus size={16} /> ساخت مأموریت</button>} />}</section></>
}
function MemoriesView({ memories, onNew, onEdit, onDelete }: { memories: Memory[]; onNew: () => void; onEdit: (item: Memory) => void; onDelete: (item: Memory) => void }) {
  const [query, setQuery] = useState('')
  const filtered = memories.filter(item => `${item.title} ${item.content}`.toLowerCase().includes(query.trim().toLowerCase()))
  return <><div className="page-intro"><div><div className="eyebrow"><span className="mini-dot" /> حافظه پایدار</div><h1>حافظهٔ شما</h1><p>یادداشت‌ها، ترجیحات و ایده‌هایی که خودتان برای سایویس ثبت می‌کنید.</p></div><button className="button button-primary" onClick={onNew}><Plus size={17} /> ثبت در حافظه</button></div><div className="privacy-notice"><LockKeyhole size={18} /><p><strong>اطلاعات در پایگاه‌داده همین نصب ذخیره می‌شوند.</strong> محتوای پایگاه‌داده در این مرحله رمزگذاری نشده است؛ اطلاعات حساس ثبت نکنید.</p></div><section className="panel directory-panel"><div className="directory-top"><div><h2>همه حافظه‌ها <span className="count-pill">{persianNumber(memories.length)}</span></h2><p>هر مورد را می‌توانید ویرایش یا حذف کنید.</p></div><label className="search-box"><Search size={17} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="جست‌وجو در حافظه" aria-label="جست‌وجو در حافظه" /></label></div>{filtered.length ? <div className="memory-grid">{filtered.map(memory => <MemoryCard key={memory.id} memory={memory} onEdit={() => onEdit(memory)} onDelete={() => onDelete(memory)} />)}</div> : <EmptyState icon={Brain} title={memories.length ? 'موردی پیدا نشد' : 'یک حافظه بسازید'} description={memories.length ? 'عبارت جست‌وجو را تغییر دهید.' : 'اطلاعاتی که می‌خواهید نگه دارید را خودتان ثبت کنید.'} action={!memories.length && <button className="button button-subtle" onClick={onNew}><Plus size={16} /> ثبت در حافظه</button>} />}</section></>
}
function ActivityView({ events }: { events: AuditEvent[] }) {
  return <><div className="page-intro"><div><div className="eyebrow"><span className="mini-dot" /> سابقه شفاف</div><h1>فعالیت‌های اخیر</h1><p>رویدادهای ثبت‌شده در این نصب را مرور کنید.</p></div></div><section className="panel directory-panel"><PanelHeader eyebrow="ACTIVITY LOG" title="تاریخچه فضای کاری" /><p className="panel-description">برای حفظ حریم خصوصی، متن مأموریت‌ها، حافظه‌ها و گذرواژه‌ها در این فهرست ذخیره نمی‌شوند.</p><EventList events={events} /></section></>
}
function SecurityView({ user, onLogout, demoMode }: { user: User; onLogout: () => void; demoMode: boolean }) {
  return <><div className="page-intro"><div><div className="eyebrow"><span className="mini-dot" /> کنترل در اختیار شما</div><h1>امنیت و حساب</h1><p>وضعیت محافظت از این نصب و امکاناتی که هنوز در دست ساخت هستند.</p></div></div><div className="security-grid"><section className="panel directory-panel"><PanelHeader eyebrow="OWNER ACCOUNT" title="حساب مالک" /><div className="account-box"><span className="account-avatar">{user.display_name.slice(0, 1)}</span><div><strong>{user.display_name}</strong><small dir="ltr">@{user.username}</small></div><span className="account-badge">مالک</span></div><button className="button button-subtle logout-button" onClick={onLogout}><LogOut size={17} /> خروج از حساب</button></section><section className="panel directory-panel"><PanelHeader eyebrow="SECURITY STATUS" title="وضعیت امنیت" /><div className="security-rows"><div><ShieldCheck size={18} /><span><strong>نگهداری امن گذرواژه</strong><small>ذخیره هش گذرواژه با scrypt</small></span><b className="status-tag ok">فعال</b></div><div><LockKeyhole size={18} /><span><strong>محافظت نشست و درخواست</strong><small>{demoMode ? 'توکن قابل‌دسترسی در مرورگر؛ فقط پیش‌نمایش' : 'کوکی HttpOnly و توکن CSRF'}</small></span><b className={demoMode ? 'status-tag' : 'status-tag ok'}>{demoMode ? 'آزمایشی' : 'فعال'}</b></div><div><ShieldCheck size={18} /><span><strong>ورود دومرحله‌ای</strong><small>هنوز پیاده‌سازی نشده است</small></span><b className="status-tag">در برنامه</b></div><div><Database size={18} /><span><strong>رمزگذاری محتوای پایگاه‌داده</strong><small>برای این نسخه فعال نیست</small></span><b className="status-tag">در برنامه</b></div><div><Layers3 size={18} /><span><strong>پشتیبان و بازیابی</strong><small>ابزار خط فرمان؛ بازیابی با سرور خاموش</small></span><b className="status-tag">خط فرمان</b></div></div></section></div><div className="privacy-notice security-warning"><ShieldCheck size={18} /><p><strong>نسخه اولیه، نه محصول امنیتی نهایی.</strong> پیش از استقرار عمومی، احراز هویت دومرحله‌ای، رمزگذاری داده و آزمون امنیتی مستقل لازم است.</p></div></>
}
function RoadmapView() {
  const phases = [
    { number: '۰۱', title: 'پایهٔ قابل اتکا', detail: 'مأموریت و حافظه برای کار دستی آماده‌اند؛ پشتیبان خصوصی، امنیت و بازیابی را پیش از دادهٔ مهم تکمیل کنید.', badge: 'اولویت اول', icon: Database },
    { number: '۰۲', title: 'همکاری و بررسی متنی', detail: 'نقش‌های تیم از یک مدل محلی استفاده می‌کنند؛ کنفرانس و Arena API با تنظیم و رضایت، پاسخ و جمع‌بندی متنی می‌دهند.', badge: 'اولویت دوم', icon: Bot },
    { number: '۰۳', title: 'محیط ساخت وب', detail: 'ویرایش متن HTML، CSS و JavaScript، پیشنهاد محلی قابل بازبینی و پیش‌نمایش محدود مرورگر آماده‌اند؛ اتصال مخزن و اجرای امن سروری هنوز در برنامه‌اند.', badge: 'نسخهٔ محدود فعال', icon: Globe2 },
  ]
  return <><div className="page-intro"><div><div className="eyebrow"><span className="mini-dot" /> نقشه راه</div><h1>قدم‌به‌قدم تا سایویس</h1><p>اولویت‌ها برای استفادهٔ عملی؛ امکانات برنامه‌ریزی‌شده را با قابلیت‌های موجود اشتباه نمی‌گیریم.</p></div></div><div className="roadmap-grid">{phases.map(({ number, title, detail, badge, icon: IconComponent }) => <article className="panel phase-card" key={number}><div className="phase-top"><span className="phase-icon"><IconComponent size={21} /></span><span className="phase-number">{number}</span></div><span className="phase-badge">{badge}</span><h2>{title}</h2><p>{detail}</p></article>)}</div><div className="privacy-notice"><Lightbulb size={18} /><p>Arena API به معنی کنترل Agent Mode نیست. استودیوی وب فقط متن‌های مجازی و پیش‌نمایش مرورگر دارد؛ ویرایش مخزن واقعی، ایزوله‌سازی کامل، اجرای فرمان و عملیات GitHub هنوز پیاده‌سازی نشده‌اند. صدا نیز آزمایشی است.</p></div></>
}

export default function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null)
  const [authMessage, setAuthMessage] = useState('')
  const [bootError, setBootError] = useState('')
  const [view, setView] = useState<View>('overview')
  const [missions, setMissions] = useState<Mission[]>([])
  const [memories, setMemories] = useState<Memory[]>([])
  const [events, setEvents] = useState<AuditEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [studioDirty, setStudioDirty] = useState(false)
  const [dialog, setDialog] = useState<{ type: 'mission'; item: Mission | null } | { type: 'memory'; item: Memory | null } | null>(null)

  const clearSession = useCallback((message = '') => {
    setCsrf(null)
    setAuth(previous => ({ needs_setup: false, setup_enabled: false, user: null, csrf: null, demo_mode: previous?.demo_mode }))
    setView('overview'); setMissions([]); setMemories([]); setEvents([])
    setLoading(true); setLoadError(''); setNotice(''); setMenuOpen(false); setStudioDirty(false); setDialog(null)
    setAuthMessage(message)
  }, [])
  useEffect(() => {
    const expired = () => clearSession('نشست شما منقضی شده یا لغو شده است؛ دوباره وارد شوید.')
    window.addEventListener('sayvis:session-expired', expired)
    return () => window.removeEventListener('sayvis:session-expired', expired)
  }, [clearSession])

  const boot = useCallback(async () => {
    setBootError('')
    try { const status = await api.status(); setCsrf(status.csrf); setAuth(status) }
    catch (err) { setBootError(err instanceof Error ? err.message : 'ارتباط با سرور برقرار نشد.') }
  }, [])
  useEffect(() => { void boot() }, [boot])
  const refresh = useCallback(async () => {
    try {
      const [m, memory, event] = await Promise.all([api.missions(), api.memories(), api.activity()])
      setMissions(m); setMemories(memory); setEvents(event); setLoadError('')
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'بارگذاری انجام نشد.')
      throw err
    }
  }, [])
  useEffect(() => {
    if (!auth?.user) return
    setLoading(true)
    refresh().catch(() => {}).finally(() => setLoading(false))
  }, [auth?.user, refresh])
  async function retryLoad() {
    setLoading(true)
    try { await refresh(); setNotice('اطلاعات به‌روز شد.') } catch { /* Keep the visible error. */ }
    finally { setLoading(false) }
  }
  // A successful mutation must not be reported as a failed save if only the
  // subsequent reload fails: retrying a creation could otherwise duplicate it.
  async function refreshAfterChange(success: string) {
    try { await refresh(); setNotice(success) }
    catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) {
        setNotice(`${success} اما بازخوانی اطلاعات انجام نشد؛ «تلاش دوباره» را بزنید.`)
      }
    }
  }
  const navigate = (next: View) => {
    if (view === 'studio' && next !== view && studioDirty && !window.confirm('تغییرات ذخیره‌نشده کنار گذاشته و نتیجهٔ درخواست در حال اجرا رها شود؟ پردازش محلی ممکن است ادامه یابد.')) return
    setView(next); setMenuOpen(false); window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const authenticated = (result: AuthResult) => { setCsrf(result.csrf); setLoading(true); setAuth({ needs_setup: false, setup_enabled: false, user: result.user, csrf: result.csrf, demo_mode: result.demo_mode }); setAuthMessage(''); setNotice('') }
  async function logout() {
    if (view === 'studio' && studioDirty && !window.confirm('تغییرات ذخیره‌نشده و نتیجهٔ درخواست در حال اجرا کنار گذاشته شوند و از حساب خارج شوید؟')) return
    try { await api.logout(); clearSession() }
    catch (err) { setNotice(err instanceof Error ? err.message : 'خروج انجام نشد.') }
  }
  async function changeStatus(item: Mission, status: MissionStatus) {
    try { await api.updateMission(item.id, { status }); await refreshAfterChange('وضعیت مأموریت به‌روزرسانی شد.') }
    catch (err) { setNotice(err instanceof Error ? err.message : 'به‌روزرسانی انجام نشد.') }
  }
  async function deleteMission(item: Mission) {
    if (!window.confirm(`مأموریت «${item.title}» حذف شود؟`)) return
    try { await api.deleteMission(item.id); await refreshAfterChange('مأموریت حذف شد.') }
    catch (err) { setNotice(err instanceof Error ? err.message : 'حذف انجام نشد.') }
  }
  async function deleteMemory(item: Memory) {
    if (!window.confirm(`حافظه «${item.title}» حذف شود؟`)) return
    try { await api.deleteMemory(item.id); await refreshAfterChange('حافظه حذف شد.') }
    catch (err) { setNotice(err instanceof Error ? err.message : 'حذف انجام نشد.') }
  }
  const newMission = () => setDialog({ type: 'mission', item: null })
  const newMemory = () => setDialog({ type: 'memory', item: null })
  const editMission = (item: Mission) => setDialog({ type: 'mission', item })
  const editMemory = (item: Memory) => setDialog({ type: 'memory', item })

  if (bootError && !auth) return <main className="loading-screen"><div className="loading-logo"><Sparkles /></div><h1>اتصال برقرار نشد</h1><p>{bootError}</p><button className="button button-primary" onClick={() => void boot()}>تلاش دوباره</button></main>
  if (!auth) return <main className="loading-screen"><div className="loading-logo"><Sparkles /></div><p>در حال آماده‌سازی فضای کاری…</p></main>
  if (!auth.user) return <AuthScreen status={auth} onSuccess={authenticated} message={authMessage} />
  return <div className="app-layout">
    <Sidebar view={view} navigate={navigate} user={auth.user} onLogout={() => void logout()} />
    {menuOpen && <div className="mobile-drawer"><div className="drawer-head"><strong>SAYVIS</strong><button className="icon-button" onClick={() => setMenuOpen(false)} aria-label="بستن منو"><X size={20} /></button></div>{navItems.map(({ view: target, label, icon: IconComponent }) => <button key={target} className={view === target ? 'nav-link active' : 'nav-link'} onClick={() => navigate(target)}><IconComponent size={19} />{label}</button>)}<button className="nav-link" onClick={() => navigate('roadmap')}><Layers3 size={19} /> مسیر توسعه</button><button className="nav-link" onClick={() => void logout()}><LogOut size={19} /> خروج از حساب</button></div>}
    <div className="main-shell"><header className="topbar"><div className="topbar-right"><button className="mobile-menu-button icon-button" onClick={() => setMenuOpen(!menuOpen)} aria-label="باز کردن منو"><Menu size={21} /></button><span className="breadcrumb">فضای کاری <ChevronLeft size={14} /> <strong>{viewTitles[view]}</strong></span></div><div className="topbar-left"><span className="connection-pill"><span className="mini-dot" /> {auth.demo_mode ? 'سرور پیش‌نمایش' : 'هسته محلی'}</span><span className="topbar-divider" /><span className="top-user">{auth.user.display_name}</span><span className="top-avatar">{auth.user.display_name.slice(0, 1)}</span></div></header>
      <main className="content"><div className="content-inner">{auth.demo_mode && <div className="demo-banner"><ShieldCheck size={15} /><span>پیش‌نمایش آزمایشی با نشست قابل‌دسترسی در مرورگر؛ اطلاعات حساس وارد نکنید.</span></div>}{notice && <div className="notice" role="status"><span>{notice}</span><button className="icon-button" aria-label="بستن پیام" onClick={() => setNotice('')}><X size={15} /></button></div>}{loading ? <div className="content-loading"><span className="loader" /> در حال دریافت اطلاعات…</div> : loadError ? <section className="panel error-panel" role="alert"><h2>اطلاعات بارگیری نشد</h2><p>{loadError}</p><button className="button button-primary" onClick={() => void retryLoad()}>تلاش دوباره</button></section> : <>
        {view === 'overview' && <Overview user={auth.user} missions={missions} memories={memories} events={events} navigate={navigate} newMission={newMission} newMemory={newMemory} editMission={editMission} deleteMission={deleteMission} changeStatus={changeStatus} />}
        {view === 'voice' && <VoiceWorkspace />}
        {view === 'team' && <TeamWorkspace onMissions={() => { navigate('missions'); void refresh().catch(() => {}) }} />}
        {view === 'conference' && <ConferenceWorkspace memories={memories} onMemoryChanged={() => { void refresh().catch(() => {}) }} />}
        {view === 'studio' && <WebStudio onDirtyChange={setStudioDirty} />}
        {view === 'missions' && <MissionsView missions={missions} onNew={newMission} onEdit={editMission} onDelete={deleteMission} onStatus={changeStatus} />}
        {view === 'memories' && <MemoriesView memories={memories} onNew={newMemory} onEdit={editMemory} onDelete={deleteMemory} />}
        {view === 'activity' && <ActivityView events={events} />}
        {view === 'security' && <SecurityView user={auth.user} demoMode={Boolean(auth.demo_mode)} onLogout={() => void logout()} />}
        {view === 'roadmap' && <RoadmapView />}
      </>}<footer className="page-footer"><span>ساخته‌شده برای تمرکز بر آنچه مهم است.</span><span>SAYVIS CORE <i /> ۰.۱</span></footer></div></main>
    </div>
    <nav className="mobile-bottom" aria-label="دسترسی سریع">{navItems.filter(item => ['overview', 'voice', 'team', 'conference', 'studio', 'missions'].includes(item.view)).map(({ view: target, label, icon: IconComponent }) => <button key={target} className={view === target ? 'active' : ''} aria-label={label} aria-current={view === target ? 'page' : undefined} onClick={() => navigate(target)}><IconComponent size={19} /><span aria-hidden="true">{target === 'voice' ? 'صدا' : target === 'team' ? 'ایجنت‌ها' : target === 'conference' ? 'کنفرانس' : target === 'studio' ? 'وب' : label}</span></button>)}</nav>
    {dialog?.type === 'mission' && <MissionDialog initial={dialog.item} onClose={() => setDialog(null)} onSave={async values => { if (dialog.item) await api.updateMission(dialog.item.id, values); else await api.createMission(values); await refreshAfterChange(dialog.item ? 'مأموریت ویرایش شد.' : 'مأموریت جدید ثبت شد.') }} />}
    {dialog?.type === 'memory' && <MemoryDialog initial={dialog.item} onClose={() => setDialog(null)} onSave={async values => { if (dialog.item) await api.updateMemory(dialog.item.id, values); else await api.createMemory(values); await refreshAfterChange(dialog.item ? 'حافظه ویرایش شد.' : 'حافظه جدید ثبت شد.') }} />}
  </div>
}
