import { useState, type FormEvent } from 'react'
import { Button as AstryxButton } from '@astryxdesign/core/Button'
import { ArrowLeft, ArrowUpLeft, Check, Eye, EyeOff, LockKeyhole, ShieldCheck, Sparkles } from 'lucide-react'
import { api } from './api'
import type { AuthResult, AuthStatus } from './types'
import avatar from './assets/sayvis-icon.png'

export default function AuthScreen({ status, onSuccess, message }: { status: AuthStatus; onSuccess: (result: AuthResult) => void; message?: string }) {
  const setup = status.needs_setup
  const [displayName, setDisplayName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [setupToken, setSetupToken] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    if (setup && password !== confirmation) { setError('تکرار گذرواژه با گذرواژه یکسان نیست.'); return }
    setBusy(true)
    try {
      const result = setup
        ? await api.setup({ username, password, display_name: displayName, setup_token: setupToken })
        : await api.login({ username, password })
      onSuccess(result)
    } catch (err) { setError(err instanceof Error ? err.message : 'درخواست انجام نشد.') }
    finally { setBusy(false) }
  }

  return (
    <main className="auth-page">
      <section className="auth-form-panel">
        <div className="auth-brand"><span className="brand-mark"><Sparkles size={19} /></span><div><strong>SAYVIS</strong><small>فضای کاری هوشمند</small></div></div>
        <div className="auth-copy">
          <span className="eyebrow"><span className="mini-dot" /> SAYVIS CORE · نسخه اولیه</span>
          <h1>{setup ? 'بیایید از اینجا شروع کنیم.' : 'خوش برگشتید.'}</h1>
          <p>{setup ? 'فضای اختصاصی خود را بسازید و مدیریت مأموریت‌ها و حافظه را آغاز کنید.' : 'برای دسترسی به فضای کاری و اطلاعات خود وارد شوید.'}</p>
        </div>
        <form className="auth-form" onSubmit={submit}>
          {setup && <label>نام نمایشی<input value={displayName} onChange={e => setDisplayName(e.target.value)} maxLength={80} placeholder="مثلاً نام شما" autoComplete="name" required /></label>}
          <label>نام کاربری <span className="label-hint">با حروف انگلیسی</span><input dir="ltr" value={username} onChange={e => setUsername(e.target.value)} minLength={3} maxLength={40} pattern="(?:[A-Za-z0-9_.]|-)+" placeholder="your_username" autoComplete="username" required /></label>
          <label>گذرواژه {setup && <span className="label-hint">حداقل ۱۲ نویسه</span>}<div className="password-field"><input dir="ltr" value={password} onChange={e => setPassword(e.target.value)} type={showPassword ? 'text' : 'password'} minLength={setup ? 12 : 1} maxLength={128} placeholder="••••••••••••" autoComplete={setup ? 'new-password' : 'current-password'} required /><button type="button" className="password-toggle" aria-label={showPassword ? 'پنهان کردن گذرواژه' : 'نمایش گذرواژه'} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></label>
          {setup && <>
            <label>تکرار گذرواژه<input dir="ltr" value={confirmation} onChange={e => setConfirmation(e.target.value)} type="password" minLength={12} maxLength={128} placeholder="••••••••••••" autoComplete="new-password" required /></label>
            <label>کلید راه‌اندازی<input dir="ltr" value={setupToken} onChange={e => setSetupToken(e.target.value)} type="password" maxLength={128} placeholder="کلید یک‌بارمصرف سرور" autoComplete="off" required /><small>این کلید هنگام اجرای سرور تنظیم می‌شود؛ برای ساخت حساب مالک لازم است.</small></label>
          </>}
          {status.demo_mode && <div className="form-warning">حالت پیش‌نمایش آزمایشی: نشست در مرورگر قابل دسترسی است؛ اطلاعات حساس وارد نکنید.</div>}
          {!status.setup_enabled && setup && <div className="form-warning" role="alert">کلید راه‌اندازی روی سرور تنظیم نشده است. راهنمای اجرای پروژه را بررسی کنید.</div>}
          {message && <div className="form-warning" role="status">{message}</div>}
          {error && <div className="form-error" role="alert">{error}</div>}
          <AstryxButton className="button button-primary auth-submit" isDisabled={busy || (setup && !status.setup_enabled)} type="submit" label={busy ? 'در حال بررسی…' : setup ? 'ساخت فضای کاری' : 'ورود به فضای کاری'} endContent={<ArrowLeft size={18} aria-hidden="true" />} />
        </form>
        <p className="auth-bottom"><LockKeyhole size={14} /> این نسخه اولیه است؛ برای داده‌های حساس یا استقرار عمومی آماده نیست.</p>
      </section>
      <aside className="auth-art-panel" aria-label="معرفی سایویس">
        <div className="auth-art-top"><span>یک همراه برای ساختن</span><ArrowUpLeft size={19} /></div>
        <div className="auth-art-center"><div className="auth-art-ring"><img src={avatar} alt="" /></div></div>
        <div className="auth-art-copy"><span className="auth-art-kicker">YOUR INDEPENDENT AI WORKSPACE</span><h2>از فکر تا عمل،<br /><em>در کنار شما.</em></h2><p>مأموریت‌ها و دانسته‌های مهم خود را در یک فضای منظم و مستقل نگه دارید.</p><div className="auth-pills"><span><Check size={14} /> ذخیره‌سازی محلی</span><span><ShieldCheck size={14} /> حساب مالک</span></div></div>
        <div className="auth-art-footer"><span>SAYVIS / CORE</span><span>۰۱ — شروع مسیر</span></div>
      </aside>
    </main>
  )
}
