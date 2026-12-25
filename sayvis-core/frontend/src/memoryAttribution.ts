// A source label attached to an import is an owner's claim, not an
// authenticated identity. The JSON snapshot remains after session deletion.
export function memoryAttribution(source: string): string {
  if (source === 'owner') return 'ثبت‌شده توسط شما'
  if (!source.startsWith('conference:')) return 'منبع نامشخص؛ بازبینی توسط شما'
  try {
    const data: unknown = JSON.parse(source.slice('conference:'.length))
    if (!data || typeof data !== 'object') throw new Error('Invalid attribution')
    const record = data as { kind?: unknown; label?: unknown; provider?: unknown; references?: unknown }
    const label = typeof record.label === 'string' ? record.label : 'نامشخص'
    if (record.kind === 'summary') {
      const refs = Array.isArray(record.references) ? record.references.map((ref: unknown) => {
        if (!ref || typeof ref !== 'object') return 'منبع نامشخص'
        const item = ref as { source_label?: unknown; source_kind?: unknown }
        const name = typeof item.source_label === 'string' ? item.source_label : 'نامشخص'
        return item.source_kind === 'manual' ? `${name} (دستی، تأییدنشده)` : name
      }).join('، ') : ''
      const summarySource = record.provider === 'arena' ? 'جمع‌بندی Arena API' : 'جمع‌بندی محلی'
      return `بازبینی شما · ${summarySource}${refs ? ` از ${refs}` : ''}`
    }
    return `بازبینی شما · ${record.kind === 'manual' ? 'پاسخ دستی با نام ادعایی' : 'پاسخ'} ${label}`
  } catch { return 'یادداشت کنفرانس؛ جزئیات منبع موجود نیست' }
}
