import React, { useEffect, useRef, useState } from 'react'
import {
  Activity, ArrowLeft, ArrowUpLeft, Bot, BrainCircuit, Check, ChevronDown,
  ChevronLeft, Circle, CircleAlert, Clapperboard, Code2, Cpu, Download, FilePlus2, Fingerprint, Image as ImageIcon,
  Layers3, LoaderCircle, LockKeyhole, MoreHorizontal, Network, Pause, Plus,
  RefreshCw, ScanLine, ShieldCheck, Sparkles, Trash2, Waypoints, Wifi, X,
} from 'lucide-react'
import { call } from './api.js'
import { downloadMission } from './mission-export.js'
import neuralArt from './assets/neural-core.jpg'
import VisualStudio from './VisualStudio.jsx'
import WebProject from './WebProject.jsx'

const navigation = [
  { id: 'overview', label: 'مرکز فرمان', icon: Network },
  { id: 'agents', label: 'ایجنت‌ها', icon: Bot },
  { id: 'project', label: 'پروژه وب', icon: Code2 },
  { id: 'visual', label: 'استودیو تصویر', icon: ImageIcon },
  { id: 'models', label: 'مدل‌ها', icon: BrainCircuit },
  { id: 'skills', label: 'مهارت‌ها', icon: Layers3 },
  { id: 'tasks', label: 'مأموریت جاری', icon: Activity },
  { id: 'resources', label: 'منابع دستگاه', icon: Cpu },
]
const roleColors = { arena: 'violet', analyst: 'cyan', reviewer: 'mint', developer: 'cyan', network: 'mint', ai: 'violet', visual: 'gold', instagram: 'rose' }
const roleGlyphs = { arena: Sparkles, analyst: BrainCircuit, reviewer: ShieldCheck, developer: Code2, network: Wifi, ai: BrainCircuit, visual: ImageIcon, instagram: Clapperboard }
const allSkillRoles = data => [...data.agents, ...data.company.specialists]
const roleName = (data, id) => allSkillRoles(data).find(agent => agent.id === id)?.name || id
const faNumber = value => Number(value || 0).toLocaleString('fa-IR')
const formatMemory = value => `${(Number(value || 0) / 1024 ** 3).toLocaleString('fa-IR', { maximumFractionDigits: 1 })} GB`
const formatProcessMemory = value => `${(Number(value || 0) / 1024 ** 2).toLocaleString('fa-IR', { maximumFractionDigits: 0 })} MB`
const statusText = { untested: 'آزمون‌نشده', ready: 'در آخرین آزمون پاسخ داد', error: 'آخرین آزمون یا اجرا ناموفق' }
const jobText = { running: 'در حال اجرا', done: 'پاسخ‌ها دریافت شد', needs_review: 'پایان با نیاز به بازبینی', error: 'ناموفق', cancelled: 'متوقف شده' }
const stepText = { waiting: 'در انتظار', running: 'در حال اجرا', done: 'پاسخ دریافت شد', error: 'ناموفق', cancelled: 'متوقف شد' }
const routeText = { discovering: 'در حال شناسایی مدل‌ها', testing: 'در حال آزمون مدل', selected: 'مدل انتخاب شد', failed: 'انتخاب مدل ناموفق بود', cancelled: 'انتخاب متوقف شد' }

function Logo({ small = false }) {
  return <div className={`brand-mark ${small ? 'small' : ''}`} aria-hidden="true">
    <svg viewBox="0 0 40 40" fill="none"><path d="M20 2.5 34.8 11v18L20 37.5 5.2 29V11L20 2.5Z"/><path d="M20 8v24M9.5 14l21 12M30.5 14l-21 12"/><circle cx="20" cy="20" r="4.3"/><circle cx="20" cy="8" r="1.8"/><circle cx="9.5" cy="14" r="1.8"/><circle cx="30.5" cy="26" r="1.8"/></svg>
  </div>
}

function RoleIcon({ id, size = 17 }) {
  const Icon = roleGlyphs[id] || Bot
  return <span className={`role-icon ${roleColors[id] || 'cyan'}`}><Icon size={size} strokeWidth={1.6}/></span>
}

function PanelHeading({ kicker, title, description, action }) {
  return <div className="page-heading" dir="rtl">
    <div><div className="eyebrow"><span className="eyebrow-line"/>{kicker}</div><h1>{title}</h1>{description && <p>{description}</p>}</div>
    {action && <div className="heading-action">{action}</div>}
  </div>
}

function EmptyState({ icon: Icon = Circle, title, description, action }) {
  return <div className="empty-state"><div className="empty-icon"><Icon size={21} strokeWidth={1.5}/></div><strong>{title}</strong><p>{description}</p>{action}</div>
}

function Metric({ icon: Icon, value, label, tone = 'cyan' }) {
  return <div className="metric"><span className={`metric-icon ${tone}`}><Icon size={16}/></span><span className="metric-copy"><b>{faNumber(value)}</b><small>{label}</small></span></div>
}

function NetworkStage({ data, selectedAgent, onSelect, onPage }) {
  const ready = data.models.filter(model => model.kind === 'local' && !model.remote && model.status === 'ready').length
  const specialists = data.company.specialists
  return <>
    <div className="stage-heading" dir="rtl"><div><span className="section-number">۰۱ / میز کار شما</span><h2>شبکهٔ هوش سایویس</h2><p>یک مدیر و پنج متخصص برای کار گروهی کنار شما</p></div><div className="network-caption"><span className="caption-dot"/> YOUR COMPANY <span className="caption-muted">/ 05 SPECIALISTS</span></div></div>
    <div className="network-stage">
      <div className="stage-grid"/><div className="stage-art" style={{ backgroundImage: `url(${neuralArt})` }}/><div className="stage-vignette"/>
      <svg className="network-lines" viewBox="0 0 900 510" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="flow" x1="0" y1="0" x2="1" y2="0"><stop stopColor="#71e4dd" stopOpacity=".12"/><stop offset=".55" stopColor="#91d7d0" stopOpacity=".55"/><stop offset="1" stopColor="#b9f0e5" stopOpacity=".14"/></linearGradient></defs>
        <path d="M450 255 C 375 255 360 95 170 95"/><path d="M450 255 C 375 255 360 410 170 410"/>
        <path d="M450 255 C 540 255 550 75 730 75"/><path d="M450 255 C 545 255 565 255 730 255"/><path d="M450 255 C 540 255 550 430 730 430"/>
        <circle cx="170" cy="95" r="3"/><circle cx="170" cy="410" r="3"/><circle cx="730" cy="75" r="3"/><circle cx="730" cy="255" r="3"/><circle cx="730" cy="430" r="3"/>
      </svg>
      <div className="orbit-wrap" aria-label="هستهٔ سایویس">
        <div className="orbit orbit-outer"/><div className="orbit orbit-mid"/><div className="orbit orbit-inner"/>
        <button type="button" className="core-halo" onClick={() => onSelect('arena')} aria-label="انتخاب مدیر آرنا"><div className="core-surface"><img src={neuralArt} alt=""/></div><span className="core-glint"/></button>
        <div className="orbit-label"><strong>SAYVIS <span>CORE</span></strong><small>{ready ? 'مدل در آخرین آزمون پاسخ داد' : 'آرنا · هماهنگ‌کنندهٔ تیم'}</small></div>
      </div>
      <div className="company-nodes" dir="rtl">
        {specialists.map((agent, index) => {
          const count = data.skills.filter(skill => skill.roles?.includes(agent.id)).length
          return <button type="button" key={agent.id} className={`agent-node company-node-${index} ${selectedAgent === agent.id ? 'selected' : ''}`} onClick={() => onSelect(agent.id)}>
            <RoleIcon id={agent.id}/><span className="agent-node-copy"><strong>{agent.name}</strong><small>{agent.role}</small></span><span className="node-index">{faNumber(index + 1)}</span><span className={`node-led ${count ? 'on' : ''}`} title={count ? 'مهارت افزوده شده است؛ نشان اتصال زندهٔ مدل نیست' : 'نقش پایه، بدون مهارت اضافی'}/>
          </button>
        })}
      </div>
      <div className="stage-bottom"><span><span className="mini-pulse"/> {ready ? 'مدل در آخرین آزمون پاسخ داده است' : 'برای شروع، موتور و مدل محلی لازم است'}</span><span className="stage-coordinate">SYS / {data.environment === 'preview' ? 'PREVIEW' : 'LOCAL'} — COMPANY</span></div>
    </div>
    <div className="overview-bottom" dir="rtl">
      <div className="overview-copy"><span className="mini-label">YOUR COMPANY</span><h3>همه‌چیز، زیر نگاه آرنا</h3><p>نظرهای جداگانه، همکاری روشن و تصمیم نهایی با شما.</p></div>
      <div className="overview-stat"><b>{faNumber(specialists.length)}</b><span>متخصص</span></div>
      <div className="overview-stat"><b>{faNumber(ready)}</b><span>مدل آزموده‌شده</span></div>
      <div className="overview-stat"><b>{faNumber(data.skills.length)}</b><span>مهارت اختیاری</span></div>
      <button type="button" className="outline-button small-button" onClick={() => onPage('agents')}>مدیریت تیم <ArrowUpLeft size={14}/></button>
    </div>
  </>
}

function AgentPage({ data, selectedAgent, onSelect, onSkills, onConfigure, onDirect, onClearMemory, onToggleMemory, onOpenStudio, busy, preview }) {
  const models = data.models.filter(model => model.kind === 'local' && !model.remote)
  return <>
    <PanelHeading kicker="YOUR COMPANY" title="ایجنت‌های سایویس" description="پنج سبک کاری متفاوت و مکمل؛ آرنا دیدگاه‌ها را کنار هم می‌گذارد و نتیجه را جمع‌بندی می‌کند." action={<span className="count-chip">{faNumber(data.company.specialists.length)} متخصص + مدیر آرنا</span>}/>
    <div className="memory-policy" dir="rtl"><div><strong>{data.company.memoryPersisted ? 'حافظهٔ دائمی محلی روشن است' : 'حافظه فقط در همین نشست است'}</strong><p>{data.company.memoryPersisted ? 'گزیدهٔ هر متخصص بدون رمزگذاری در فایل میز کار ذخیره می‌شود؛ در درخواست‌های بعدی همان نقش استفاده خواهد شد.' : 'به‌صورت اختیاری، با تأیید شما می‌توان گزیدهٔ دو مأموریت هر متخصص را برای اجرای بعدی روی این دستگاه نگه داشت.'}</p></div><button type="button" className="outline-button tiny-button" disabled={!!busy || preview} onClick={() => onToggleMemory(!data.company.memoryPersisted)}>{data.company.memoryPersisted ? 'خاموش‌کردن حافظهٔ دائمی' : 'فعال‌سازی حافظهٔ دائمی'}</button></div>
    <div className="section-bar" dir="rtl"><div><span className="mini-label">YOUR TEAM</span><h2>تیم تخصصی شما</h2></div><span>درخواست‌ها جداگانه و برای کاهش فشار، به‌ترتیب اجرا می‌شوند</span></div>
    <div className="agent-grid company-grid" dir="rtl">{data.company.specialists.map(agent => {
      const assigned = data.skills.filter(skill => skill.roles?.includes(agent.id))
      const missingChoice = !['inherit', 'auto'].includes(agent.modelChoice) && !models.some(model => model.id === agent.modelChoice)
      return <article key={agent.id} className={`agent-tile company-tile ${selectedAgent === agent.id ? 'active' : ''}`}>
        <button type="button" className="agent-tile-main" onClick={() => onSelect(agent.id)} aria-pressed={selectedAgent === agent.id} aria-label={`انتخاب ${agent.name}`}>
          <div className="agent-tile-top"><RoleIcon id={agent.id} size={22}/><span className={`small-status ${assigned.length ? 'positive' : ''}`}><span/>{assigned.length ? `${faNumber(assigned.length)} مهارت اختیاری` : 'نقش پایه'}</span></div>
          <small>{agent.en}</small><h3>{agent.name}</h3><p>{agent.description}</p>
        </button>
        <section className="agent-personality" aria-label={`شخصیت کاری ${agent.name}`}>
          <span>شخصیت کاری</span><strong>{agent.personality}</strong>
          <p>{agent.perspective}</p>
          <small>هم‌پوشانی با: {agent.overlaps.map(id => roleName(data, id)).join('، ')}</small>
        </section>
        <p className="agent-capability">{agent.capability}</p>
        <label className="agent-model-label">مدل این متخصص
          <select aria-label={`مدل ${agent.name}`} value={agent.modelChoice} onChange={event => onConfigure(agent.id, event.target.value)} disabled={!!busy || preview}>
            <option value="inherit">مدل اصلی مأموریت</option><option value="auto">انتخاب خودکار تخصصی</option>
            {missingChoice && <option value={agent.modelChoice} disabled>مدل قبلی در دسترس نیست</option>}
            {models.map(model => <option value={model.id} key={model.id}>{model.model} · {model.label}</option>)}
          </select>
        </label>
        <details className="agent-memory"><summary>{data.company.memoryPersisted ? 'حافظهٔ محلی' : 'حافظهٔ همین نشست'} · {faNumber(agent.memory.length)} از {faNumber(data.company.memoryLimit)}</summary>
          {agent.memory.length ? <>{agent.memory.map((entry, index) => <div className="memory-entry" key={`${entry.at}-${index}`}><strong>درخواست: {entry.task}{entry.taskTruncated ? '…' : ''}</strong><pre>{entry.output}{entry.outputTruncated ? '\n[ادامه در حافظه نگهداری نشده]' : ''}</pre></div>)}<button type="button" className="text-button memory-clear" onClick={() => onClearMemory(agent)} disabled={!!busy || preview}><Trash2 size={13}/> پاک‌کردن حافظهٔ این متخصص</button></> : <p>هنوز مأموریت تکمیل‌شده‌ای برای این متخصص در حافظه نیست.</p>}
        </details>
        {agent.id === 'visual' && <button type="button" className="text-button studio-link" onClick={onOpenStudio}><ImageIcon size={13}/> بازکردن استودیوی دستی تصویر</button>}
        <button type="button" className="outline-button agent-direct" onClick={() => onDirect(agent.id)}>درخواست مستقیم <ArrowLeft size={13}/></button>
      </article>
    })}</div>
    <div className="info-strip" dir="rtl"><div className="info-icon"><Fingerprint size={20}/></div><div><strong>دیدگاه‌های مکمل، جمع‌بندی با شواهد</strong><p>هر متخصص ابتدا مستقل نظر می‌دهد؛ از بازبین و مدیر خواسته می‌شود هم‌پوشانی‌ها، اختلاف‌ها و محدودیت‌ها را بررسی کنند. این شخصیت‌ها دستور متنی‌اند، نه شخص یا تضمین کیفیت؛ ممکن است چند نقش از یک مدل مشترک استفاده کنند. حافظهٔ هر نقش جدا و به‌طور پیش‌فرض موقتی است.</p></div><button type="button" className="text-button" onClick={onSkills}>مدیریت مهارت‌ها <ArrowLeft size={14}/></button></div>
  </>
}

function ModelPage({ data, selectedModelId, setSelectedModelId, onScan, onPull, onCancelPull, busy, preview }) {
  const localModels = data.models.filter(model => model.kind === 'local' && !model.remote)
  const remoteCount = data.models.filter(model => model.kind === 'local' && model.remote).length
  const engineStatus = id => {
    const engine = data.engines.find(item => item.id === id)
    return !engine ? 'هنوز جست‌وجو نشده' : engine.reachable ? 'در آخرین جست‌وجو پاسخ داد' : 'در آخرین جست‌وجو پاسخ نداد'
  }
  return <>
    <PanelHeading kicker="MODEL ROUTING" title="انتخاب مدل" description="مدل اصلی را دستی یا خودکار انتخاب کنید؛ هر متخصص هم می‌تواند مدل جداگانه‌ای داشته باشد. نیازی به کلید یا آدرس API نیست." action={<button type="button" className="outline-button compact" onClick={onScan} disabled={!!busy}><RefreshCw size={15} className={busy === 'models.scan' ? 'spin' : ''}/> جست‌وجوی دوباره</button>}/>
    <div className="model-intro" dir="rtl"><div className="intro-icon"><BrainCircuit size={23}/></div><div><strong>انتخاب خودکار، شفاف و محلی</strong><p>پس از ارسال درخواست، موضوع و نشانه‌های مدل‌های محلی برای هر نقش بررسی می‌شوند. مدل هر نقش پیش از ارسال مأموریت آزمون می‌شود؛ این رتبه‌بندی تقریبی است و کیفیت پاسخ را تضمین نمی‌کند.</p></div><span className="secure-label"><LockKeyhole size={13}/> بدون کلید کاربر</span></div>
    <div className="section-bar" dir="rtl"><div><span className="mini-label">SELECTION MODE</span><h2>شیوهٔ انتخاب</h2></div><span>{faNumber(localModels.length)} مدل محلی شناسایی‌شده</span></div>
    <div className="model-list" dir="rtl"><div className={`model-row ${selectedModelId === 'auto' ? 'selected' : ''}`}><button type="button" className="model-select" aria-label="انتخاب خودکار مدل" aria-pressed={selectedModelId === 'auto'} disabled={!!busy} onClick={() => setSelectedModelId('auto')}><span className="model-type-icon local"><Sparkles size={18}/></span><span><strong>انتخاب خودکار</strong><small>بررسی موضوع و آزمون مدل‌های محلی هنگام ارسال</small></span></button><span className="status-pill">پیش‌فرض</span></div>
      {localModels.map(model => <div className={`model-row ${selectedModelId === model.id ? 'selected' : ''}`} key={model.id}><button type="button" className="model-select" onClick={() => setSelectedModelId(model.id)} disabled={!!busy} title={model.model} aria-label={`انتخاب مدل ${model.model}`} aria-pressed={selectedModelId === model.id}><span className="model-type-icon local"><Cpu size={18}/></span><span><strong dir="ltr">{model.model}</strong><small>{model.label}{model.parameterSize ? ` · ${model.parameterSize}` : ''}{model.testedAt ? ` · آخرین آزمون ${new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit' }).format(new Date(model.testedAt))}` : ''}</small></span></button><span className={`status-pill ${model.status}`}><span/>{statusText[model.status]}</span></div>)}
    </div>
    {!localModels.length && <div className="inline-notice" dir="rtl"><CircleAlert size={16}/>{preview ? 'پیش‌نمایش به مدل‌های رایانهٔ شما دسترسی ندارد.' : 'هنوز مدل محلی پیدا نشده است. برای اجرا باید یک موتور محلی و دست‌کم یک مدل از قبل روی دستگاه فراهم و فعال باشند.'}</div>}
    {remoteCount > 0 && <div className="inline-notice" dir="rtl"><CircleAlert size={16}/>{faNumber(remoteCount)} مدل دوردست یا ابری شناسایی شد و در این رابط انتخاب نمی‌شود.</div>}
    <section className="surface-card model-download" dir="rtl"><div className="card-title"><span className="role-icon cyan"><Download size={17}/></span><div><h3>مدل پیشنهادی برای شروع</h3><p>Ollama باید از قبل نصب و فعال باشد؛ دریافت فقط با تأیید شما انجام می‌شود.</p></div></div>
      {data.recommendedModels.map(model => {
        const installed = localModels.some(item => item.id === `ollama|${model.id}`)
        const pull = data.modelPull?.modelId === model.id ? data.modelPull : null
        const running = pull?.status === 'running'
        const percent = pull?.total && pull.completed !== null ? Math.floor(pull.completed * 100 / pull.total) : null
        const status = { running: 'در حال دریافت توسط Ollama', done: 'Ollama پایان دریافت را گزارش کرد', cancelled: 'درخواست توقف ثبت شد', error: 'دریافت ناموفق بود' }
        return <div className="model-download-item" key={model.id}><div><strong dir="ltr">{model.label}</strong><p>{model.description}</p><small>حجم تقریبی دریافت: {model.size}؛ حافظهٔ لازم هنگام اجرا بیشتر است.</small></div><button type="button" className="outline-button small-button" onClick={() => onPull(model)} disabled={!!busy || preview || installed}>{installed ? 'مدل در فهرست موجود است' : 'دریافت مدل پیشنهادی'}</button>
          {pull && <div className="pull-status" role="status"><strong>{status[pull.status]}</strong>{running && percent !== null && <><progress value={percent} max="100"/><span>{faNumber(percent)}٪ از لایهٔ فعلی</span></>}{running && <button type="button" className="text-button" onClick={onCancelPull} disabled={!!busy && busy !== 'pull'}>توقف دریافت</button>}{pull.error && <p>{pull.error}</p>}{pull.warning && <p>{pull.warning}</p>}</div>}
        </div>
      })}
      {preview && <p className="fine-print">دریافت مدل در پیش‌نمایش فعال نیست.</p>}
    </section>
    <div className="model-columns" dir="rtl"><section className="surface-card"><div className="card-title"><span className="role-icon cyan"><Cpu size={17}/></span><div><h3>موتورهای محلی</h3><p>وضعیت آخرین جست‌وجو</p></div><span className="card-corner">LOCAL</span></div>
      <div className="engine-line"><span><i className={data.engines.find(engine => engine.id === 'ollama')?.reachable ? 'ok' : ''}/> Ollama</span><small>{engineStatus('ollama')}</small></div>
      <div className="engine-line"><span><i className={data.engines.find(engine => engine.id === 'lmstudio')?.reachable ? 'ok' : ''}/> LM Studio</span><small>{engineStatus('lmstudio')}</small></div><p className="fine-print">این نسخه موتور را نصب نمی‌کند. مدل پیشنهادی فقط با تأیید شما توسط Ollama دریافت می‌شود. موتور محلی ممکن است خودش درخواست را به شبکه بفرستد؛ تنظیمات آن را بررسی کنید.</p>
    </section><section className="surface-card"><div className="card-title"><span className="role-icon violet"><Waypoints size={17}/></span><div><h3>مسیر انتخاب خودکار</h3><p>بر پایهٔ نشانه‌ها، نه رتبه‌بندی قطعی</p></div><span className="card-corner">AUTO</span></div><p>پس از دریافت متن، برای هر نقش حداکثر سه مدل محلی به‌ترتیب با یک کد کوتاه آزمون می‌شوند؛ هر آزمون ممکن است تا ۹۰ ثانیه طول بکشد. در مأموریت تیمی همهٔ مدل‌ها پیش از ارسال متن آزموده می‌شوند و آزمون مدل مشترک تکرار نمی‌شود.</p><p className="fine-print">نام مدل و آزمون کوتاه، کیفیت یا پشتیبانی از زبان را اثبات نمی‌کنند و ممکن است مدل سالمی را رد کنند. نام مدل نهایی و دلیل انتخاب در مأموریت نمایش داده می‌شود.</p></section></div>
  </>
}
function SkillsPage({ data, onInstall, onImport, onRemove, busy, preview }) {
  const available = data.starterSkills.filter(starter => !data.skills.some(skill => skill.id === starter.id))
  const duplicateIds = new Set(data.duplicateSkillIds || [])
  return <>
    <PanelHeading kicker="SKILL LIBRARY" title="مهارت‌های ایجنت‌ها" description="مهارت‌ها اختیاری‌اند؛ متن آن‌ها را بررسی و با تأیید خودتان به نقش‌ها اختصاص دهید." action={<button type="button" className="primary-button compact" onClick={onInstall} disabled={!!busy || !available.length}><Plus size={15}/> {!available.length ? 'بستهٔ پایه نصب شده' : 'نصب مهارت‌های پایهٔ باقی‌مانده'}</button>}/>
    <div className="info-strip compact-info" dir="rtl"><div className="info-icon"><ShieldCheck size={19}/></div><div><strong>مهارت اختیاری با اجازهٔ شما</strong><p>نقش‌های پایه بدون نصب مهارت کار می‌کنند. مهارت‌ها فقط دستورالعمل متنی‌اند؛ هیچ کد افزونه‌ای اجرا نمی‌شود و مجوز فایل یا اینترنت نمی‌گیرند.</p></div></div>
    {available.length > 0 && <><div className="section-bar" dir="rtl"><div><span className="mini-label">AVAILABLE STARTER SKILLS</span><h2>مهارت‌های پایهٔ نصب‌نشده</h2></div><span>{faNumber(available.length)} مهارت باقی‌مانده</span></div>
      <div className="skill-grid" dir="rtl">{available.map(skill => {
        const agent = data.agents.find(item => item.id === skill.role)
        return <article className="skill-tile" key={skill.id}><div className="skill-top"><RoleIcon id={skill.role} size={19}/><span className="small-status"><span/>نصب نشده</span></div><h3>{skill.name}</h3><p>{skill.description}</p><div className="skill-foot"><span>{agent?.name}</span><Code2 size={15}/></div></article>
      })}</div></>}
    <div className="section-bar skill-section" dir="rtl"><div><span className="mini-label">INSTALLED SKILLS</span><h2>کتابخانهٔ شما · {faNumber(data.skills.length)} مهارت</h2></div><button type="button" className="outline-button tiny-button" onClick={onImport} disabled={!!busy || preview}><FilePlus2 size={14}/> افزودن فایل مهارت</button></div>
    {duplicateIds.size > 0 && <div className="inline-notice" dir="rtl"><CircleAlert size={16}/> برخی مهارت‌های قبلی نام یا متن یکسان دارند. چیزی خودکار حذف نشده است؛ متن یکسان برای هر نقش فقط یک‌بار به مدل داده می‌شود. موارد را بررسی و در صورت تمایل حذف کنید.</div>}
    {data.skills.length ? <div className="installed-list" dir="rtl">{data.skills.map(skill => <div className="installed-row" key={skill.id}><div className="installed-icon"><Layers3 size={16}/></div><div><strong>{skill.name}</strong><small>{skill.source === 'bundled' ? 'بستهٔ پایه' : 'فایل متنی تأییدشده'} · {skill.roles.map(role => roleName(data, role)).join('، ')}</small>{duplicateIds.has(skill.id) && <span className="duplicate-label">نام یا متن تکراری؛ نیازمند بررسی</span>}<details className="installed-details"><summary>مشاهدهٔ متن مهارت</summary><pre>{skill.content}</pre></details></div><button type="button" className="icon-button delete-button" aria-label={`حذف مهارت ${skill.name}`} onClick={() => onRemove(skill)} disabled={!!busy}><Trash2 size={15}/></button></div>)}</div> : <EmptyState icon={Layers3} title="کتابخانه هنوز خالی است" description="بستهٔ پایه را ببینید و پس از تأیید نصب کنید."/>}
    {preview && <p className="preview-note" dir="rtl">فایل شخصی در پیش‌نمایش دریافت نمی‌شود. نصب بستهٔ پایه اینجا فقط برای نمایش است و روی رایانهٔ شما نصب نمی‌شود.</p>}
  </>
}

function CompanyTasksPage({ data, onCancel, busy }) {
  const job = data.job
  const selectedNames = job.specialists.map(id => roleName(data, id)).join('، ')
  const phase = { discovering: 'شناسایی مدل‌های محلی', selecting: 'آزمون مدل‌های نقش‌ها', executing: 'در حال همکاری تیم', saving: 'در حال ذخیرهٔ حافظه', finished: 'مراحل تمام شد', failed: 'متوقف به‌علت خطا', cancelled: 'متوقف شد' }
  return <>
    <PanelHeading kicker="COMPANY MISSION" title="مأموریت جاری" description="سهم هر متخصص، مدل انتخابی و نتیجهٔ هماهنگ‌شده را ببینید." action={job.status === 'running' ? <button type="button" className="outline-button danger-outline" onClick={() => onCancel(job.id)} disabled={!!busy}><Pause size={14}/> توقف مأموریت</button> : <button type="button" className="outline-button" onClick={() => downloadMission(job)}><Download size={14}/> دریافت متن مأموریت</button>}/>
    <div className="mission-detail" dir="rtl"><div className="mission-header"><div><span className="mini-label">YOUR TEAM MISSION</span><h2>{job.task}</h2><p>همکاران: {selectedNames} · سقف درخواستی هر مرحله {faNumber(job.maxTokens)} توکن</p><p>تعیین همکاران {job.scope === 'auto' ? 'با کلیدواژه‌های درخواست' : job.scope === 'all' ? 'با انتخاب تمام تیم' : 'با انتخاب مستقیم شما'} انجام شده است.</p></div><span className={`status-pill ${job.status === 'done' ? 'ready' : job.status === 'needs_review' ? 'warning' : job.status === 'error' ? 'error' : ''}`}><span/>{jobText[job.status]}</span></div>
      <div className="company-routing" aria-live="polite"><div className="routing-head"><strong>مدل هر عضو</strong><span>{phase[job.phase]}</span></div><p>مدل‌های منتخب پیش از فرستادن مأموریت آزمون می‌شوند. انتخاب خودکار تقریبی است؛ درخواست‌های متخصصان به‌ترتیب اجرا می‌شوند.{job.specialists.length > 1 && ' یک بازبین از نقش‌های حاضر بر پایهٔ بیشترین هم‌پوشانی انتخاب می‌شود.'}</p>
        <div className="company-route-list">{[...job.specialists, 'arena'].map(agentId => {
          const route = job.routes[agentId]
          return <div className="company-route" key={agentId}><div><strong>{roleName(data, agentId)}</strong><span>{route.phase === 'waiting' ? 'در انتظار' : route.phase === 'testing' ? 'در حال آزمون' : route.phase === 'selected' ? 'انتخاب شد' : route.phase === 'cancelled' ? 'متوقف شد' : 'انتخاب ناموفق'}</span></div>
            {route.model && <p><bdi>{route.model}</bdi> · {route.provider} · {route.mode === 'manual' ? 'دستی' : 'خودکار'}</p>}
            {route.reason && <small>{route.reason}</small>}
            {route.attempts.length > 0 && <details><summary>آزمون‌ها · {faNumber(route.attempts.length)}</summary>{route.attempts.map((attempt, index) => <div className="route-attempt" key={`${attempt.id}-${index}`}><bdi>{attempt.model}</bdi><span>{attempt.status === 'selected' ? attempt.reused ? 'آزمون همین مأموریت استفاده شد' : 'پاسخ داد' : attempt.status === 'testing' ? 'در حال آزمون' : attempt.status === 'cancelled' ? 'متوقف شد' : 'ناموفق'}</span>{attempt.error && <small>{attempt.error}</small>}</div>)}</details>}
          </div>
        })}</div>
        {job.sharedModels.length > 0 && <p className="shared-model-note">مدل مشترک: {job.sharedModels.map(group => `${group.model} بین ${group.agents.map(id => roleName(data, id)).join(' و ')}`).join('؛ ')}. نقش‌ها و حافظه جدا هستند، اما مدل مستقل برای همه موجود یا انتخاب نشده است.</p>}
      </div>
      {job.error && <div className="inline-error" role="alert"><CircleAlert size={16}/>{job.error}</div>}
      {job.warning && <div className="inline-notice" role="status"><CircleAlert size={16}/>{job.warning}</div>}
      {job.contextWarning && <div className="inline-notice" role="status"><CircleAlert size={16}/>{job.contextWarning}</div>}
      {job.outputWarning && <div className="inline-notice" role="status"><CircleAlert size={16}/>{job.outputWarning}</div>}
      {job.memoryWarning && <div className="inline-notice" role="status"><CircleAlert size={16}/>{job.memoryWarning}</div>}
      <div className="timeline">{job.steps.map((step, index) => <div className="timeline-row" key={step.id}><div className={`timeline-marker ${step.status} ${step.duplicateOf ? 'repeated' : ''}`}>{step.duplicateOf ? <CircleAlert size={13}/> : step.status === 'done' ? <Check size={13}/> : step.status === 'running' ? <LoaderCircle size={13} className="spin"/> : faNumber(index + 1)}</div><div className="timeline-content"><div><strong>{step.title}</strong><span>{step.duplicateOf ? `${step.duplicateKind === 'exact' ? 'متن یکسان' : 'شباهت متنی زیاد'} با مرحلهٔ ${faNumber(step.duplicateOf)}` : stepText[step.status]}</span></div>
        {step.model && <p className="step-model">مدل: <bdi>{step.model}</bdi> · {step.provider}</p>}
        {step.repeatedListItems && <p className="context-label">دست‌کم یک مورد فهرست در همین پاسخ تکرار شده است.</p>}{step.repeatedPhrase && <p className="context-label">احتمال تکرار پیاپی یک عبارت در همین پاسخ شناسایی شد.</p>}{step.outputLimited && <p className="context-label">پاسخ این مرحله ممکن است به علت محدودیت طول یا پالایش ناتمام باشد.</p>}{step.truncatedPrevious?.length > 0 && <p className="context-label">خروجی کامل مراحل {step.truncatedPrevious.map(faNumber).join('، ')} به این مرحله ارسال نشد.</p>}{step.output && <details open={step.id === 'synthesis'}><summary>مشاهدهٔ خروجی متنی</summary><pre>{step.output}</pre></details>}</div></div>)}</div>
    </div>
    <p className="fine-print" dir="rtl">پاسخ‌های متخصصان متنی‌اند و خودکار اجرا نمی‌شوند. استودیوی تصویر جداگانه و دستی است؛ مدل عکس را نمی‌بیند و تصویر مولد ندارد. متخصص اینستاگرام به حساب متصل نیست. گزیدهٔ مأموریت‌های تمام‌شده، جداگانه برای هر متخصص نگه داشته می‌شود؛ ذخیرهٔ دائمی فقط با تأیید شما فعال است.</p>
  </>
}

function TasksPage({ data, onCancel, busy }) {
  const job = data.job
  if (job?.workflow === 'company') return <CompanyTasksPage data={data} onCancel={onCancel} busy={busy}/>
  return <>
    <PanelHeading kicker="MISSION CONTROL" title="مأموریت جاری" description="فقط آخرین مأموریت این نشست و خروجی واقعی مراحل آن نمایش داده می‌شود؛ سابقهٔ دائمی وجود ندارد." action={job?.status === 'running' ? <button type="button" className="outline-button danger-outline" onClick={() => onCancel(job.id)} disabled={!!busy}><Pause size={14}/> توقف مأموریت</button> : job ? <button type="button" className="outline-button" onClick={() => downloadMission(job)}><Download size={14}/> دریافت متن مأموریت</button> : null}/>
    {!job ? <div className="task-empty"><EmptyState icon={Waypoints} title="مأموریتی در جریان نیست" description="درخواستتان را بنویسید؛ مدل را انتخاب کنید یا انتخاب خودکار را نگه دارید."/></div> : <div className="mission-detail" dir="rtl"><div className="mission-header"><div><span className="mini-label">CURRENT MISSION</span><h2>{job.task}</h2><p>{job.provider || 'موتور محلی'} · <span dir="ltr">{job.model || (job.status === 'running' ? 'در حال انتخاب' : 'مدلی انتخاب نشد')}</span> · سقف درخواستی {faNumber(job.maxTokens)} توکن در هر مرحله · فقط در این نشست</p></div><span className={`status-pill ${job.status === 'done' ? 'ready' : job.status === 'needs_review' ? 'warning' : job.status === 'error' ? 'error' : ''}`}><span/>{jobText[job.status]}</span></div>
      {job.routing && <div className="routing-box" aria-live="polite"><div className="routing-head"><strong>{job.routing.mode === 'auto' ? 'انتخاب خودکار مدل' : 'انتخاب دستی مدل'}</strong><span>{routeText[job.routing.phase]}</span></div>{job.routing.phase === 'selected' && job.model && <div className="selected-model-line"><span>مدل منتخب</span><strong dir="ltr">{job.model}</strong><small>{job.provider}</small></div>}{job.routing.mode === 'auto' && <p>موضوع حدسی: {job.routing.topic}{Number.isInteger(job.routing.considered) ? ` · ${faNumber(job.routing.considered)} نامزد محلی` : ''} · رتبه‌بندی بر اساس نشانه‌های متن، نام و اندازهٔ اسمی مدل است، نه تضمین بهترین مدل.</p>}{job.routing.reason && <p>{job.routing.reason}</p>}{job.routing.attempts.length > 0 && <details><summary>وضعیت آزمون مدل‌ها · {faNumber(job.routing.attempts.length)}</summary>{job.routing.attempts.map((attempt, index) => <div className="route-attempt" key={`${attempt.id}-${index}`}><bdi>{attempt.model}</bdi><span>{attempt.status === 'selected' ? 'پاسخ داد و انتخاب شد' : attempt.status === 'testing' ? 'در حال آزمون' : attempt.status === 'cancelled' ? 'متوقف شد' : 'پاسخ معتبر نداد'}</span>{attempt.error && <small>{attempt.error}</small>}</div>)}</details>}</div>}
      {job.error && <div className="inline-error"><CircleAlert size={16}/>{job.error}</div>}
      {job.warning && <div className="inline-notice" role="status"><CircleAlert size={16}/>{job.warning}</div>}
      {job.contextWarning && <div className="inline-notice" role="status"><CircleAlert size={16}/>{job.contextWarning}</div>}
      {job.outputWarning && <div className="inline-notice" role="status"><CircleAlert size={16}/>{job.outputWarning}</div>}
      <div className="timeline">{job.steps.map((step, index) => <div className="timeline-row" key={step.id}><div className={`timeline-marker ${step.status} ${step.duplicateOf ? 'repeated' : ''}`}>{step.duplicateOf ? <CircleAlert size={13}/> : step.status === 'done' ? <Check size={13}/> : step.status === 'running' ? <LoaderCircle size={13} className="spin"/> : faNumber(index + 1)}</div><div className="timeline-content"><div><strong>{step.title}</strong><span>{step.duplicateOf ? `${step.duplicateKind === 'exact' ? 'متن یکسان' : 'شباهت متنی زیاد'} با مرحلهٔ ${faNumber(step.duplicateOf)}` : stepText[step.status]}</span></div>{step.repeatedListItems && <p className="context-label">دست‌کم یک مورد فهرست در همین پاسخ تکرار شده است.</p>}{step.repeatedPhrase && <p className="context-label">احتمال تکرار پیاپی یک عبارت در همین پاسخ شناسایی شد.</p>}{step.outputLimited && <p className="context-label">پاسخ این مرحله ممکن است به علت محدودیت طول یا پالایش ناتمام باشد.</p>}{step.truncatedPrevious?.length > 0 && <p className="context-label">خروجی کامل مراحل {step.truncatedPrevious.map(faNumber).join('، ')} به این مرحله ارسال نشد.</p>}{step.output && <details open={step.id === 'synthesis'}><summary>مشاهدهٔ خروجی متنی</summary><pre>{step.output}</pre></details>}</div></div>)}</div>
    </div>}
    <p className="fine-print" dir="rtl">بررسی شباهت مراحل، فهرست‌ها و عبارت‌های تکراری صرفاً ظاهری است؛ ممکن است تکرار دیگری را تشخیص ندهد یا استفادهٔ بجا از متن قبلی را علامت بزند. تفاوت خروجی‌ها تضمین کیفیت نیست. موتور مدل نیز ممکن است زمینه را محدود کند. خروجی خودکار اجرا یا در فایل ذخیره نمی‌شود.</p>
  </>
}

function ResourcePage({ hardware, onInspect, busy, preview }) {
  const used = hardware ? Math.max(0, hardware.totalMemory - hardware.freeMemory) : 0
  const percent = hardware?.totalMemory ? Math.round(used / hardware.totalMemory * 100) : 0
  return <>
    <PanelHeading kicker="DEVICE RESOURCES" title="منابع دستگاه" description="وضعیت CPU و حافظه را با اجازهٔ شما بررسی کنید." action={<button type="button" className="primary-button compact" onClick={onInspect} disabled={!!busy || preview}><ScanLine size={15}/> بررسی منابع</button>}/>
    <div className="resource-hero" dir="rtl"><div className="resource-art"><Cpu size={38} strokeWidth={1.1}/><span className="resource-ring"/></div><div><span className="mini-label">LOCAL COMPUTE</span><h2>توان دستگاه، با اختیار شما</h2><p>اجرای مدل از CPU و RAM استفاده می‌کند. GPU و مصرف واقعی مدل توسط موتور محلی مدیریت می‌شود؛ دیسک به‌تنهایی توان پردازش ایجاد نمی‌کند.</p></div></div>
    {preview && <div className="inline-notice" dir="rtl"><CircleAlert size={16}/> این پیش‌نمایش به سخت‌افزار رایانهٔ ویندوز شما دسترسی ندارد.</div>}
    {hardware ? <div className="resource-grid" dir="rtl"><div className="surface-card"><span className="mini-label">SYSTEM MEMORY</span><h3>حافظهٔ دستگاه</h3><div className="resource-number">{formatMemory(used)} <small>/ {formatMemory(hardware.totalMemory)}</small></div><div className="progress-track"><i style={{ width: `${percent}%` }}/></div><p>{faNumber(percent)}٪ استفاده‌شده · {formatMemory(hardware.freeMemory)} آزاد</p><p>حافظهٔ فرایند اصلی میز کار: {formatProcessMemory(hardware.processMemory)}؛ موتور مدل و فرایندهای دیگر جدا هستند.</p><p>زمان بررسی: {new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(hardware.inspectedAt))}</p></div><div className="surface-card"><span className="mini-label">PROCESSOR</span><h3>پردازنده</h3><div className="resource-number">{faNumber(hardware.cpuCount)} <small>پردازندهٔ منطقی</small></div><p dir="ltr">{hardware.cpuName || 'CPU'}</p><p>برای درخواست Ollama حداکثر ۴ رشته پیشنهاد می‌شود؛ موتور می‌تواند تنظیمات خودش را اعمال کند.</p></div></div> : <div className="task-empty compact-empty"><EmptyState icon={Cpu} title="هنوز بررسی نشده" description="هیچ فهرست فایل شخصی خوانده نمی‌شود؛ تنها اطلاعات کلی منابع نمایش داده خواهد شد."/></div>}
  </>
}

function DetailPanel({ data, selectedAgent, onPage, onDirect, modelId, setModelId, scope, setScope, maxTokens, setMaxTokens, prompt, setPrompt, onRun, onCancel, busy }) {
  const agent = data.company.specialists.find(item => item.id === selectedAgent) || data.agents[0]
  const localModels = data.models.filter(model => model.kind === 'local' && !model.remote)
  const ready = localModels.filter(model => model.status === 'ready')
  const model = localModels.find(item => item.id === modelId)
  const installed = data.skills.filter(skill => skill.roles?.includes(agent.id)).length
  const job = data.job
  const done = job ? job.steps.filter(step => step.status === 'done').length : 0
  const canRun = !!prompt.trim() && (modelId === 'auto' || !!model) && job?.status !== 'running' && data.environment !== 'preview'
  return <aside className="detail-panel" dir="rtl">
    <div className="composer-heading"><span><Sparkles size={16}/> درخواست به تیم</span><span>YOUR COMPANY</span></div>
    <form className="composer" aria-label="ارسال درخواست به تیم" onSubmit={event => { event.preventDefault(); if (canRun && !busy) onRun() }}>
      <textarea id="mission-text" value={prompt} onChange={event => setPrompt(event.target.value)}
        onKeyDown={event => {
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            if (canRun && !busy) onRun()
          }
        }}
        maxLength={6000} rows={3} placeholder="مسئله را برای تیم خود بنویسید..." aria-label="متن مأموریت آرنا" aria-describedby="mission-shortcuts"/>
      <div className="composer-recipient"><label htmlFor="mission-scope">گیرندهٔ مأموریت</label><select id="mission-scope" value={scope} onChange={event => setScope(event.target.value)} disabled={job?.status === 'running'}><option value="auto">متخصصان مرتبط · خودکار</option><option value="all">جلسه با هر پنج متخصص</option>{data.company.specialists.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}<option value="classic">فرایند قبلی سه‌نقشی</option></select></div>
      <div className="composer-bottom"><div className="select-wrap"><select aria-label="مدل مأموریت" value={modelId} disabled={job?.status === 'running'} onChange={event => setModelId(event.target.value)}><option value="auto">مدل اصلی · انتخاب خودکار</option>{localModels.map(item => <option value={item.id} key={item.id}>{item.model} · {statusText[item.status]}</option>)}</select><ChevronDown size={12}/></div>{job?.status === 'running' ? <button type="button" className="send-button stop" onClick={() => onCancel(job.id)} disabled={!!busy} aria-label="توقف مأموریت"><Pause size={15}/> توقف</button> : <button type="submit" className="send-button" disabled={!canRun || !!busy} aria-label="شروع مأموریت"><ArrowUpLeft size={17}/> ارسال</button>}</div>
      <div className="composer-options"><label htmlFor="token-limit">سقف درخواستی هر مرحله</label><select id="token-limit" value={maxTokens} onChange={event => setMaxTokens(Number(event.target.value))} disabled={job?.status === 'running'}>{[256, 384, 512, 1024].map(value => <option value={value} key={value}>{faNumber(value)} توکن</option>)}</select></div>
    </form>
    <p className="composer-shortcut" id="mission-shortcuts">Enter برای خط جدید؛ Ctrl یا ⌘ همراه Enter برای ارسال.</p>
    <div className="composer-hint">{data.environment === 'preview' ? 'پیش‌نمایش به مدل یا دستگاه شما متصل نیست.' : modelId === 'auto' ? 'بعد از ارسال، مدل‌های محلی به‌طور تقریبی انتخاب و آزموده می‌شوند.' : 'مدل اصلی دستی است؛ هر متخصص می‌تواند در صفحهٔ ایجنت‌ها انتخاب جداگانه داشته باشد.'}<br/>گزیدهٔ دو کار تمام‌شدهٔ هر متخصص {data.company.memoryPersisted ? 'بدون رمزگذاری روی این دستگاه ذخیره می‌شود' : 'فقط در حافظهٔ همین نشست می‌ماند'} و از صفحهٔ ایجنت‌ها پاک می‌شود. موتور و مدل باید از قبل آماده باشند.</div>
    <div className="divider composer-divider"/>
    <div className="detail-topline"><span className="mini-label">TEAM OVERVIEW</span><button type="button" className="icon-button" onClick={() => onPage('agents')} aria-label="مشاهده ایجنت‌ها"><MoreHorizontal size={17}/></button></div>
    <div className="profile-row"><RoleIcon id={agent.id} size={22}/><div><h2>{agent.name}</h2><p>{agent.role}</p></div><span className="profile-chip">{agent.id === 'arena' ? 'مدیر' : 'متخصص'}</span></div>
    <p className="profile-description">{agent.id === 'arena' ? 'هماهنگی متخصصان و جمع‌بندی سهم هر نفر را در یک جریان قابل مشاهده بر عهده دارد.' : agent.description}</p>
    <p className="profile-personality"><strong>سبک کاری: </strong>{agent.id === 'arena' ? 'بی‌طرف و شواهد‌محور؛ با بیان اختلاف‌ها و عدم‌قطعیت' : agent.personality}</p>
    {agent.capability && <p className="profile-limit">{agent.capability}</p>}
    <div className="detail-status"><span><i className={installed ? 'active' : ''}/>{agent.memory ? `${faNumber(agent.memory.length)} گزیدهٔ حافظه · ` : ''}{installed ? `${faNumber(installed)} مهارت اختیاری` : 'نقش پایه'}</span><button type="button" onClick={() => onPage(agent.id === 'arena' ? 'skills' : 'agents')}>مشاهده <ChevronLeft size={13}/></button></div>
    {agent.id !== 'arena' && <button type="button" className="text-button profile-direct" onClick={() => onDirect(agent.id)}>درخواست مستقیم از این متخصص <ArrowLeft size={13}/></button>}
    <div className="divider"/>
    <div className="panel-section-title"><div><span className="mini-label">WORKSPACE OVERVIEW</span><h3>وضعیت میز کار</h3></div><Activity size={15}/></div>
    <div className="metric-grid"><Metric icon={Bot} value={data.company.specialists.length} label="متخصص" tone="violet"/><Metric icon={BrainCircuit} value={ready.length} label="مدل آزموده‌شده"/><Metric icon={Layers3} value={data.skills.length} label="مهارت اختیاری" tone="mint"/><Metric icon={Waypoints} value={job?.status === 'running' ? 1 : 0} label="مأموریت فعال" tone="gold"/></div>
    <div className="divider"/>
    <div className="panel-section-title"><div><span className="mini-label">LIVE ACTIVITY</span><h3>پیگیری آرنا</h3></div><button type="button" className="mini-link" onClick={() => onPage('tasks')}>جزئیات <ChevronLeft size={13}/></button></div>
    {job ? <button type="button" className="activity-card" onClick={() => onPage('tasks')}><span className="activity-icon"><Activity size={16}/></span><span><strong>{jobText[job.status]}</strong><small>{faNumber(done)} از {faNumber(job.steps.length)} پاسخ دریافت شد</small></span><ChevronLeft size={15}/></button> : <div className="activity-empty"><span className="activity-icon"><Activity size={16}/></span><span><strong>هنوز مأموریتی نیست</strong><small>اولین درخواست را به تیم بسپارید</small></span></div>}

  </aside>
}

function Modal({ modal, onClose, onConfirm, busy }) {
  useEffect(() => {
    if (!modal) return
    const handle = event => { if (event.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [modal, busy, onClose])
  if (!modal) return null
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose() }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" dir="rtl"><div className="modal-title-row"><div className="modal-symbol"><ShieldCheck size={20}/></div><div><span className="mini-label">OWNER APPROVAL</span><h2 id="modal-title">{modal.title}</h2></div><button type="button" className="icon-button" onClick={onClose} disabled={!!busy} aria-label="بستن"><X size={18}/></button></div><div className="modal-body">{modal.body}</div><div className="modal-actions"><button type="button" className="outline-button" onClick={onClose} disabled={!!busy}>انصراف</button><button type="button" className={`primary-button ${modal.danger ? 'danger' : ''}`} onClick={onConfirm} disabled={!!busy}>{busy ? <LoaderCircle size={15} className="spin"/> : <Check size={15}/>} {modal.confirmLabel || 'تأیید'}</button></div></section></div>
}

export default function App() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [page, setPage] = useState('overview')
  const [selectedAgent, setSelectedAgent] = useState('arena')
  const [modelId, setModelId] = useState('auto')
  const [scope, setScope] = useState('auto')
  const [maxTokens, setMaxTokens] = useState(384)
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState('')
  const [modal, setModal] = useState(null)
  const [toast, setToast] = useState('')
  const [hardware, setHardware] = useState(null)
  const [importDraft, setImportDraft] = useState(null)
  const inputRef = useRef(null)
  const preview = data?.environment === 'preview'

  useEffect(() => {
    let alive = true
    call('snapshot').then(async initial => {
      if (!alive) return
      setData(initial)
      if (initial.environment === 'desktop') {
        setBusy('models.scan')
        try { const scanned = await call('models.scan'); if (alive) setData(scanned) } catch { /* owner can retry */ }
        finally { if (alive) setBusy('') }
      }
    }).catch(err => { if (alive) setError(err.message) })
    return () => { alive = false }
  }, [])
  useEffect(() => {
    if (data?.job?.status !== 'running' && data?.modelPull?.status !== 'running' &&
        data?.webProject?.run?.status !== 'running' && data?.webProject?.command?.status !== 'running') return
    const timer = setInterval(() => { call('snapshot').then(setData).catch(() => {}) }, 1200)
    return () => clearInterval(timer)
  }, [data?.job?.id, data?.job?.status, data?.modelPull?.id, data?.modelPull?.status,
    data?.webProject?.run?.id, data?.webProject?.run?.status, data?.webProject?.command?.id, data?.webProject?.command?.status])
  useEffect(() => {
    if (!data) return
    if (modelId !== 'auto' && !data.models.some(model => model.kind === 'local' && !model.remote && model.id === modelId)) setModelId('auto')
  }, [data, modelId])
  useEffect(() => { if (!toast) return; const id = setTimeout(() => setToast(''), 5000); return () => clearTimeout(id) }, [toast])

  async function act(method, payload = {}, success = '', busyLabel = method) {
    setBusy(busyLabel)
    try {
      const value = await call(method, payload)
      if (value?.agents) setData(value)
      if (success) setToast(success)
      return value
    } catch (err) {
      // A failed inference updates the provider's real status to error.
      if (method === 'models.test') { try { setData(await call('snapshot')) } catch { /* keep last snapshot */ } }
      setToast(err.message || 'عملیات انجام نشد.')
      return null
    } finally { setBusy('') }
  }
  function showInfo(text) { setToast(text) }
  function openStarter() {
    const available = data.starterSkills.filter(starter => !data.skills.some(skill => skill.id === starter.id))
    if (!available.length) return
    setModal({ title: 'نصب بستهٔ مهارت‌های پایه', confirmLabel: 'تأیید و نصب',
      body: <><p>{faNumber(available.length)} دستورالعمل نصب‌نشدهٔ زیر به نقش‌های مشخص‌شده افزوده می‌شوند. کد خارجی اجرا یا مجوزی صادر نمی‌شود.</p><div className="modal-skill-list">{available.map(skill => <details key={skill.id}><summary><strong>{skill.name}</strong><span>{data.agents.find(agent => agent.id === skill.role)?.name}</span></summary><p>{skill.content}</p></details>)}</div>{preview && <p className="modal-note">در پیش‌نمایش، این نصب موقتی است و به ویندوز شما منتقل نمی‌شود.</p>}</>,
      action: () => act('skills.installStarter', { approved: true }, 'مهارت‌های پایهٔ باقی‌مانده نصب شدند.') })
  }
  async function onFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!/\.(md|txt)$/i.test(file.name) || file.size > 48000) return showInfo('فقط فایل متنی MD یا TXT تا اندازهٔ مجاز پذیرفته می‌شود.')
    const content = await file.text()
    if (!content.trim() || content.length > 12000) return showInfo('متن مهارت باید حداکثر ۱۲٬۰۰۰ نویسه باشد.')
    setImportDraft({ name: file.name.replace(/\.(md|txt)$/i, '').slice(0, 80), content, roles: ['analyst'] })
  }
  function removeSkill(skill) {
    setModal({ title: 'حذف مهارت', confirmLabel: 'حذف مهارت', danger: true,
      body: <p>مهارت «{skill.name}» از کتابخانهٔ این میز کار حذف می‌شود. فایل اصلی انتخاب‌شده حذف نمی‌شود.</p>,
      action: () => act('skills.remove', { id: skill.id, approved: true }, 'مهارت حذف شد.') })
  }
  function scan() {
    if (preview) return showInfo('شناسایی مدل‌ها فقط در برنامهٔ محلی ویندوز انجام می‌شود.')
    void act('models.scan', {}, 'جست‌وجوی مدل‌های محلی انجام شد.')
  }
  function pullModel(model) {
    setModal({ title: 'دریافت مدل با Ollama', confirmLabel: 'تأیید و شروع دریافت',
      body: <><p>Ollama مدل <bdi>{model.label}</bdi> را از اینترنت دریافت و روی دستگاه ذخیره می‌کند. حجم تقریبی {model.size} است و ممکن است تغییر کند؛ اجرای آن به حافظهٔ بیشتری نیاز دارد.</p><p className="modal-note">بدون تأیید شما دریافتی انجام نمی‌شود. توقف ممکن است فوراً دانلود را متوقف نکند و فایل ناقص در پوشهٔ Ollama باقی بماند. برنامه موتور Ollama را نصب نمی‌کند.</p></>,
      action: () => act('models.pull', { modelId: model.id, approved: true }, 'درخواست دریافت به Ollama سپرده شد.') })
  }
  function runJob() {
    if (modelId !== 'auto' && !data.models.some(model => model.kind === 'local' && !model.remote && model.id === modelId)) {
      return showInfo('مدل انتخاب‌شده موجود نیست؛ دوباره جست‌وجو کنید یا انتخاب خودکار را برگزینید.')
    }
    const replacing = Boolean(data.job)
    const submit = async () => {
      const method = scope === 'classic' ? 'job.start' : 'company.start'
      const result = await act(method, { task: prompt, modelId, scope: scope === 'classic' ? undefined : scope, maxTokens, replacePrevious: replacing }, 'مأموریت به مرکز پردازش سپرده شد.')
      if (result) { setPrompt(''); setPage('tasks') }
      return result
    }
    if (replacing) setModal({ title: 'شروع مأموریت جدید', confirmLabel: 'تأیید و شروع',
      body: <p className="modal-note">خروجی قبلی مأموریت به‌طور کامل جایگزین می‌شود. گزیدهٔ حداکثر دو مأموریت تمام‌شدهٔ هر متخصص {data.company.memoryPersisted ? 'بدون رمزگذاری روی این دستگاه ذخیره می‌شود' : 'در حافظهٔ همین نشست می‌ماند'} و از صفحهٔ ایجنت‌ها قابل مشاهده و پاک‌کردن است.</p>, action: submit })
    else void submit()
  }
  function configureAgent(agentId, modelId) {
    void act('company.configure', { agentId, modelId }, 'انتخاب مدل متخصص برای همین نشست ثبت شد.')
  }
  function directAgent(agentId) {
    setSelectedAgent(agentId)
    setScope(agentId)
    setToast('گیرندهٔ درخواست به متخصص انتخاب‌شده تغییر کرد.')
    document.getElementById('mission-text')?.focus()
  }
  function clearAgentMemory(agent) {
    setModal({ title: 'پاک‌کردن حافظهٔ متخصص', confirmLabel: 'پاک‌کردن حافظه', danger: true,
      body: <p>گزیده‌های حافظهٔ «{agent.name}» پاک می‌شوند{data.company.memoryPersisted ? ' و از فایل محلی نیز حذف خواهند شد' : ''}. خروجی مأموریت جاری تغییر نمی‌کند.</p>,
      action: () => act('company.memory.clear', { agentId: agent.id, approved: true }, 'حافظهٔ این متخصص پاک شد.') })
  }
  function toggleMemoryPersistence(enabled) {
    setModal({ title: enabled ? 'فعال‌سازی حافظهٔ دائمی' : 'خاموش‌کردن حافظهٔ دائمی', confirmLabel: enabled ? 'تأیید و ذخیره' : 'حذف حافظهٔ ذخیره‌شده', danger: !enabled,
      body: enabled
        ? <><p>گزیدهٔ حداکثر دو درخواست و پاسخ هر متخصص، از جمله حافظهٔ فعلی، بدون رمزگذاری در فایل محلی تنظیمات میز کار ذخیره و در درخواست‌های بعدی همان متخصص استفاده می‌شود.</p><p className="modal-note">متن ممکن است در پاسخ متخصص و خروجی مشترک بازگو شود. موتور مدل نیز ممکن است گزارش خود را داشته باشد. فقط اگر با ذخیرهٔ این اطلاعات روی دستگاه موافقید، تأیید کنید.</p></>
        : <p>گزیده‌های ذخیره‌شده از فایل محلی حذف می‌شوند؛ حافظهٔ فعلی تا پایان این نشست در برنامه باقی می‌ماند. مهارت‌ها و خروجی فعلی حذف نمی‌شوند.</p>,
      action: () => act('company.memory.persist', { enabled, approved: true }, enabled ? 'حافظهٔ دائمی محلی فعال شد.' : 'حافظهٔ دائمی خاموش و گزیده‌های فایل حذف شدند.') })
  }
  function selectProjectFolder() {
    setModal({ title: 'انتخاب پوشهٔ پروژه', confirmLabel: 'ادامه و انتخاب پوشه',
      body: <><p>پوشهٔ مشخص وب را در پنجرهٔ ویندوز انتخاب کنید. پس از شروع و تأیید مأموریت، برنامه ممکن است فایل‌های متنی مجاز همین پوشه را بخواند و تغییر دهد.</p><p className="modal-note">انتخاب پوشهٔ جدید، سابقهٔ بازگردانی نشست فعلی را پاک می‌کند؛ فایل‌های قبلی حذف نمی‌شوند. محافظ مسیر sandbox نیست. پیش از کار پشتیبان بگیرید و اطلاعات محرمانه را از پروژه جدا کنید.</p></>,
      action: () => act('project.select', { approved: true }) })
  }
  function startProject({ task, modelId: projectModel, mode }) {
    if (!task.trim() || !data.webProject?.project) return showInfo('پوشه و درخواست پروژه را مشخص کنید.')
    const folder = data.webProject.project.path
    setModal({ title: 'شروع کار روی پروژه', confirmLabel: 'تأیید و شروع کار',
      body: <><p>پوشهٔ انتخاب‌شده: <bdi dir="ltr">{folder}</bdi></p><p>{mode === 'review' ? 'پیش از هر تغییر، متن قبلی و پیشنهادی برای تأیید شما نمایش داده می‌شود.' : 'در حالت خودکار، فایل‌های عادی بدون تأیید جداگانه نوشته می‌شوند. فایل‌های تنظیمات تشخیص‌داده‌شده همچنان تأیید می‌خواهند؛ این تشخیص کامل نیست.'}</p><p className="modal-note">متن درخواست و محتوای فایل‌های خوانده‌شده به موتور انتخابی فرستاده می‌شود؛ فایل مجاز هم ممکن است محرمانه باشد. تغییرات پیش از توقف باقی می‌مانند. آزمون، نصب و اجرای کد خودکار نیستند. گزارش قبلی این صفحه جایگزین می‌شود.</p></>,
      action: () => act('project.start', { task, modelId: projectModel, mode, approved: true }, 'مأموریت پروژه آغاز شد؛ نتیجه را بازبینی کنید.') })
  }
  function undoProjectChange() {
    const last = data.webProject?.project?.changes?.at(-1)
    if (!last) return showInfo('تغییری برای بازگرداندن وجود ندارد.')
    setModal({ title: 'بازگرداندن آخرین تغییر', confirmLabel: 'تأیید بازگردانی', danger: true,
      body: <><p>فایل <bdi dir="ltr">{last.path}</bdi> {last.created ? 'توسط سایویس ساخته شده و با این کار حذف می‌شود' : 'به متن پیش از آخرین تغییر سایویس برمی‌گردد'}.</p><p className="modal-note">اگر فایل بعداً تغییر کرده باشد، بازگردانی انجام نمی‌شود. پوشه‌های ساخته‌شده یا تغییرات فرمان‌های دستی به‌طور خودکار حذف یا بازگردانده نمی‌شوند.</p></>,
      action: () => act('project.undo', { approved: true }, 'آخرین تغییر این نشست بازگردانده شد.') })
  }
  function runProjectCommand(spec) {
    const folder = data.webProject?.project?.path
    if (!folder) return showInfo('ابتدا پوشهٔ پروژه را انتخاب کنید.')
    setModal({ title: 'تأیید اجرای فرمان پروژه', confirmLabel: 'تأیید و اجرای فرمان', danger: true,
      body: <><p>فرمان <bdi dir="ltr">{spec.label}</bdi> در پوشهٔ <bdi dir="ltr">{folder}</bdi> آغاز می‌شود.</p><p className="modal-note"><strong>این اجرا sandbox نیست:</strong> کد پروژه و ابزارها ممکن است با مجوز شما به بیرون پوشه، فایل‌های شخصی و اینترنت دسترسی پیدا کنند یا فایل‌ها را تغییر دهند. توقف ممکن است فرایندهای فرزند را نبندد. فقط پروژهٔ مورد اعتماد را اجرا کنید.</p>{spec.downloadExpected && <p>این نصب به شبکه و فضای دیسک نیاز دارد و با <bdi dir="ltr">--ignore-scripts</bdi> اجرا می‌شود؛ ممکن است بعضی وابستگی‌ها به همین علت به‌درستی نصب نشوند.</p>}</>,
      action: () => act('project.command.start', { commandId: spec.id, approved: true }, 'فرمان پروژه آغاز شد؛ خروجی را بررسی کنید.') })
  }
  function inspectHardware() {
    setModal({ title: 'اجازهٔ بررسی منابع', confirmLabel: 'تأیید و بررسی',
      body: <><p>فقط مقدار کل و آزاد RAM، تعداد و نام پردازنده و حافظهٔ همین برنامه خوانده می‌شود.</p><p className="modal-note">فایل‌های شخصی، محتوای حافظه و اطلاعات GPU خوانده نمی‌شوند. موتور مدل استفاده از GPU را خودش مدیریت می‌کند.</p></>,
      action: async () => { const result = await act('hardware.inspect', { approved: true }); if (result) { setHardware(result); setToast('وضعیت منابع بررسی شد.') } return result } })
  }
  async function confirmModal() {
    const result = await modal?.action?.()
    if (result) setModal(null)
  }
  async function installImported() {
    if (!importDraft?.name.trim() || !importDraft.roles.length) return showInfo('نام و حداقل یک ایجنت را مشخص کنید.')
    const result = await act('skills.installText', { ...importDraft, approved: true }, 'مهارت متنی نصب شد.')
    if (result) setImportDraft(null)
  }

  if (error) return <div className="fatal" dir="rtl"><CircleAlert/><h1>میز کار باز نشد</h1><p>{error}</p></div>
  if (!data) return <div className="loading-screen"><Logo/><LoaderCircle className="spin" size={18}/><span>در حال آماده‌سازی سایویس...</span></div>

  const today = new Intl.DateTimeFormat('fa-IR', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date())
  const pageName = navigation.find(item => item.id === page)?.label
  const otherBusy = (data.job?.status === 'running' ? 'job' : '') || (data.modelPull?.status === 'running' ? 'pull' : '')
  const projectBusy = (data.webProject?.run?.status === 'running' ? 'project' : '') || (data.webProject?.command?.status === 'running' ? 'command' : '')
  const editingBusy = busy || otherBusy || projectBusy
  return <div className="app-shell">
    <header className="topbar"><div className="top-brand"><Logo/><div><strong>SAYVIS<span>.</span></strong><small>NEURAL COMMAND CENTER</small></div></div><div className="top-breadcrumb" dir="rtl"><span>میز کار</span><ChevronLeft size={12}/><strong>{pageName}</strong></div><div className="top-right"><span className="header-date">{today}</span><span className="header-separator"/><span className="header-status"><i/> {preview ? 'پیش‌نمایش' : 'میز کار محلی'}</span><div className="avatar-dot"><Fingerprint size={16}/></div></div></header>
    {preview && <div className="preview-banner" dir="rtl"><CircleAlert size={14}/><span>پیش‌نمایش رابط ویندوز است؛ به مدل‌ها یا سخت‌افزار رایانهٔ شما وصل نیست و اطلاعات حساس وارد نکنید.</span><span className="preview-tag">PREVIEW</span></div>}
    <div className="app-body"><nav className="side-nav" aria-label="منوی اصلی">{navigation.map(item => <button type="button" key={item.id} className={`nav-item ${page === item.id ? 'active' : ''}`} onClick={() => setPage(item.id)} aria-label={item.label} aria-current={page === item.id ? 'page' : undefined}><item.icon size={19} strokeWidth={1.55}/><span>{item.label}</span></button>)}<div className="nav-bottom"><span className="nav-divider"/><div className="nav-secure" title="محدود به دسترسی‌های تأییدشده"><LockKeyhole size={16}/></div></div></nav>
      <main className={`work-area${page === 'overview' ? ' work-area-overview' : ''}`}><div className="main-column" dir="rtl">
        {page === 'overview' && <NetworkStage data={data} selectedAgent={selectedAgent} onSelect={setSelectedAgent} onPage={setPage}/>}
        {page === 'agents' && <AgentPage data={data} selectedAgent={selectedAgent} onSelect={setSelectedAgent} onSkills={() => setPage('skills')} onConfigure={configureAgent} onDirect={directAgent} onClearMemory={clearAgentMemory} onToggleMemory={toggleMemoryPersistence} onOpenStudio={() => setPage('visual')} busy={editingBusy} preview={preview}/>}
        {page === 'project' && <WebProject data={data} preview={preview} busy={busy} otherBusy={otherBusy} onSelect={selectProjectFolder} onStart={startProject} onDecide={(id, accept) => void act('project.decide', { id, accept, approved: true })} onCancel={() => void act('project.cancel', {}, 'درخواست توقف کار پروژه ثبت شد.')} onUndo={undoProjectChange} onCommand={runProjectCommand} onCancelCommand={() => void act('project.command.cancel', {}, 'درخواست توقف فرمان ثبت شد.')}/>}
        {page === 'visual' && <VisualStudio/>}
        {page === 'models' && <ModelPage data={data} selectedModelId={modelId} setSelectedModelId={setModelId} onScan={scan} onPull={pullModel} onCancelPull={() => void act('models.pull.cancel', {}, 'درخواست توقف دریافت فرستاده شد.')} busy={editingBusy} preview={preview}/>}
        {page === 'skills' && <SkillsPage data={data} onInstall={openStarter} onImport={() => inputRef.current?.click()} onRemove={removeSkill} busy={editingBusy} preview={preview}/>}
        {page === 'tasks' && <TasksPage data={data} onCancel={id => void act('job.cancel', { id }, 'درخواست توقف ثبت شد.')} busy={busy}/>}
        {page === 'resources' && <ResourcePage hardware={hardware} onInspect={inspectHardware} busy={busy} preview={preview}/>}
        <div className="main-footer" dir="ltr"><span>DESIGNED FOR INTELLIGENCE · BUILT FOR YOU</span><span>✳ &nbsp; SAYVIS / WINDOWS WORKBENCH</span></div>
      </div><DetailPanel data={data} selectedAgent={selectedAgent} onPage={setPage} onDirect={directAgent} modelId={modelId} setModelId={setModelId} scope={scope} setScope={setScope} maxTokens={maxTokens} setMaxTokens={setMaxTokens} prompt={prompt} setPrompt={setPrompt} onRun={runJob} onCancel={id => void act('job.cancel', { id }, 'درخواست توقف ثبت شد.')} busy={busy || (data.modelPull?.status === 'running' ? 'pull' : '') || projectBusy}/></main>
    </div>
    <input ref={inputRef} type="file" accept=".md,.txt,text/markdown,text/plain" hidden onChange={onFile}/>
    <Modal modal={modal} onClose={() => setModal(null)} onConfirm={confirmModal} busy={busy}/>
    {importDraft && <div className="modal-backdrop"><section className="modal import-modal" role="dialog" aria-modal="true" aria-labelledby="import-title" dir="rtl"><div className="modal-title-row"><div className="modal-symbol"><FilePlus2 size={20}/></div><div><span className="mini-label">REVIEW SKILL</span><h2 id="import-title">بازبینی مهارت متنی</h2></div><button type="button" className="icon-button" onClick={() => setImportDraft(null)} aria-label="بستن"><X size={18}/></button></div><div className="modal-body"><p>این فایل فقط به‌عنوان دستورالعمل به مدل داده می‌شود؛ هیچ کدی اجرا نمی‌شود. پیش از نصب تمام متن را بررسی کنید.</p><label className="field-label">نام مهارت<input value={importDraft.name} maxLength={80} onChange={event => setImportDraft({ ...importDraft, name: event.target.value })}/></label><div className="role-pick">{allSkillRoles(data).map(agent => <label key={agent.id}><input type="checkbox" checked={importDraft.roles.includes(agent.id)} onChange={event => setImportDraft({ ...importDraft, roles: event.target.checked ? [...importDraft.roles, agent.id] : importDraft.roles.filter(role => role !== agent.id) })}/>{agent.name}</label>)}</div><pre className="skill-preview">{importDraft.content}</pre></div><div className="modal-actions"><button type="button" className="outline-button" onClick={() => setImportDraft(null)}>انصراف</button><button type="button" className="primary-button" onClick={installImported} disabled={!!busy}><Check size={15}/> تأیید و نصب</button></div></section></div>}
    {toast && <div className="toast" role="status" dir="rtl"><CircleAlert size={15}/>{toast}<button type="button" aria-label="بستن پیام" onClick={() => setToast('')}><X size={14}/></button></div>}
  </div>
}
