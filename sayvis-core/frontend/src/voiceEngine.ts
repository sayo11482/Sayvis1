import { api } from './api'
import type { AsrEngine, NeuralVoice, VoiceHistoryItem } from './types'

export type VoicePhase = 'idle' | 'permission' | 'listening' | 'transcribing' | 'thinking' | 'speaking'
export interface VoiceSnapshot {
  phase: VoicePhase
  running: boolean
  speechStarted: boolean
  transcript: string
  answer: string
  answerModel: string
  error: string
  info: string
  ttsWarning: string
  level: number
  playbackMeter: boolean
  canReplay: boolean
  noiseSuppression: 'confirmed' | 'unconfirmed'
  history: VoiceHistoryItem[]
  turnSeconds: number
}
export const initialVoiceSnapshot: VoiceSnapshot = {
  phase: 'idle', running: false, speechStarted: false, transcript: '', answer: '', answerModel: '', error: '',
  info: '', ttsWarning: '', level: 0, playbackMeter: false, canReplay: false, noiseSuppression: 'unconfirmed', history: [], turnSeconds: 0,
}

interface Turn {
  buffer: Float32Array
  total: number
  silence: number
  hasNewVoice: boolean
  text: string
  pending: Promise<void>
  error: string
}
const RATE = 16000
const CHUNK = 4 * RATE
const OVERLAP = Math.floor(.32 * RATE)
const PRE_ROLL = Math.floor(.38 * RATE)
const MAX_TURN = 45 * RATE

function concat(a: Float32Array, b: Float32Array): Float32Array {
  const result = new Float32Array(a.length + b.length)
  result.set(a); result.set(b, a.length)
  return result
}

// Preserve fractional positions across callback boundaries, including on 44.1 kHz devices.
export class StreamingResampler {
  private buffer = new Float32Array(0)
  private position = 0
  constructor(private sourceRate: number) {}
  push(next: Float32Array): Float32Array {
    const input = concat(this.buffer, next)
    const ratio = this.sourceRate / RATE
    const output: number[] = []
    while (this.position + 1 < input.length) {
      const i = Math.floor(this.position)
      const fraction = this.position - i
      output.push(input[i] * (1 - fraction) + input[i + 1] * fraction)
      this.position += ratio
    }
    const used = Math.floor(this.position)
    this.buffer = input.slice(used)
    this.position -= used
    return new Float32Array(output)
  }
}

export function mergeTranscript(previous: string, next: string): string {
  const left = previous.trim().split(/\s+/).filter(Boolean)
  const right = next.trim().split(/\s+/).filter(Boolean)
  const clean = (value: string) => value.normalize('NFKC').replace(/[،؛؟.!?,:;«»"'ـ\u064b-\u065f\u0670\u200c\u200d]/g, '').replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').toLowerCase()
  let overlap = 0
  // One repeated word can be a real stutter or deliberate repetition. Only
  // remove an overlap when at least two consecutive words match.
  for (let n = Math.min(8, left.length, right.length); n > 1; n--) {
    if (left.slice(-n).every((word, i) => clean(word) && clean(word) === clean(right[i]))) { overlap = n; break }
  }
  return [...left, ...right.slice(overlap)].join(' ')
}

function encodePCM(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2)
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(i * 2, sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767), true)
  }
  let binary = ''
  // Avoid exceeding the JS call-stack limit for a four-second chunk.
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(binary)
}

// The local speech engines return PCM16 WAV. A bounded envelope lets the
// abstract avatar react to actual playback loudness, without claiming lip-sync
// or routing the audio through a second AudioContext (which can mute it on
// browsers that block autoplay). Unknown WAV formats still play normally.
export function wavEnvelope(bytes: Uint8Array): Uint8Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4))
  if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null
  let channels = 0, rate = 0, bits = 0, format = 0, dataOffset = 0, dataLength = 0
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const size = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (size > bytes.length - start) return null
    if (tag(offset) === 'fmt ' && size >= 16) {
      format = view.getUint16(start, true); channels = view.getUint16(start + 2, true)
      rate = view.getUint32(start + 4, true); bits = view.getUint16(start + 14, true)
    }
    if (tag(offset) === 'data') { dataOffset = start; dataLength = size }
    offset = start + size + (size % 2)
  }
  if (format !== 1 || bits !== 16 || channels < 1 || channels > 2 || rate < 8000 || rate > 96000 || !dataLength) return null
  const frames = Math.floor(dataLength / (channels * 2))
  if (!frames || frames > rate * 120) return null
  const windowFrames = Math.max(1, Math.round(rate / 20))
  const result = new Uint8Array(Math.ceil(frames / windowFrames))
  for (let window = 0; window < result.length; window++) {
    let energy = 0, samples = 0
    const end = Math.min(frames, (window + 1) * windowFrames)
    // Sample every fourth frame to keep even long responses inexpensive.
    for (let frame = window * windowFrames; frame < end; frame += 4) {
      for (let channel = 0; channel < channels; channel++) {
        const value = view.getInt16(dataOffset + (frame * channels + channel) * 2, true) / 32768
        energy += value * value; samples++
      }
    }
    result[window] = samples ? Math.min(5, Math.floor(Math.sqrt(energy / samples) * 55)) : 0
  }
  return result
}
function audioData(base64: string): { blob: Blob; envelope: Uint8Array | null } {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return { blob: new Blob([bytes], { type: 'audio/wav' }), envelope: wavEnvelope(bytes) }
}
function textOf(error: unknown) {
  return error instanceof Error ? error.message : 'پردازش انجام نشد؛ دوباره تلاش کنید.'
}
function isAbort(error: unknown) {
  return error instanceof DOMException && error.name === 'AbortError'
}

/** Session owns the microphone and all pending requests; dispose/stop always release it. */
export class VoiceEngine {
  private snapshot = { ...initialVoiceSnapshot }
  private session = 0
  private abort = new AbortController()
  private stream: MediaStream | null = null
  private context: AudioContext | null = null
  private processor: AudioNode | null = null
  private resampler: StreamingResampler | null = null
  private turn: Turn | null = null
  private preRoll = new Float32Array(0)
  private calibration = 0
  private noiseFloor = 0.004
  private sensitivity = 'balanced'
  private silenceSeconds = 1.3
  private autoResume = true
  private playbackRate = 1
  private asr: AsrEngine | undefined
  private speaker: NeuralVoice | undefined
  private deviceId = ''
  private reviewBeforeReply = false
  private history: VoiceHistoryItem[] = []
  private audio: HTMLAudioElement | null = null
  private audioUrl: string | null = null
  private playbackEnvelope: Uint8Array | null = null
  private meterFrame: number | null = null
  private disposed = false

  constructor(private onChange: (state: VoiceSnapshot) => void) {}
  private emit(patch: Partial<VoiceSnapshot>) {
    Object.assign(this.snapshot, patch)
    if (!this.disposed) this.onChange({ ...this.snapshot })
  }
  private current(id: number) { return !this.disposed && id === this.session }
  setTranscript(text: string) { if (!this.snapshot.speechStarted && this.snapshot.phase === 'idle') this.emit({ transcript: text }) }
  setSensitivity(value: string) { if (['high', 'balanced', 'near'].includes(value)) this.sensitivity = value }
  setSilenceSeconds(value: number) { if (Number.isFinite(value)) this.silenceSeconds = Math.max(.8, Math.min(3, value)) }
  setAutoResume(value: boolean) { this.autoResume = value }
  setAsr(value: AsrEngine | undefined) { if (!this.snapshot.running) this.asr = value }
  setSpeaker(value: NeuralVoice | undefined) { this.speaker = value }
  setPlaybackRate(value: number) {
    if (!Number.isFinite(value)) return
    this.playbackRate = Math.max(.75, Math.min(1.35, value))
    if (this.audio) this.audio.playbackRate = this.playbackRate
  }
  setDevice(value: string) { if (!this.snapshot.running) this.deviceId = value }
  setReviewBeforeReply(value: boolean) { this.reviewBeforeReply = value }

  async start() {
    if (this.snapshot.running || this.snapshot.phase !== 'idle') return
    const id = ++this.session
    this.abort = new AbortController()
    this.pauseAudio()
    this.emit({ running: true, phase: 'permission', error: '', info: 'در انتظار اجازهٔ میکروفون…', level: 0 })
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        throw new Error('میکروفون به HTTPS یا localhost و مرورگر سازگار نیاز دارد.')
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: {
        channelCount: { ideal: 1 }, echoCancellation: { ideal: true }, noiseSuppression: { ideal: true },
        autoGainControl: { ideal: false }, deviceId: this.deviceId ? { exact: this.deviceId } : undefined,
      } })
      if (!this.current(id)) { stream.getTracks().forEach(track => track.stop()); return }
      this.stream = stream
      const track = stream.getAudioTracks()[0]
      track.onended = () => { if (this.current(id)) { this.stop(); this.emit({ error: 'میکروفون قطع شد یا دسترسی آن لغو شد.' }) } }
      let ctx: AudioContext
      try { ctx = new AudioContext({ sampleRate: RATE }) } catch { ctx = new AudioContext() }
      this.context = ctx
      this.resampler = new StreamingResampler(ctx.sampleRate)
      const source = ctx.createMediaStreamSource(stream)
      const high = ctx.createBiquadFilter(); high.type = 'highpass'; high.frequency.value = 80
      const low = ctx.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = Math.min(6800, ctx.sampleRate * .45)
      source.connect(high).connect(low)
      let processor: AudioNode
      if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
        try {
          await ctx.audioWorklet.addModule('/sayvis-audio-worklet.js')
          if (!this.current(id)) return
          const node = new AudioWorkletNode(ctx, 'sayvis-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
          node.port.onmessage = event => this.frame(event.data as Float32Array, id)
          processor = node
        } catch (error) {
          if (!this.current(id)) return
          // Older browsers can still capture through ScriptProcessor.
          processor = this.legacyProcessor(ctx, id)
        }
      } else processor = this.legacyProcessor(ctx, id)
      this.processor = processor
      const mute = ctx.createGain(); mute.gain.value = 0
      low.connect(processor).connect(mute).connect(ctx.destination)
      await ctx.resume()
      if (!this.current(id)) return
      this.preRoll = new Float32Array(0); this.calibration = 0; this.noiseFloor = 0.004; this.turn = null
      const confirmed = track.getSettings().noiseSuppression === true
      this.emit({ phase: 'listening', noiseSuppression: confirmed ? 'confirmed' : 'unconfirmed',
        info: 'یک لحظه سکوت کنید تا سطح صدای محیط سنجیده شود؛ سپس صحبت کنید.' })
    } catch (error) {
      if (!this.current(id)) return
      this.releaseCapture()
      const denied = error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')
      this.emit({ running: false, phase: 'idle', level: 0, error: denied
        ? 'اجازهٔ میکروفون داده نشد. مجوز مرورگر و اجازهٔ iframe را بررسی کنید یا پیش‌نمایش را در برگهٔ جدا باز کنید.'
        : textOf(error), info: '' })
    }
  }

  private legacyProcessor(ctx: AudioContext, id: number): ScriptProcessorNode {
    const node = ctx.createScriptProcessor(2048, 1, 1)
    node.onaudioprocess = event => this.frame(event.inputBuffer.getChannelData(0).slice(), id)
    return node
  }

  private frame(input: Float32Array, id: number) {
    if (!this.current(id) || !this.snapshot.running || this.snapshot.phase !== 'listening' || !this.resampler) return
    const samples = this.resampler.push(input)
    if (!samples.length) return
    let power = 0
    for (const sample of samples) power += sample * sample
    const rms = Math.sqrt(power / samples.length)
    this.emit({ level: Math.min(5, Math.floor(rms * 55)) })
    if (this.calibration < RATE * .6) {
      this.noiseFloor = this.calibration ? this.noiseFloor * .8 + rms * .2 : rms
      this.calibration += samples.length
      if (this.calibration >= RATE * .6) this.emit({ info: 'گوش می‌دهم؛ پس از مکث، پاسخ آماده می‌شود.' })
      return
    }
    const factor = this.sensitivity === 'high' ? 1.45 : this.sensitivity === 'near' ? 2.8 : 2.1
    const minimum = this.sensitivity === 'high' ? .006 : this.sensitivity === 'near' ? .014 : .009
    const threshold = Math.max(minimum, this.noiseFloor * factor)
    const voiced = rms > threshold
    if (!this.turn) {
      this.preRoll = concat(this.preRoll, samples).slice(-PRE_ROLL)
      if (!voiced) { this.noiseFloor = this.noiseFloor * .98 + rms * .02; return }
      this.turn = { buffer: this.preRoll, total: this.preRoll.length, silence: 0, hasNewVoice: true,
        text: '', pending: Promise.resolve(), error: '' }
      this.preRoll = new Float32Array(0)
      this.emit({ transcript: '', answer: '', answerModel: '', speechStarted: true, turnSeconds: 0, error: '', info: 'در حال دریافت گفتار؛ متن تکه‌تکه ظاهر می‌شود.' })
    } else {
      const turn = this.turn
      turn.buffer = concat(turn.buffer, samples)
      turn.total += samples.length
      const seconds = Math.min(45, Math.floor(turn.total / RATE))
      if (seconds !== this.snapshot.turnSeconds) this.emit({ turnSeconds: seconds })
      if (voiced) { turn.silence = 0; turn.hasNewVoice = true } else turn.silence += samples.length
      if (turn.buffer.length >= CHUNK) {
        const audio = turn.buffer.slice(0, CHUNK)
        const remainder = turn.buffer.slice(CHUNK)
        turn.buffer = concat(audio.slice(-OVERLAP), remainder)
        turn.hasNewVoice = voiced && remainder.length > 0
        this.enqueue(turn, audio, id)
      }
      if (turn.silence >= this.silenceSeconds * RATE || turn.total >= MAX_TURN) void this.finishTurn()
    }
  }

  private enqueue(turn: Turn, audio: Float32Array, id: number) {
    const payload = encodePCM(audio)
    turn.pending = turn.pending.then(async () => {
      if (!this.current(id) || turn.error) return
      try {
        const result = await api.transcribeVoice(payload, this.abort.signal, this.asr)
        if (!this.current(id)) return
        turn.text = mergeTranscript(turn.text, result.text)
        this.emit({ transcript: turn.text })
      } catch (error) {
        if (!this.current(id) || isAbort(error)) return
        turn.error = textOf(error)
        // Avoid silently answering from an incomplete recording.
        if (this.snapshot.phase === 'listening') queueMicrotask(() => { if (this.turn === turn) void this.finishTurn() })
      }
    })
  }

  async finishTurn() {
    const turn = this.turn
    if (!turn || this.snapshot.phase !== 'listening') return
    const id = this.session
    this.turn = null
    this.emit({ phase: 'transcribing', speechStarted: false, level: 0, info: 'در حال تکمیل متن گفتار…' })
    if (turn.hasNewVoice && turn.buffer.length >= RATE * .2) this.enqueue(turn, turn.buffer, id)
    await turn.pending
    if (!this.current(id)) return
    if (turn.error) {
      this.stop()
      this.emit({ transcript: turn.text, error: `بخشی از گفتار پردازش نشد: ${turn.error} متن باقی‌مانده را بررسی کنید.`, info: '' })
      return
    }
    const text = turn.text.trim()
    if (!text) {
      this.emit({ phase: 'listening', info: 'گفتاری تشخیص داده نشد. نزدیک‌تر به میکروفون دوباره صحبت کنید.' })
      return
    }
    if (text.length > 1200) {
      this.stop(); this.emit({ transcript: text, error: 'متن طولانی است؛ آن را به کمتر از ۱۲۰۰ نویسه کوتاه و ارسال کنید.', info: '' }); return
    }
    if (this.reviewBeforeReply) {
      this.stop()
      this.emit({ transcript: text, info: 'متن را بررسی و اصلاح کنید، سپس برای پاسخ بفرستید.' })
      return
    }
    await this.respond(text, id)
  }

  async sendText(text: string) {
    const trimmed = text.trim()
    if (!trimmed || trimmed.length > 1200 || this.snapshot.running || this.snapshot.phase !== 'idle') return
    const id = ++this.session
    this.abort = new AbortController()
    this.emit({ transcript: trimmed, answer: '', answerModel: '', error: '' })
    await this.respond(trimmed, id)
  }

  private async respond(text: string, id: number) {
    // Never let a synthesis failure make the new answer replay an older one.
    this.clearAudio()
    this.emit({ phase: 'thinking', canReplay: false, ttsWarning: '', info: 'در حال تحلیل با مدل زبانی همین سرور…', error: '' })
    try {
      const result = await api.voiceReply(text, this.history.slice(-4), this.abort.signal)
      if (!this.current(id)) return
      this.history = [...this.history, { role: 'user' as const, text: text.slice(0, 600) }, { role: 'assistant' as const, text: result.text.slice(0, 600) }].slice(-4)
      this.emit({ answer: result.text, answerModel: result.model_label || '', history: [...this.history], info: 'در حال آماده‌کردن صدای پاسخ…' })
      const output = await api.synthesizeVoice(result.text, this.abort.signal, this.speaker)
      if (!this.current(id)) return
      this.loadAudio(output.audio_base64)
      this.emit({ canReplay: true, ttsWarning: output.fallback ? 'صدای عصبی در دسترس نبود؛ این پاسخ با صدای جایگزین eSpeak خوانده شد.' : '' })
      await this.play(id)
    } catch (error) {
      if (!this.current(id) || isAbort(error)) return
      if (this.snapshot.running && !this.autoResume) this.stop()
      this.emit({ phase: this.snapshot.running ? 'listening' : 'idle', error: textOf(error), info: '' })
    }
  }

  /** Play a short local sample without asking the language model or saving it. */
  async previewSpeaker() {
    if (this.snapshot.running || this.snapshot.phase !== 'idle' || !this.speaker) return
    const id = ++this.session
    this.abort = new AbortController()
    this.clearAudio()
    this.emit({ phase: 'thinking', canReplay: false, ttsWarning: '', error: '', info: 'در حال آماده‌کردن نمونهٔ صدا…' })
    try {
      const output = await api.synthesizeVoice('سلام، من سایویس هستم. چطور می‌توانم کمکتان کنم؟', this.abort.signal, this.speaker)
      if (!this.current(id)) return
      this.loadAudio(output.audio_base64)
      this.emit({ ttsWarning: output.fallback ? 'نمونه با صدای جایگزین eSpeak خوانده شد؛ صدای انتخاب‌شده آماده نبود.' : '' })
      await this.play(id, true)
    } catch (error) {
      if (!this.current(id) || isAbort(error)) return
      this.emit({ phase: 'idle', error: textOf(error), info: '' })
    }
  }

  private loadAudio(base64: string) {
    this.clearAudio()
    const output = audioData(base64)
    this.playbackEnvelope = output.envelope
    this.audioUrl = URL.createObjectURL(output.blob)
    this.audio = new Audio(this.audioUrl)
    this.emit({ playbackMeter: Boolean(output.envelope) })
  }
  private afterPlayback() {
    this.stopMeter()
    if (this.snapshot.running && !this.autoResume) {
      this.stop()
      this.emit({ info: 'پاسخ تمام شد و میکروفون متوقف است.' })
    } else {
      this.emit({ phase: this.snapshot.running ? 'listening' : 'idle', info: this.snapshot.running ? 'گوش می‌دهم؛ می‌توانید دوباره صحبت کنید.' : '' })
    }
  }
  private async play(id: number, sample = false) {
    if (!this.audio) return
    const audio = this.audio
    audio.playbackRate = this.playbackRate
    this.emit({ phase: 'speaking', info: sample ? 'در حال پخش نمونهٔ صدای انتخاب‌شده.' : 'در حال پخش پاسخ؛ دریافت صدا موقتاً متوقف است.' })
    audio.onended = () => { if (this.current(id) && this.audio === audio) this.afterPlayback() }
    audio.onerror = () => { if (this.current(id)) { this.afterPlayback(); this.emit({ error: 'پخش صدا ناموفق بود.', info: '' }) } }
    try {
      await audio.play()
      if (this.current(id) && this.audio === audio && !audio.paused) this.startMeter(id, audio)
    } catch {
      if (this.current(id)) { this.afterPlayback(); this.emit({ error: sample ? 'پخش نمونه مجاز نشد؛ دوباره تلاش کنید.' : 'پخش خودکار مجاز نشد؛ دکمهٔ پخش پاسخ را بزنید.', info: '' }) }
    }
  }
  private startMeter(id: number, audio: HTMLAudioElement) {
    this.stopMeter()
    if (!this.playbackEnvelope) return
    const tick = () => {
      if (!this.current(id) || this.audio !== audio || audio.paused || audio.ended || !this.playbackEnvelope) return
      const index = Math.floor(audio.currentTime * 20)
      const level = this.playbackEnvelope[Math.min(this.playbackEnvelope.length - 1, Math.max(0, index))] ?? 0
      if (level !== this.snapshot.level) this.emit({ level })
      this.meterFrame = requestAnimationFrame(tick)
    }
    this.meterFrame = requestAnimationFrame(tick)
  }
  private stopMeter() {
    if (this.meterFrame !== null) cancelAnimationFrame(this.meterFrame)
    this.meterFrame = null
    if (this.snapshot.level !== 0) this.emit({ level: 0 })
  }
  stopPlayback() {
    if (this.snapshot.phase !== 'speaking') return
    this.pauseAudio()
    this.afterPlayback()
  }
  async replay() {
    if (!this.audio || this.snapshot.speechStarted || !['idle', 'listening'].includes(this.snapshot.phase)) return
    this.audio.currentTime = 0
    await this.play(this.session)
  }
  private pauseAudio() {
    this.stopMeter()
    if (this.audio) { this.audio.onended = null; this.audio.onerror = null; this.audio.pause() }
  }
  private clearAudio() {
    this.pauseAudio(); this.audio = null; this.playbackEnvelope = null
    if (this.audioUrl) URL.revokeObjectURL(this.audioUrl)
    this.audioUrl = null
    if (this.snapshot.playbackMeter) this.emit({ playbackMeter: false })
  }
  private releaseCapture() {
    if (this.processor) {
      if (typeof AudioWorkletNode !== 'undefined' && this.processor instanceof AudioWorkletNode) this.processor.port.close()
      if ('onaudioprocess' in this.processor) (this.processor as ScriptProcessorNode).onaudioprocess = null
      this.processor.disconnect()
    }
    this.processor = null
    this.stream?.getTracks().forEach(track => { track.onended = null; track.stop() }); this.stream = null
    if (this.context && this.context.state !== 'closed') void this.context.close().catch(() => {})
    this.context = null; this.resampler = null
  }
  stop() {
    ++this.session; this.abort.abort(); this.releaseCapture(); this.pauseAudio()
    this.turn = null; this.preRoll = new Float32Array(0)
    this.emit({ running: false, phase: 'idle', speechStarted: false, level: 0, turnSeconds: 0,
      info: 'میکروفون متوقف شد. بخش پردازش‌نشدهٔ گفتار ممکن است ثبت نشده باشد.' })
  }
  clear() {
    this.stop(); this.clearAudio(); this.history = []
    this.emit({ transcript: '', answer: '', history: [], error: '', info: '', ttsWarning: '', canReplay: false })
  }
  dispose() { this.disposed = true; this.stop(); this.clearAudio(); this.history = [] }
}
