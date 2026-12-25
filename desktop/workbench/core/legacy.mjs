import os from 'node:os'
import path from 'node:path'
import { promises as fs } from 'node:fs'

const MAX_BYTES = 256 * 1024

/**
 * Parse the previous desktop configuration after approval and retain only its
 * Gemini fields. The renderer cannot choose a path; no file is modified/copied.
 * `home` is injectable solely for isolated tests.
 */
export async function readLegacyGemini({ approved, home = os.homedir() } = {}) {
  if (approved !== true) throw new Error('خواندن تنظیمات پیشین نیازمند تأیید شماست.')
  const file = path.join(home, '.sayvis', 'config.json')
  let handle
  try {
    handle = await fs.open(file, 'r')
    const info = await handle.stat()
    if (!info.isFile() || info.size > MAX_BYTES) throw new Error('invalid file')
    // Use a bounded read even if a different local process grows the file.
    const buffer = Buffer.alloc(MAX_BYTES + 1)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    if (bytesRead > MAX_BYTES) throw new Error('file too large')
    const data = JSON.parse(buffer.subarray(0, bytesRead).toString('utf8'))
    const apiKey = typeof data?.geminiKey === 'string' ? data.geminiKey.trim() : ''
    const model = typeof data?.geminiModel === 'string' && data.geminiModel.trim()
      ? data.geminiModel.trim() : 'gemini-3.6-flash'
    if (!apiKey) throw new Error('missing key')
    return { provider: 'gemini', model, apiKey }
  } catch {
    throw new Error('تنظیم Gemini نسخهٔ پیشین یافت نشد یا قابل خواندن نیست؛ فایل قبلی تغییر نکرد.')
  } finally {
    await handle?.close().catch(() => {})
  }
}
