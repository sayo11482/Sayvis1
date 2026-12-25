import React, { useEffect, useState } from 'react'
import { ArrowUpLeft, Check, CircleAlert, Code2, FileCode2, FolderOpen, History, LoaderCircle, Pause, Play, ShieldCheck, Terminal } from 'lucide-react'
import './web-project.css'

const fa = value => Number(value || 0).toLocaleString('fa-IR')
const runStatus = { running: 'در حال کار', done: 'گزارش مدل دریافت شد', needs_review: 'نیازمند بررسی', error: 'ناموفق', cancelled: 'متوقف شد' }
const phaseText = { selecting: 'در حال شناسایی و آزمون مدل', working: 'مدل در حال بررسی و پیشنهاد تغییر است', approval: 'منتظر تصمیم شما', finished: 'گردش پروژه پایان یافت', failed: 'کار متوقف شد', cancelled: 'توقف درخواست شد' }
const actionText = { plan: 'برنامه‌ریزی', read: 'خواندن فایل', write: 'تغییر فایل', finish: 'گزارش مدل' }
const resultText = { planned: 'ثبت برنامه', read: 'خوانده شد', updated: 'به‌روزرسانی شد', created: 'ساخته شد', reported: 'دریافت شد', denied: 'انجام نشد', rejected: 'توسط شما رد شد', repeated: 'برنامه تکرار شد', unchanged: 'بدون تغییر', repeated_rejected: 'تکرار پیشنهاد ردشده' }
const commandStatus = { running: 'در حال اجرا', done: 'پایان با کد صفر', error: 'خطا', cancelled: 'توقف درخواست شد' }
const commandTitle = { test: 'اجرای آزمون', build: 'ساخت پروژه', install: 'نصب وابستگی‌ها' }

function CodeComparison({ before, after, created = false, prefix = '' }) {
  return <div className="project-comparison" dir="ltr">
    <section aria-label={`${prefix}محتوای قبلی`}><div>{created ? 'فایل تازه · قبلی ندارد' : 'پیش از تغییر'}</div><pre tabIndex={0}>{created ? '—' : before || '(فایل خالی)'}</pre></section>
    <section aria-label={`${prefix}محتوای جدید`}><div>محتوای جدید</div><pre tabIndex={0}>{after}</pre></section>
  </div>
}

export default function WebProject({ data, preview, busy, otherBusy, onSelect, onStart, onDecide, onCancel, onUndo, onCommand, onCancelCommand }) {
  const workspace = data.webProject
  const project = workspace?.project
  const run = workspace?.run
  const command = workspace?.command
  const [task, setTask] = useState('')
  const [mode, setMode] = useState('review')
  const [modelId, setModelId] = useState('auto')
  const models = data.models.filter(model => model.kind === 'local' && !model.remote)
  const runActive = run?.status === 'running'
  const commandActive = command?.status === 'running'
  const locked = !!busy || !!otherBusy || runActive || commandActive
  useEffect(() => {
    if (modelId !== 'auto' && !models.some(model => model.id === modelId)) setModelId('auto')
  }, [data.models, modelId])

  return <div className="web-project" dir="rtl">
    <div className="page-heading project-heading"><div><div className="eyebrow"><span className="eyebrow-line"/>WEB PROJECTS</div><h1>پروژهٔ وب</h1><p>یک پوشهٔ مشخص را انتخاب کنید؛ درخواست را به برنامه‌نویس محلی بسپارید و نتیجه را بررسی کنید.</p></div><span className="project-badge"><Code2 size={14}/> نسخهٔ اولیه</span></div>

    {preview && <div className="project-preview-notice"><CircleAlert size={17}/><span><strong>فقط پیش‌نمایش رابط</strong> · انتخاب پوشه، مدل و اجرای فرمان در این صفحه به رایانهٔ شما متصل نیست؛ دادهٔ حساس وارد نکنید.</span></div>}

    <section className="project-card project-folder">
      <div className="project-card-heading"><span className="project-icon"><FolderOpen size={19}/></span><div><span className="mini-label">01 / WORKSPACE</span><h2>پوشهٔ پروژه</h2></div><span className={`project-state ${project ? 'ready' : ''}`}>{project ? 'انتخاب شده' : 'انتخاب نشده'}</span></div>
      {project ? <div className="project-selected"><strong>{project.name}</strong><bdi dir="ltr">{project.path}</bdi></div> : <p>فقط یک پوشهٔ مشخص پروژه را انتخاب کنید؛ ریشهٔ دیسک و پوشهٔ خانه پذیرفته نمی‌شوند.</p>}
      <div className="project-card-actions"><button type="button" className="outline-button" onClick={onSelect} disabled={preview || locked}><FolderOpen size={15}/>{project ? 'تغییر پوشه' : 'انتخاب پوشهٔ پروژه'}</button><small>با انتخاب دوباره، سابقهٔ بازگردانی نشست پاک می‌شود؛ فایل‌ها باقی می‌مانند.</small></div>
    </section>

    <section className="project-card project-compose">
      <div className="project-card-heading"><span className="project-icon violet"><Code2 size={19}/></span><div><span className="mini-label">02 / YOUR REQUEST</span><h2>درخواست کدنویسی</h2></div></div>
      <label className="project-field">درخواست پروژه<textarea aria-label="درخواست پروژه" placeholder="مثلاً صفحهٔ اصلی سایت را بررسی کن و یک بخش معرفی ساده اضافه کن..." rows={4} maxLength={1500} value={task} onChange={event => setTask(event.target.value)} disabled={preview || locked}/></label>
      <div className="project-fields"><label className="project-field">مدل پروژه<select aria-label="مدل پروژه" value={modelId} onChange={event => setModelId(event.target.value)} disabled={preview || locked}><option value="auto">انتخاب خودکار پس از دریافت درخواست</option>{models.map(model => <option value={model.id} key={model.id}>{model.model} · {model.label}</option>)}</select></label>
        <label className="project-field">روش اعمال تغییر<select aria-label="روش اعمال تغییر" value={mode} onChange={event => setMode(event.target.value)} disabled={preview || locked}><option value="review">بازبینی و تأیید تک‌تک تغییرها</option><option value="auto">خودکار برای فایل‌های عادی</option></select></label></div>
      <p className="project-hint">{mode === 'review' ? 'پیش از هر نوشتن، متن قبلی و پیشنهادی را می‌بینید و تصمیم می‌گیرید.' : 'فایل‌های عادی بدون تأیید تک‌تک تغییر می‌کنند. تشخیص فایل تنظیمات مهم بر اساس نام است و ممکن است کامل نباشد.'} فایل موجود پیش از هر بازنویسی در همین مأموریت خوانده می‌شود؛ پیشنهاد یکسان تغییری ثبت نمی‌کند. این مسیر از یک مدل متنی استفاده می‌کند، نه جلسهٔ پنج متخصص؛ مدل ممکن است اشتباه کند.</p>
      <div className="project-compose-actions"><span>{fa(task.length)} / {fa(1500)} نویسه</span>{runActive ? <button type="button" className="outline-button danger-outline" onClick={onCancel} disabled={!!busy}><Pause size={15}/> توقف کار پروژه</button> : <button type="button" className="primary-button" onClick={() => onStart({ task, mode, modelId })} disabled={preview || locked || !project || !task.trim()}><ArrowUpLeft size={16}/> بررسی و شروع کار</button>}</div>
    </section>

    {run && <section className="project-card project-run" aria-live="polite">
      <div className="project-card-heading"><span className="project-icon mint"><FileCode2 size={19}/></span><div><span className="mini-label">03 / LIVE ACTIVITY</span><h2>کار جاری پروژه</h2></div><span className={`project-state ${run.status === 'error' ? 'error' : runActive ? 'working' : 'ready'}`}>{runActive && <LoaderCircle className="spin" size={12}/>} {runStatus[run.status] || run.status}</span></div>
      <p className="project-run-task">{run.task}</p><p className="project-phase">{phaseText[run.phase] || 'در حال آماده‌سازی'}</p>
      {run.routing?.model && <p className="project-model">مدل: <bdi dir="ltr">{run.routing.model}</bdi> · {run.routing.provider} <span>{run.routing.reason}</span></p>}
      {run.manifestTruncated && <p className="project-warning"><CircleAlert size={15}/> فهرست ارسالی کامل نبود؛ بخشی از نام فایل‌ها به مدل نرسیده است.</p>}
      {run.plan && <div className="project-plan"><strong>برنامهٔ پیشنهادی مدل</strong><p>{run.plan}</p></div>}
      {run.pending && <div className="project-approval" aria-label="تغییر منتظر تأیید"><div className="project-approval-title"><ShieldCheck size={17}/><strong>{run.pending.sensitive ? 'تغییر تنظیمات حساس · نیازمند تأیید' : 'تغییر منتظر بازبینی شما'}</strong></div><p>پیش از تصمیم، هر دو متن را بررسی کنید. در صورت تغییر فایل توسط شما، نوشتن متوقف می‌شود.</p><bdi className="project-file-path" dir="ltr">{run.pending.path}</bdi><CodeComparison before={run.pending.before} after={run.pending.content} created={run.pending.created} prefix="پیشنهاد: "/><div className="project-approval-actions"><button type="button" className="outline-button" onClick={() => onDecide(run.pending.id, false)} disabled={!!busy}>رد تغییر</button><button type="button" className="primary-button" onClick={() => onDecide(run.pending.id, true)} disabled={!!busy}><Check size={15}/> تأیید و اعمال تغییر</button></div></div>}
      {run.actions?.length > 0 && <ol className="project-action-list">{run.actions.map((action, index) => <li key={`${index}-${action.action}`}><span className={`project-action-dot ${['denied', 'rejected', 'repeated', 'unchanged', 'repeated_rejected'].includes(action.result) ? 'warn' : ''}`}/><span><strong>{actionText[action.action] || action.action}</strong>{action.path && <bdi dir="ltr">{action.path}</bdi>}{action.message && <small>{action.message}</small>}</span><em>{resultText[action.result] || action.result}</em></li>)}</ol>}
      {run.summary && <div className="project-summary"><strong>گزارش مدل · نیازمند بازبینی</strong><p>{run.summary}</p><small>این متن تأیید صحت یا اجرای آزمون نیست.</small></div>}
      {run.warning && <p className="project-warning"><CircleAlert size={15}/>{run.warning}</p>}
      {run.error && <p className="project-warning error" role="alert"><CircleAlert size={15}/>{run.error}</p>}
    </section>}

    {project && <section className="project-card project-history"><div className="project-card-heading"><span className="project-icon"><History size={19}/></span><div><span className="mini-label">SESSION / CHANGES</span><h2>تغییرات این نشست</h2></div><span className="project-state">{fa(project.changes.length)} تغییر</span></div><p>متن قبل و بعد فقط در حافظهٔ همین نشست نگه داشته می‌شود. بستن برنامه یا تغییر پوشه، سابقهٔ بازگردانی را پاک می‌کند؛ فایل‌های نوشته‌شده باقی می‌مانند.</p>
      {project.changes.length > 0 ? <><button type="button" className="outline-button project-undo" onClick={onUndo} disabled={preview || locked}><History size={14}/> بازگرداندن آخرین تغییر</button><div className="project-change-list">{[...project.changes].reverse().map(change => <details key={change.id}><summary><bdi dir="ltr">{change.path}</bdi><span>{change.created ? 'فایل تازه' : 'فایل تغییرکرده'}{change.sensitive ? ' · تنظیمات' : ''}</span></summary><CodeComparison before={change.before} after={change.after} created={change.created} prefix="سابقه: "/></details>)}</div></> : <div className="project-empty">هنوز تغییری از طرف این ابزار در این نشست ثبت نشده است.</div>}
    </section>}

    <section className="project-card project-commands"><div className="project-card-heading"><span className="project-icon gold"><Terminal size={19}/></span><div><span className="mini-label">MANUAL / PROJECT TOOLS</span><h2>آزمون، ساخت و نصب دستی</h2></div></div><p>این فرمان‌ها خودکار یا به درخواست مدل اجرا نمی‌شوند؛ هر بار انتخاب و تأیید جداگانهٔ شما لازم است. برای آن‌ها Node.js و npm باید جداگانه روی دستگاه نصب باشند.</p><div className="project-danger"><CircleAlert size={16}/><span><strong>این فرمان‌ها ایزوله نیستند.</strong> اسکریپت‌های پروژه می‌توانند با مجوز حساب شما به بیرون پوشه، فایل‌های دیگر و شبکه دسترسی داشته باشند. توقف نیز ممکن است همهٔ فرایندهای فرزند را نبندد.</span></div>
      <div className="project-command-grid">{(workspace?.commands || []).map(spec => <button type="button" className="project-command-button" key={spec.id} onClick={() => onCommand(spec)} disabled={preview || locked || !project}><Play size={14}/><span><strong>{commandTitle[spec.id] || spec.id}</strong><code dir="ltr">{spec.label}</code></span></button>)}</div>
      {command && <div className="project-command-result"><div><strong>{commandStatus[command.status] || command.status}</strong><code dir="ltr">{command.label}</code>{commandActive && <button type="button" className="outline-button tiny-button" onClick={onCancelCommand} disabled={!!busy}><Pause size={13}/> توقف فرمان</button>}</div>{command.output && <pre tabIndex={0} dir="ltr">{command.output}</pre>}{command.truncated && <small>خروجی بیش از سقف نمایش بود و کوتاه شد.</small>}{command.error && <p className="project-warning error">{command.error}</p>}</div>}
    </section>
    <p className="project-safety"><ShieldCheck size={15}/> محدودیت فایل‌ها محافظ برنامه است، نه sandbox سیستم‌عامل. فایل‌های ظاهراً مجاز هم ممکن است محرمانه باشند؛ موتور محلی ممکن است گزارش نگه دارد یا بدون اعلام درخواست را جای دیگری بفرستد. پشتیبان بگیرید و کد تولیدشده را پیش از اجرا بررسی کنید.</p>
  </div>
}
