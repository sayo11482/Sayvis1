import os from 'node:os'
import { randomInt } from 'node:crypto'
import { LOCAL_PROVIDERS, ONLINE_PROVIDERS } from './catalog.mjs'

const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:+/\-]{0,159}$/
// A loopback server can advertise models that actually run on a remote host.
// Keep only a boolean, never expose the upstream URL in the renderer snapshot.
const REMOTE_MODEL_NAME = /(?:^|[\/:_.-])cloud(?:$|[\/:_.-])/i
const hasRemoteField = value => typeof value === 'string' && value.trim().length > 0
const MAX_RESPONSE = 1_048_576
const keyFor = (provider, model) => `${provider}|${model}`

function validModel(value) {
  return typeof value === 'string' && MODEL_RE.test(value)
}

// Some OpenAI-compatible servers put a model's private reasoning inside
// leading <think> tags. A truncated reasoning block is not a final answer.
function visibleText(value) {
  if (typeof value !== 'string') return ''
  let text = value.trimStart()
  while (/^<think>/i.test(text)) {
    const end = text.toLowerCase().indexOf('</think>', 7)
    if (end < 0) return ''
    text = text.slice(end + 8).trimStart()
  }
  return text
}

function outputResult(value, finishReason, includeMetadata) {
  const text = visibleText(value)
  // Providers use different names for length limits and content filtering.
  const limited = /^(?:length|max_tokens|max_output_tokens|content_filter|safety|recitation|blocklist|prohibited_content|spii)$/i.test(String(finishReason || ''))
  const result = { text: text.slice(0, 16000), limited: limited || text.length > 16000 }
  return includeMetadata ? result : result.text
}

async function boundedJson(response) {
  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > MAX_RESPONSE) throw new Error('پاسخ سرویس بیش از حد بزرگ است.')
  if (!response.body) throw new Error('پاسخ سرویس خالی است.')
  const reader = response.body.getReader()
  const chunks = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > MAX_RESPONSE) {
      await reader.cancel().catch(() => {})
      throw new Error('پاسخ سرویس بیش از حد بزرگ است.')
    }
    chunks.push(value)
  }
  try {
    return JSON.parse(Buffer.concat(chunks.map(chunk => Buffer.from(chunk))).toString('utf8'))
  } catch {
    throw new Error('پاسخ سرویس ساختار معتبر ندارد.')
  }
}

async function requestJson(fetcher, url, options = {}, signal, timeoutMs = 45000) {
  const timeout = AbortSignal.timeout(timeoutMs)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response
  try {
    response = await fetcher(url, { ...options, redirect: 'error', signal: combined })
  } catch (error) {
    if (signal?.aborted) throw new Error('درخواست متوقف شد.')
    throw new Error('ارتباط با سرویس برقرار نشد یا زمان آن تمام شد.')
  }
  if (!response.ok) throw new Error(`سرویس خطای HTTP ${response.status} برگرداند.`)
  return boundedJson(response)
}

/**
 * Network destinations are a fixed local allowlist or a fixed provider host.
 * Keys live only in this process (or in the owner's environment), never in the
 * persisted workspace and never in a URL. Tests can inject a fake fetcher.
 */
export class ProviderRegistry {
  constructor({ fetcher = globalThis.fetch, env = process.env, local = LOCAL_PROVIDERS, online = ONLINE_PROVIDERS } = {}) {
    this.fetcher = fetcher
    this.env = env
    this.local = local
    this.online = online
    this.models = new Map()
    this.keys = new Map()
  }

  publicProviders() {
    return Object.entries(this.online).map(([id, p]) => ({
      id, label: p.label, environmentConfigured: Boolean(this.env[p.env]?.trim()),
    }))
  }

  list() {
    return [...this.models.values()].map(({ key, ...record }) => ({ id: key, ...record }))
  }

  get(id) {
    const record = this.models.get(id)
    if (!record) throw new Error('مدل انتخاب‌شده موجود نیست؛ دوباره جست‌وجو کنید.')
    return record
  }

  async discoverLocal({ signal } = {}) {
    const checks = await Promise.allSettled(Object.entries(this.local).map(async ([provider, settings]) => {
      const url = provider === 'ollama' ? `${settings.endpoint}/api/tags` : `${settings.endpoint}/v1/models`
      const data = await requestJson(this.fetcher, url, { method: 'GET' }, signal, 2200)
      const items = provider === 'ollama' ? data.models : data.data
      if (!Array.isArray(items)) throw new Error('فهرست مدل‌ها قابل خواندن نیست.')
      const safeMeta = value => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 80) : ''
      const seen = new Set(), models = []
      for (const item of items) {
        const name = provider === 'ollama' ? item?.name : item?.id
        if (!validModel(name) || seen.has(name)) continue
        seen.add(name)
        const type = safeMeta(item?.type)
        const remote = hasRemoteField(item?.remote_model) || hasRemoteField(item?.remote_host) ||
          item?.remote === true || item?.is_local === false || /^(?:cloud|remote)$/i.test(type) || REMOTE_MODEL_NAME.test(name)
        models.push({ model: name, family: safeMeta(item?.details?.family || item?.family),
          parameterSize: safeMeta(item?.details?.parameter_size || item?.parameter_size), type, remote })
        if (models.length >= 80) break
      }
      return { provider, models }
    }))
    // Cancellation must not discard the previously discovered model list.
    if (signal?.aborted) throw new Error('درخواست متوقف شد.')
    // A fresh discovery is not an inference test; old readiness is cleared.
    for (const [id, record] of this.models) if (record.kind === 'local') this.models.delete(id)
    const engines = []
    checks.forEach((result, index) => {
      const provider = Object.keys(this.local)[index]
      if (result.status === 'fulfilled') {
        engines.push({ id: provider, label: this.local[provider].label, reachable: true, count: result.value.models.length })
        for (const details of result.value.models) {
          const key = keyFor(provider, details.model)
          this.models.set(key, { key, provider, ...details, label: this.local[provider].label, kind: 'local', status: 'untested', testedAt: null })
        }
      } else engines.push({ id: provider, label: this.local[provider].label, reachable: false, count: 0 })
    })
    return { engines, models: this.list() }
  }

  configureOnline({ provider, model, apiKey } = {}) {
    if (!Object.hasOwn(this.online, provider)) throw new Error('ارائه‌دهندهٔ آنلاین پشتیبانی نمی‌شود.')
    let cleanModel = typeof model === 'string' ? model.trim() : ''
    // Gemini accepts identifiers both with and without the API's models/ prefix.
    if (provider === 'gemini' && cleanModel.startsWith('models/')) cleanModel = cleanModel.slice(7)
    if (!validModel(cleanModel)) throw new Error('شناسهٔ مدل معتبر نیست.')
    const entered = typeof apiKey === 'string' ? apiKey.trim() : ''
    if (entered.length > 4096 || /[\r\n\u0000]/.test(entered)) throw new Error('تنظیم اتصال معتبر نیست.')
    const secret = entered || (this.env[this.online[provider].env] || '').trim()
    if (!secret) throw new Error('برای این ارائه‌دهنده تنظیم محلی لازم است.')
    this.keys.set(provider, secret)
    // Reconfiguring a key invalidates all earlier tests of that provider.
    for (const record of this.models.values()) {
      if (record.provider === provider) { record.status = 'untested'; record.testedAt = null }
    }
    const key = keyFor(provider, cleanModel)
    this.models.set(key, { key, provider, model: cleanModel, label: this.online[provider].label, kind: 'online', status: 'untested', testedAt: null })
    return this.list()
  }

  markFailed(id) {
    const record = this.models.get(id)
    if (record) { record.status = 'error'; record.testedAt = null }
  }

  async testModel({ id, consentExternal, signal } = {}) {
    const record = this.get(id)
    if ((record.kind === 'online' || record.remote) && consentExternal !== true) throw new Error('آزمون مدل آنلاین یا دوردست نیازمند تأیید ارسال درخواست است.')
    try {
      // A fresh challenge detects a fixed canned response, but is not proof of
      // reasoning, authenticity of the server, or future answer quality.
      const code = String(randomInt(100000, 1000000))
      const answer = await this.complete(id, 'Repeat the six-digit code exactly.',
        `Reply with the following six digits exactly.\nSAYVIS-CODE: ${code}`, { signal, maxTokens: 96, timeoutMs: 90000 })
      if (signal?.aborted) throw new Error('درخواست متوقف شد.')
      if (!answer.trim()) throw new Error('پاسخ نهایی خالی بود؛ مدل ممکن است فقط متن تفکر برگردانده باشد.')
      const digits = answer.replace(/[۰-۹٠-٩]/gu, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit) >= 0
        ? '۰۱۲۳۴۵۶۷۸۹'.indexOf(digit) : '٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
      if (!new RegExp(`(?:^|[^0-9])${code}(?:$|[^0-9])`).test(digits)) {
        throw new Error('پاسخ مدل کد تصادفی آزمون را بازنگرداند؛ مدل یا تنظیمات آن را بررسی کنید.')
      }
      record.status = 'ready'
      record.testedAt = Date.now()
      return this.list()
    } catch (error) {
      if (!signal?.aborted) { record.status = 'error'; record.testedAt = null }
      throw error
    }
  }

  async complete(id, system, prompt, { signal, maxTokens = 384, timeoutMs = 180000, includeMetadata = false, jsonMode = false, contextTokens = 2048 } = {}) {
    const record = this.get(id)
    const cap = Math.max(8, Math.min(1024, Number(maxTokens) || 384))
    // Qwen3 hybrid models support /no_think. Local missions use it to avoid
    // exhausting the small token budget on a non-final reasoning block.
    const localQwen3 = record.kind === 'local' && /(?:^|\/)qwen3(?:[.0-9:_-]|$)/i.test(record.model)
    const userText = prompt.slice(0, 24000) + (localQwen3 ? '\n/no_think' : '')
    const messages = [{ role: 'system', content: system.slice(0, 16000) }, { role: 'user', content: userText }]
    let json
    if (record.provider === 'ollama') {
      json = await requestJson(this.fetcher, `${this.local.ollama.endpoint}/api/chat`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: record.model, messages, stream: false, ...(localQwen3 ? { think: false } : {}),
          ...(jsonMode ? { format: 'json' } : {}),
          options: { num_predict: cap, num_ctx: contextTokens === 4096 ? 4096 : 2048, num_thread: Math.max(1, Math.min(4, os.cpus().length)) } }),
      }, signal, timeoutMs)
      return outputResult(json?.message?.content, json?.done_reason, includeMetadata)
    }
    if (record.provider === 'lmstudio') {
      json = await requestJson(this.fetcher, `${this.local.lmstudio.endpoint}/v1/chat/completions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: record.model, messages, max_tokens: cap, stream: false,
          ...(jsonMode ? { response_format: { type: 'json_object' } } : {}) }),
      }, signal, timeoutMs)
      return outputResult(json?.choices?.[0]?.message?.content, json?.choices?.[0]?.finish_reason, includeMetadata)
    }
    const config = this.online[record.provider]
    const secret = this.keys.get(record.provider)
    if (!config || !secret) throw new Error('اتصال آنلاین تنظیم نشده است.')
    if (config.format === 'gemini') {
      const url = `${config.endpoint}${encodeURIComponent(record.model)}:generateContent`
      json = await requestJson(this.fetcher, url, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': secret },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: messages[0].content }] },
          contents: [{ role: 'user', parts: [{ text: messages[1].content }] }], generationConfig: { maxOutputTokens: cap } }),
      }, signal, timeoutMs)
      return outputResult((json?.candidates?.[0]?.content?.parts || []).filter(part => !part?.thought).map(part => part?.text || '').join(''),
        json?.candidates?.[0]?.finishReason, includeMetadata)
    }
    if (config.format === 'anthropic') {
      json = await requestJson(this.fetcher, config.endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': secret, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: record.model, system: messages[0].content, messages: [messages[1]], max_tokens: cap }),
      }, signal, timeoutMs)
      return outputResult((json?.content || []).filter(part => part?.type === 'text').map(part => part.text || '').join(''),
        json?.stop_reason, includeMetadata)
    }
    const body = { model: record.model, messages, stream: false }
    if (record.provider === 'openai') body.max_completion_tokens = cap
    else body.max_tokens = cap
    json = await requestJson(this.fetcher, config.endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` }, body: JSON.stringify(body),
    }, signal, timeoutMs)
    return outputResult(json?.choices?.[0]?.message?.content, json?.choices?.[0]?.finish_reason, includeMetadata)
  }
}
