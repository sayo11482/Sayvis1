import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import {
  AudioLines, BrainCircuit, Check, CircleHelp, Copy, Headphones, Mic, MicOff, Play, RefreshCw,
  Send, ShieldCheck, Sparkles, Square, Volume2, Waves, X,
} from 'lucide-react'
import { api } from './api'
import ModelPicker from './ModelPicker'
import type { AsrEngine, NeuralVoice, VoiceStatus } from './types'
import { initialVoiceSnapshot, VoiceEngine, type VoicePhase } from './voiceEngine'
import avatarReference from './assets/voice-avatar-reference.jpg'
import './voice.css'

const phaseLabels: Record<VoicePhase, string> = {
  idle: 'آماده برای گفت‌وگو', permission: 'در انتظار دسترسی', listening: 'در حال گوش دادن',
  transcribing: 'در حال نوشتن گفتار', thinking: 'در حال تحلیل', speaking: 'در حال صحبت کردن',
}

function EngineStatus({ title, description, available, icon: Icon }: {
  title: string; description: string; available?: boolean; icon: typeof Mic
}) {
  return <div className="voice-engine"><span className="voice-engine-icon"><Icon size={17} /></span><div><strong>{title}</strong><small>{description}</small></div><span className={`engine-indicator ${available ? 'ready' : ''}`}>{available ? <><Check size={12} /> آماده</> : 'نیاز به تنظیم'}</span></div>
}

export default function VoiceWorkspace() {
  const [voice, setVoice] = useState(initialVoiceSnapshot)
  const [status, setStatus] = useState<VoiceStatus | null>(null)
  const [statusError, setStatusError] = useState('')
  const [sensitivity, setSensitivity] = useState('balanced')
  const [review, setReview] = useState(false)
  const [silence, setSilence] = useState(1.3)
  const [autoResume, setAutoResume] = useState(true)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [asr, setAsr] = useState<AsrEngine>('whisper')
  const initializedAsr = useRef(false)
  const [speaker, setSpeaker] = useState<NeuralVoice | ''>('')
  const [copyStatus, setCopyStatus] = useState('')
  const [device, setDevice] = useState('')
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const engine = useRef<VoiceEngine | null>(null)
  const refreshStatus = useCallback(async () => {
    try { setStatus(await api.voiceStatus()); setStatusError('') }
    catch (error) { setStatusError(error instanceof Error ? error.message : 'وضعیت موتورهای صوتی دریافت نشد.') }
  }, [])
  const refreshDevices = useCallback(async () => {
    try {
      const items = await navigator.mediaDevices?.enumerateDevices()
      if (items) setDevices(items.filter(item => item.kind === 'audioinput' && item.deviceId))
    } catch { /* The browser may hide devices until permission is granted. */ }
  }, [])
  useEffect(() => {
    const instance = new VoiceEngine(setVoice)
    engine.current = instance
    void refreshStatus(); void refreshDevices()
    const media = navigator.mediaDevices
    media?.addEventListener?.('devicechange', refreshDevices)
    return () => { media?.removeEventListener?.('devicechange', refreshDevices); instance.dispose(); engine.current = null }
  }, [refreshStatus, refreshDevices])
  useEffect(() => { if (voice.phase === 'listening') void refreshDevices() }, [voice.phase, refreshDevices])
  useEffect(() => {
    if (!status) return
    if (!initializedAsr.current) {
      initializedAsr.current = true
      const initial = status.asr.engine || 'whisper'
      setAsr(initial)
      engine.current?.setAsr(initial)
    } else engine.current?.setAsr(asr)
  }, [asr, status])
  useEffect(() => {
    if (status?.tts.engine === 'tinyava') {
      const selected = speaker || status.tts.default_voice || 'parisa'
      if (!speaker) setSpeaker(selected)
      engine.current?.setSpeaker(selected)
    } else {
      if (speaker) setSpeaker('')
      engine.current?.setSpeaker(undefined)
    }
  }, [speaker, status?.tts.engine, status?.tts.default_voice])
  useEffect(() => { setCopyStatus('') }, [voice.answer])
  function changeSensitivity(value: string) { setSensitivity(value); engine.current?.setSensitivity(value) }
  function changeDevice(value: string) { setDevice(value); engine.current?.setDevice(value) }
  function submitText(event: FormEvent) { event.preventDefault(); void engine.current?.sendText(voice.transcript) }
  async function copyAnswer() {
    try { await navigator.clipboard.writeText(voice.answer); setCopyStatus('پاسخ کپی شد.') }
    catch { setCopyStatus('کپی ممکن نشد؛ متن را انتخاب و دستی کپی کنید.') }
  }
  const busy = voice.phase !== 'idle' && voice.phase !== 'listening'
  const working = voice.running || busy
  const selectedAsr = status?.asr.engines?.[asr] || (asr === (status?.asr.engine || 'whisper') ? status?.asr : undefined)

  return <div className="voice-workspace">
    <div className="voice-page-heading">
      <div><div className="eyebrow"><span className="mini-dot" /> فضای گفت‌وگوی صوتی</div><h1>با سایویس صحبت کنید<span> ✦</span></h1><p>بگویید، متن را ببینید و پس از پایان گفتار، پاسخ را بشنوید.</p></div>
      <span className="voice-heading-tag"><ShieldCheck size={14} /> بدون سرویس گفتار ابری</span>
    </div>

    <div className="voice-main-grid">
      <section className={`avatar-stage phase-${voice.phase}`} aria-label="آواتار صوتی سایویس" data-playback-meter={voice.playbackMeter ? 'available' : 'unavailable'} data-voice-level={voice.level} style={{ '--voice-input-level': voice.level / 5 } as CSSProperties}>
        <div className="avatar-stage-top"><div><span className="stage-kicker">SAYVIS / VOICE INTERFACE</span><strong>یک حضور، برای شنیدن</strong></div><span className={`stage-status ${voice.running && voice.phase !== 'permission' ? 'on' : ''}`}><i /> {voice.phase === 'permission' ? 'درخواست دسترسی' : voice.running ? 'میکروفون روشن' : 'میکروفون خاموش'}</span></div>
        <div className="avatar-art-wrap" aria-hidden="true"><div className="avatar-halo" /><div className="avatar-orbit orbit-a" /><div className="avatar-orbit orbit-b" /><img src={avatarReference} alt="" className="voice-avatar-image" /><span className="avatar-spark spark-a">✦</span><span className="avatar-spark spark-b">✧</span></div>
        <div className="avatar-stage-bottom"><div className={`voice-wave level-${voice.level}`} aria-hidden="true">{Array.from({ length: 17 }, (_, i) => <i key={i} />)}</div><strong aria-live="polite">{phaseLabels[voice.phase]}</strong><p>{voice.info || 'هر زمان آماده بودید، میکروفون را روشن کنید.'}</p></div>
        <div className="stage-corner">SAYVIS <span>•</span> 01</div>
      </section>

      <section className="voice-conversation" aria-label="متن و پاسخ گفت‌وگو">
        <div className="voice-conversation-head"><div><span className="voice-kicker">CONVERSATION</span><h2>گفت‌وگوی شما</h2><p>متن در همین صفحه می‌ماند و ذخیره نمی‌شود.</p></div><button className="voice-icon-button" title="پاک کردن گفت‌وگو" aria-label="پاک کردن گفت‌وگو" onClick={() => engine.current?.clear()}><X size={17} /></button></div>
        <div className="transcript-card"><div className="voice-card-heading"><span className="transcript-icon"><AudioLines size={16} /></span><div><strong>گفتار شما</strong><small>{voice.speechStarted ? 'در حال دریافت، با چند ثانیه تأخیر' : 'متن قابل بررسی و ویرایش'}</small></div><span className="transcript-live">{voice.speechStarted ? `${new Intl.NumberFormat('fa-IR').format(voice.turnSeconds)} / ۴۵ ثانیه` : 'TEXT'}</span></div>
          <label className="visually-hidden" htmlFor="voice-transcript">متن گفتار شما</label><textarea id="voice-transcript" value={voice.transcript} onChange={event => engine.current?.setTranscript(event.target.value)} readOnly={voice.phase !== 'idle' || voice.running} rows={4} maxLength={1200} placeholder="متن صحبت شما اینجا نوشته می‌شود… یا وقتی میکروفون خاموش است بنویسید." />
          <div className="transcript-hint"><span>{voice.running ? 'برای ویرایش، میکروفون را متوقف کنید.' : 'تشخیص ممکن است خطا داشته باشد.'}</span><span>{new Intl.NumberFormat('fa-IR').format(voice.transcript.length)} / ۱۲۰۰</span></div>
        </div>
        <div className="answer-card"><div className="voice-card-heading"><span className="answer-icon"><Sparkles size={16} /></span><div><strong>پاسخ سایویس</strong><small>{voice.answerModel || 'از مدل زبانی این سرور'}</small></div>{voice.answer && <><button type="button" className="replay-button" onClick={() => void copyAnswer()} aria-label="کپی پاسخ"><Copy size={13} /> کپی</button>{voice.phase === 'speaking' ? <button type="button" className="replay-button" onClick={() => engine.current?.stopPlayback()} aria-label="توقف پخش پاسخ"><Square size={13} /> توقف پخش</button> : <button type="button" className="replay-button" onClick={() => void engine.current?.replay()} disabled={!voice.canReplay || voice.speechStarted || busy} aria-label="پخش پاسخ"><Play size={13} fill="currentColor" /> پخش</button>}</>}</div><p className={voice.answer ? 'has-answer' : 'answer-placeholder'} aria-live="polite">{voice.answer || 'بعد از تمام شدن صحبت، پاسخ اینجا نمایش داده و خوانده می‌شود.'}</p>{voice.ttsWarning && <small className="voice-tts-warning" role="status">{voice.ttsWarning}</small>}{copyStatus && <small className="voice-copy-status" role="status">{copyStatus}</small>}</div>
        {voice.history.length > 0 && <details className="voice-history"><summary>دو نوبت اخیر این صفحه · {new Intl.NumberFormat('fa-IR').format(voice.history.length / 2)} نوبت</summary><p>همین متن کوتاه‌شده برای حفظ زمینه به درخواست بعدی فرستاده می‌شود؛ با پاک کردن گفتگو حذف می‌شود.</p>{voice.history.map((item, index) => <div className={`voice-history-item ${item.role}`} key={index}><strong>{item.role === 'user' ? 'شما' : 'سایویس'}</strong><p>{item.text}</p></div>)}</details>}
        <form className="voice-text-form" onSubmit={submitText}><button className="voice-text-submit" type="submit" disabled={working || !voice.transcript.trim() || voice.transcript.length > 1200 || !status?.llm.available}><Send size={15} /> ارسال متن برای پاسخ</button><span>یا با میکروفون شروع کنید</span></form>
      </section>
    </div>

    <div className="voice-controls-panel">
      <div className="voice-controls-copy"><span className="control-icon"><Mic size={18} /></span><div><strong>مکالمهٔ صوتی</strong><small>{voice.running ? 'برای حفظ حریم خصوصی، پس از اتمام گفتگو میکروفون را متوقف کنید.' : 'دسترسی میکروفون فقط با انتخاب شما آغاز می‌شود.'}</small></div></div>
      <div className="voice-control-actions">
        {!voice.running && !busy && <button className="voice-primary" onClick={() => void engine.current?.start()} disabled={!selectedAsr?.available}><Mic size={17} /> شروع گفت‌وگو</button>}
        {voice.running && <><button className="voice-finish" onClick={() => void engine.current?.finishTurn()} disabled={!voice.speechStarted || voice.phase !== 'listening'}><Square size={13} /> پایان گفتار</button><button className="voice-stop" onClick={() => engine.current?.stop()}><MicOff size={16} /> توقف میکروفون</button></>}
        {!voice.running && busy && <button className="voice-stop" onClick={() => engine.current?.stop()}><Square size={14} /> توقف پاسخ</button>}
      </div>
    </div>
    {(voice.error || statusError) && <div className="voice-error" role="alert"><CircleHelp size={17} /><span>{voice.error || statusError}</span><button className="voice-retry" onClick={() => void refreshStatus()}>بررسی دوباره</button></div>}

    <div className="voice-details-grid">
      <section className="voice-settings panel"><div className="voice-section-title"><span className="voice-section-icon"><Headphones size={17} /></span><div><h2>تنظیم شنیدن</h2><p>برای نتیجهٔ بهتر، نزدیک میکروفون صحبت کنید.</p></div></div>
        <div className="voice-fields"><label>میکروفون<select value={device} onChange={event => changeDevice(event.target.value)} disabled={voice.running || busy}><option value="">میکروفون پیش‌فرض</option>{devices.filter(item => item.deviceId !== 'default').map((item, index) => <option value={item.deviceId} key={item.deviceId}>{item.label || `میکروفون ${index + 1}`}</option>)}</select></label><label>حساسیت دریافت<select value={sensitivity} onChange={event => changeSensitivity(event.target.value)}><option value="balanced">متعادل</option><option value="near">صدای نزدیک‌تر / حساسیت کمتر</option><option value="high">صدای آرام‌تر / حساسیت بیشتر</option></select></label></div>
        <div className="voice-fields voice-extra-fields"><label>پایان گفتار پس از مکث<select aria-label="پایان گفتار پس از مکث" value={silence} onChange={event => { const value = Number(event.target.value); setSilence(value); engine.current?.setSilenceSeconds(value) }}><option value={0.8}>۰٫۸ ثانیه</option><option value={1.3}>۱٫۳ ثانیه</option><option value={2}>۲ ثانیه</option><option value={3}>۳ ثانیه</option></select></label><label>سرعت پخش پاسخ<select aria-label="سرعت پخش پاسخ" value={playbackRate} onChange={event => { const value = Number(event.target.value); setPlaybackRate(value); engine.current?.setPlaybackRate(value) }}><option value={0.8}>آهسته · ۰٫۸×</option><option value={1}>معمولی · ۱×</option><option value={1.2}>سریع · ۱٫۲×</option></select></label></div>
        {status?.asr.engines?.vosk && <div className="voice-asr-picker"><label>موتور تشخیص گفتار<select aria-label="موتور تشخیص گفتار" value={asr} disabled={working} onChange={event => setAsr(event.target.value as AsrEngine)}><option value="whisper" disabled={!status.asr.engines?.whisper?.available}>Whisper {status.asr.engines?.whisper?.available ? '' : '· آماده نیست'}</option><option value="vosk" disabled={!status.asr.engines.vosk.available}>Vosk فارسی · آزمایشی {status.asr.engines.vosk.available ? '' : '· آماده نیست'}</option></select></label><small>دو موتور را با صدای خودتان مقایسه کنید؛ هیچ‌کدام دقت تضمین‌شده ندارند.</small></div>}
        {status?.tts.engine === 'tinyava' && <div className="voice-speaker-picker"><label>صدای فارسی<select aria-label="صدای فارسی" value={speaker || status.tts.default_voice || 'parisa'} disabled={working} onChange={event => setSpeaker(event.target.value as NeuralVoice)}><option value="parisa">پریسا</option><option value="mana">مانا</option></select></label><button type="button" className="voice-sample-button" disabled={working || !speaker} onClick={() => void engine.current?.previewSpeaker()}><Volume2 size={15} /> شنیدن نمونه صدا</button><small>این صدا آزمایشی است؛ تلفظ، اعداد و نمادها ممکن است خطا داشته باشند. نمونه از مدل زبانی پرسیده نمی‌شود.</small></div>}
        <label className="voice-review"><input type="checkbox" checked={review} onChange={event => { setReview(event.target.checked); engine.current?.setReviewBeforeReply(event.target.checked) }} /><span><strong>بازبینی متن پیش از پاسخ</strong><small>پس از پایان گفتار، میکروفون خاموش می‌شود تا متن را ویرایش و ارسال کنید.</small></span></label>
        <label className="voice-review"><input type="checkbox" checked={autoResume} onChange={event => { setAutoResume(event.target.checked); engine.current?.setAutoResume(event.target.checked) }} /><span><strong>ادامهٔ شنیدن پس از پاسخ</strong><small>اگر خاموش باشد، بعد از پخش پاسخ میکروفون بسته می‌شود.</small></span></label>
        <div className="voice-filter-line"><Waves size={16} /><div><strong>درخواست کاهش نویز مرورگر</strong><small>{voice.running ? (voice.noiseSuppression === 'confirmed' ? 'مرورگر فعال بودن آن را گزارش کرده است.' : 'مرورگر فعال بودن آن را تأیید نکرده است.') : 'پشتیبانی و کیفیت به مرورگر و دستگاه بستگی دارد.'}</small></div></div>
        <p className="voice-limitation">فیلتر، تشخیص قطعی نزدیک‌ترین گوینده یا حذف کامل صداهای محیط نیست. برای نتیجهٔ بهتر از هدست یا میکروفون نزدیک استفاده کنید.</p>
      </section>
      <section className="voice-engines panel"><div className="voice-section-title"><span className="voice-section-icon"><BrainCircuit size={17} /></span><div><h2>موتورهای این گفت‌وگو</h2><p>وضعیت فایل‌ها و بسته‌های نصب‌شده روی سرور</p></div><button className="voice-icon-button" onClick={() => void refreshStatus()} title="به‌روزرسانی وضعیت" aria-label="به‌روزرسانی وضعیت"><RefreshCw size={15} /></button></div>
        <EngineStatus title="تبدیل گفتار به متن" description={selectedAsr?.available ? `${asr === 'vosk' ? 'Vosk' : 'Whisper'} · ${selectedAsr.model_label}` : 'موتور انتخاب‌شده آماده نیست'} available={selectedAsr?.available} icon={AudioLines} />
        <EngineStatus title="تحلیل و پاسخ" description={status?.llm.available ? status.llm.model_label : 'مدل GGUF محلی نصب نشده'} available={status?.llm.available} icon={BrainCircuit} />
        <EngineStatus title="خواندن پاسخ" description={status?.tts.voice || 'موتور گفتار تنظیم نشده'} available={status?.tts.available} icon={Volume2} />
        <ModelPicker status={status?.llm ?? null} disabled={working} onChanged={next => setStatus(previous => previous ? { ...previous, llm: next } : previous)} />
        {status?.tts.fallback && <p className="voice-model-warning">صدای عصبی تنظیم‌شده در دسترس نیست؛ eSpeak به‌عنوان جایگزین فعال است. فایل مدل و بستهٔ موتور صدا را بررسی کنید.</p>}
        {(status?.tts.preferred_engine === 'piper' || status?.tts.preferred_engine === 'tinyava') && !status.tts.available && <p className="voice-model-warning">صدای عصبی تنظیم‌شده در دسترس نیست و جایگزینی غیرفعال است؛ فایل مدل و بستهٔ موتور را بررسی کنید.</p>}
        {status?.tts.preferred_engine === 'piper' && <p className="voice-model-warning">Piper و هر مدل صدا مجوز جداگانه دارند؛ پیش از انتشار یا استفادهٔ تجاری آن‌ها را بررسی کنید.</p>}
        {status?.tts.preferred_engine === 'tinyava' && <p className="voice-credit" dir="ltr">Powered by <a href="https://huggingface.co/mehdi-hf/tiny-ava" target="_blank" rel="noreferrer">tiny-ava</a> (Mehdi Allahyari / OncillaAI) · CC BY 4.0</p>}
        {status?.llm.model_label.toLowerCase().includes('0.6b') && <p className="voice-model-warning">مدل ۰٫۶B آزمایشی است و پاسخ فارسی آن ممکن است ضعیف یا نامفهوم باشد.</p>}
      </section>
    </div>
    <div className="voice-privacy"><ShieldCheck size={17} /><p><strong>شفاف دربارهٔ صدا و تصویر:</strong> صدا برای پردازش به همین سرور ارسال می‌شود؛ در پیش‌نمایش، این سرور روی دستگاه شما نیست. برنامه صوت و متن این گفتگو را در پایگاه‌داده ذخیره نمی‌کند. تصویر شما با انیمیشن وضعیت زنده شده؛ نور هنگام شنیدن و پخش WAV سازگار به بلندی صدا واکنش نشان می‌دهد، نه لب‌خوانی یا مدل سه‌بعدی. دقت و سرعت به مدل، سخت‌افزار و محیط وابسته‌اند.</p></div>
  </div>
}
