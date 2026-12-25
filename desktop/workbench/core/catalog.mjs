// The manager and workers are roles in one local coordinator. They share the
// selected model; they are not separate remote Arena.ai agents.
export const AGENTS = Object.freeze([
  { id: 'arena', name: 'آرنا', role: 'مدیر و هماهنگ‌کننده', en: 'ARENA MANAGER', color: 'violet' },
  { id: 'analyst', name: 'تحلیلگر', role: 'تحلیل و توسعهٔ پاسخ', en: 'ANALYST', color: 'cyan' },
  { id: 'reviewer', name: 'بازبین', role: 'بازبینی و کنترل کیفیت', en: 'REVIEWER', color: 'mint' },
])

// These are instruction-only skills. They never supply executable code or
// grant filesystem/network permissions to a model.
export const STARTER_SKILLS = Object.freeze([
  {
    id: 'builtin:planning', name: 'برنامه‌ریزی مأموریت', role: 'arena',
    description: 'تقسیم مسئله، تعیین نتیجه و پیگیری مراحل',
    content: 'مسئلهٔ مالک را به چند مرحلهٔ کوتاه و قابل پیگیری تقسیم کن. اگر اطلاعات کافی نیست، آن را صریح بگو. ادعای دسترسی به فایل یا اینترنت نکن.',
  },
  {
    id: 'builtin:analysis', name: 'تحلیل ساخت‌یافته', role: 'analyst',
    description: 'بررسی درخواست و تولید پاسخ اولیه',
    content: 'با استفاده از درخواست و برنامهٔ ارائه‌شده، یک پاسخ دقیق و عملی تهیه کن. فرض‌ها را از واقعیت جدا کن و منبع یا اقدام انجام‌نشده جعل نکن.',
  },
  {
    id: 'builtin:review', name: 'بازبینی مسئولانه', role: 'reviewer',
    description: 'تشخیص خطا، محدودیت و نکات نیازمند بررسی',
    content: 'پاسخ را برای خطا، تناقض، ادعاهای بدون پشتوانه و محدودیت‌ها بازبینی کن. اصلاح‌های مشخص پیشنهاد بده و اگر چیزی را نمی‌دانی صریح بگو.',
  },
])

export const ONLINE_PROVIDERS = Object.freeze({
  openai: { label: 'OpenAI', env: 'OPENAI_API_KEY', format: 'openai', endpoint: 'https://api.openai.com/v1/chat/completions' },
  gemini: { label: 'Google Gemini', env: 'GEMINI_API_KEY', format: 'gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/' },
  anthropic: { label: 'Anthropic', env: 'ANTHROPIC_API_KEY', format: 'anthropic', endpoint: 'https://api.anthropic.com/v1/messages' },
  groq: { label: 'Groq', env: 'GROQ_API_KEY', format: 'openai', endpoint: 'https://api.groq.com/openai/v1/chat/completions' },
  xai: { label: 'xAI', env: 'XAI_API_KEY', format: 'openai', endpoint: 'https://api.x.ai/v1/chat/completions' },
  openrouter: { label: 'OpenRouter', env: 'OPENROUTER_API_KEY', format: 'openai', endpoint: 'https://openrouter.ai/api/v1/chat/completions' },
  deepseek: { label: 'DeepSeek', env: 'DEEPSEEK_API_KEY', format: 'openai', endpoint: 'https://api.deepseek.com/chat/completions' },
})

export const LOCAL_PROVIDERS = Object.freeze({
  ollama: { label: 'Ollama', endpoint: 'http://127.0.0.1:11434' },
  lmstudio: { label: 'LM Studio', endpoint: 'http://127.0.0.1:1234' },
})
