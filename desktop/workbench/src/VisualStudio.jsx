import React, { useEffect, useRef, useState } from 'react'
import { Download, ImagePlus, RotateCcw, SlidersHorizontal } from 'lucide-react'
import './visual-studio.css'

const PRESETS = {
  square: { label: 'پست مربعی · ۱۰۸۰ × ۱۰۸۰', width: 1080, height: 1080 },
  portrait: { label: 'پست عمودی · ۱۰۸۰ × ۱۳۵۰', width: 1080, height: 1350 },
  story: { label: 'استوری و ریل · ۱۰۸۰ × ۱۹۲۰', width: 1080, height: 1920 },
  landscape: { label: 'افقی · ۱۹۲۰ × ۱۰۸۰', width: 1920, height: 1080 },
}
const MAX_FILE_SIZE = 16 * 1024 * 1024
const MAX_PIXELS = 50_000_000

function textLines(ctx, text, maxWidth, maxLines = 4) {
  const words = text.trim().split(/\s+/u).filter(Boolean)
  const lines = []
  let line = ''
  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line)
      line = word
      if (lines.length === maxLines - 1) break
    } else line = next
  }
  if (line && lines.length < maxLines) lines.push(line)
  if (words.length && lines.join(' ').length < words.join(' ').length && lines.length) lines[lines.length - 1] += '…'
  return lines
}

/** A manual, browser-only canvas editor. It never sends the selected file away. */
export default function VisualStudio() {
  const canvasRef = useRef(null)
  const sequence = useRef(0)
  const mounted = useRef(true)
  const downloadUrls = useRef(new Set())
  const [preset, setPreset] = useState('portrait')
  const [background, setBackground] = useState('#193c37')
  const [brightness, setBrightness] = useState(100)
  const [contrast, setContrast] = useState(100)
  const [saturation, setSaturation] = useState(100)
  const [caption, setCaption] = useState('')
  const [textColor, setTextColor] = useState('#ffffff')
  const [textPosition, setTextPosition] = useState('bottom')
  const [bitmap, setBitmap] = useState(null)
  const [fileName, setFileName] = useState('')
  const [status, setStatus] = useState('')
  const size = PRESETS[preset]

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      sequence.current++
      for (const url of downloadUrls.current) URL.revokeObjectURL(url)
      downloadUrls.current.clear()
    }
  }, [])
  useEffect(() => () => { bitmap?.close() }, [bitmap])
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) { setStatus('رسم تصویر در این مرورگر پشتیبانی نمی‌شود.'); return }
    canvas.width = size.width
    canvas.height = size.height
    ctx.fillStyle = background
    ctx.fillRect(0, 0, size.width, size.height)
    if (bitmap) {
      const scale = Math.max(size.width / bitmap.width, size.height / bitmap.height)
      const sourceWidth = size.width / scale, sourceHeight = size.height / scale
      ctx.save()
      ctx.filter = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%)`
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bitmap, (bitmap.width - sourceWidth) / 2, (bitmap.height - sourceHeight) / 2,
        sourceWidth, sourceHeight, 0, 0, size.width, size.height)
      ctx.restore()
    }
    if (caption.trim()) {
      const fontSize = Math.round(size.width * 0.055)
      ctx.save()
      ctx.font = `700 ${fontSize}px Vazirmatn, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.direction = 'rtl'
      const lines = textLines(ctx, caption, size.width * 0.80)
      const lineHeight = fontSize * 1.7
      const blockHeight = lines.length * lineHeight + fontSize
      const centerY = textPosition === 'top' ? blockHeight / 2 + size.height * 0.07
        : textPosition === 'center' ? size.height / 2 : size.height - blockHeight / 2 - size.height * 0.07
      ctx.fillStyle = 'rgba(0, 0, 0, 0.48)'
      ctx.fillRect(size.width * 0.06, centerY - blockHeight / 2, size.width * 0.88, blockHeight)
      ctx.fillStyle = textColor
      lines.forEach((line, index) => ctx.fillText(line, size.width / 2, centerY + (index - (lines.length - 1) / 2) * lineHeight, size.width * 0.80))
      ctx.restore()
    }
  }, [bitmap, size, background, brightness, contrast, saturation, caption, textColor, textPosition])

  async function chooseImage(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const request = ++sequence.current
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > MAX_FILE_SIZE) {
      setStatus('فقط عکس PNG، JPEG یا WebP تا حجم ۱۶ مگابایت پذیرفته می‌شود.')
      return
    }
    try {
      const decoded = await createImageBitmap(file)
      if (!mounted.current || request !== sequence.current) { decoded.close(); return }
      if (!decoded.width || !decoded.height || decoded.width > 12000 || decoded.height > 12000 || decoded.width * decoded.height > MAX_PIXELS) {
        decoded.close()
        setStatus('ابعاد تصویر از حد مجاز بیشتر است.')
        return
      }
      setBitmap(decoded)
      setFileName(file.name.slice(0, 120))
      setStatus('عکس در مرورگر باز شد؛ برای قالب انتخابی از مرکز برش می‌خورد.')
    } catch {
      if (mounted.current && request === sequence.current) setStatus('خواندن عکس ناموفق بود؛ یک فایل تصویری معتبر انتخاب کنید.')
    }
  }

  function clearImage() {
    sequence.current++
    setBitmap(null)
    setFileName('')
    setStatus('عکس از این صفحه پاک شد؛ فایل اصلی شما تغییری نکرد.')
  }

  function download() {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.toBlob(blob => {
      if (!mounted.current) return
      if (!blob) { setStatus('ساخت فایل PNG ناموفق بود.'); return }
      const url = URL.createObjectURL(blob)
      downloadUrls.current.add(url)
      const link = document.createElement('a')
      link.href = url
      link.download = 'sayvis-visual.png'
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => { URL.revokeObjectURL(url); downloadUrls.current.delete(url) }, 60_000)
      setStatus('دانلود تصویر PNG آغاز شد.')
    }, 'image/png')
  }

  return <>
    <div className="page-heading" dir="rtl"><div><div className="eyebrow"><span className="eyebrow-line"/> VISUAL STUDIO</div><h1>استودیوی تصویر</h1><p>یک طرح ساده بسازید یا عکس خودتان را برای پست، استوری و ریل تنظیم کنید.</p></div><div className="heading-action"><button type="button" className="primary-button compact" onClick={download}><Download size={15}/> دریافت تصویر PNG</button></div></div>
    <div className="visual-notice" dir="rtl"><ImagePlus size={19}/><div><strong>ویرایشگر دستی، بدون ارسال عکس</strong><p>عکس فقط با انتخاب شما در همین مرورگر باز می‌شود و این ابزار آن را به سرور یا مدل هوش مصنوعی ارسال نمی‌کند. مدل تصویر را نمی‌بیند؛ تولید تصویر با هوش مصنوعی متصل نیست. با عوض‌کردن صفحه، تغییرات این استودیو از بین می‌روند.</p></div></div>
    <div className="visual-layout" dir="rtl"><section className="visual-controls surface-card"><div className="visual-title"><span className="role-icon gold"><SlidersHorizontal size={17}/></span><div><h2>تنظیمات تصویر</h2><p>فایل اصلی هرگز بازنویسی نمی‌شود.</p></div></div>
      <label className="visual-upload"><ImagePlus size={17}/><span>{bitmap ? 'انتخاب عکس دیگر' : 'انتخاب عکس از دستگاه'}</span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={chooseImage} aria-label="انتخاب عکس"/></label>
      {bitmap ? <div className="visual-filename"><span dir="auto">{fileName}</span><button type="button" onClick={clearImage}><RotateCcw size={13}/> حذف عکس</button></div> : <p className="visual-hint">یا بدون عکس، با رنگ و متن یک تصویر ساده بسازید.</p>}
      <label className="visual-field">قالب خروجی<select aria-label="قالب خروجی تصویر" value={preset} onChange={event => setPreset(event.target.value)}>{Object.entries(PRESETS).map(([key, value]) => <option value={key} key={key}>{value.label}</option>)}</select></label>
      <label className="visual-field visual-color">رنگ پس‌زمینه <input aria-label="رنگ پس‌زمینه" type="color" value={background} onChange={event => setBackground(event.target.value)}/></label>
      <div className="visual-sliders">{[[brightness, setBrightness, 'روشنایی'], [contrast, setContrast, 'کنتراست'], [saturation, setSaturation, 'اشباع رنگ']].map(([value, setValue, label]) => <label key={label}><span>{label}<b>{Number(value).toLocaleString('fa-IR')}٪</b></span><input aria-label={label} type="range" min="0" max="200" step="5" value={value} onChange={event => setValue(Number(event.target.value))} disabled={!bitmap}/></label>)}</div>
      <label className="visual-field">متن روی تصویر<textarea aria-label="متن روی تصویر" maxLength={180} rows={3} value={caption} onChange={event => setCaption(event.target.value)} placeholder="مثلاً معرفی محصول یا پیام شما"/></label>
      <div className="visual-field-row"><label className="visual-field">جای متن<select aria-label="جای متن" value={textPosition} onChange={event => setTextPosition(event.target.value)}><option value="bottom">پایین</option><option value="center">وسط</option><option value="top">بالا</option></select></label><label className="visual-field visual-color">رنگ متن<input aria-label="رنگ متن" type="color" value={textColor} onChange={event => setTextColor(event.target.value)}/></label></div>
      {status && <p className="visual-status" role="status">{status}</p>}
    </section><section className="visual-preview surface-card"><div className="visual-preview-head"><div><span className="mini-label">LIVE PREVIEW</span><h2>پیش‌نمایش طرح</h2></div><span dir="ltr">{size.width} × {size.height}</span></div><div className="canvas-frame"><canvas ref={canvasRef} role="img" aria-label="پیش‌نمایش تصویر"/></div><p>در صورت تفاوت نسبت عکس و قالب، تصویر از مرکز برش می‌خورد. خروجی فقط با زدن دکمهٔ دریافت ذخیره می‌شود.</p></section></div>
  </>
}
