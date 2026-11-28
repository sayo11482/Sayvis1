package com.example.sayvis.ai

import com.example.sayvis.settings.AiSettings
import kotlinx.coroutines.delay

/**
 * Limited rule/template responder used when a language-model provider is not
 * selected or reachable. It is not a local LLM and does not verify tools,
 * market information, account security, or completed actions.
 */
class LocalCognitiveProvider : AIProvider {

    override val providerType: ProviderType = ProviderType.LOCAL_COGNITIVE

    override fun isConfigured(settings: AiSettings): Boolean = true

    override suspend fun generateResponse(
        context: AiRequestContext,
        settings: AiSettings
    ): AIResponse {
        val start = System.currentTimeMillis()
        delay(180) // perceptible thinking state, still instant

        val prompt = context.prompt.trim()
        val lower = prompt.lowercase()
        val languageFa = context.languageFa
        val uic = context.uicContext.trim()
        val sys = context.systemContext.trim()
        val historyLast = context.history.takeLast(2).joinToString(" | ") { "${it.role}: ${it.text.take(60)}" }

        var suggestedAction: String? = null

        val text: String = if (languageFa) {
            buildPersianAnswer(prompt, lower, uic, sys, historyLast) { action -> suggestedAction = action }
        } else {
            buildEnglishAnswer(prompt, lower, uic, sys, historyLast) { action -> suggestedAction = action }
        }

        // This provider is a small rule/template fallback, not a local LLM.
        // Label every answer rather than implying a live model or verified facts.
        val notice = if (languageFa) {
            "⚠ پاسخ محلیِ محدود و مبتنی بر الگو است، نه پاسخ مدل زبانی؛ وضعیت امنیت، بازار یا اجرای عملیات را تأیید نمی‌کند.\n\n"
        } else {
            "⚠ Limited local template response, not a language model; it does not verify security, market data, or completed actions.\n\n"
        }
        return AIResponse(
            text = notice + text,
            providerUsed = ProviderType.LOCAL_COGNITIVE,
            model = "sayvis-sovereign-core-v5.5",
            isOfflineMode = true,
            suggestedAction = suggestedAction,
            processingTimeMs = System.currentTimeMillis() - start
        )
    }

    private fun buildPersianAnswer(
        prompt: String,
        lower: String,
        uic: String,
        sys: String,
        history: String,
        onAction: (String) -> Unit
    ): String {
        // 1) Greetings & small talk
        if (isGreetingFa(lower)) {
            return "سلام! من پاسخ‌گوی محلی سایویس هستم. 🌟\n" +
                "می‌توانم راهنمایی محدود و از پیش تعریف‌شده ارائه کنم؛ برای پاسخ مدل زبانی، یک سرویس در دسترس را تنظیم کنید."
        }
        if (containsAny(lower, "ممنون", "تشکر", "مرسی", "سپاس")) {
            return "خواهش می‌کنم! همیشه در کنارت هستم. اگر کارِ دیگری دارید — مثلاً ساختِ مأموریت، بررسیِ بازار، یا ترجمه — فقط بگویید."
        }
        // 2) Persona
        if (containsAny(lower, "کیستی", "کی هستی", "چی هستی", "سایویس چیست", "هوش مصنوعی")) {
            return "من پاسخ‌گوی محلی سایویس هستم و از الگوهای از پیش تعریف‌شده استفاده می‌کنم. " +
                "وضعیت واقعی مأموریت‌ها، امنیت و درگاه معاملات را باید در بخش مربوط بررسی کنید؛ برای پاسخ مدل زبانی یک سرویس در دسترس لازم است."
        }
        // 3) Core domains — high-value branches
        if (containsAny(lower, "مأموریت", "ماموریت", "وظیفه", "هدف", "کار")) {
            onAction("بررسی مأموریت‌های فعال و مسدودشده")
            val ctx = if (uic.isNotBlank()) "اطلاعات زمینه‌ای ارائه شده است. " else ""
            val sysLine = if (sys.contains("مأموریت فعال")) "• $sys" else ""
            return "راهنمای محلی: ${ctx}برای مشاهده، ساخت یا تغییر مأموریت از صفحهٔ مأموریت‌ها استفاده کنید. " +
                "این پاسخ به‌تنهایی مأموریتی را اجرا یا وضعیت آن را تأیید نمی‌کند. $sysLine"
        }
        if (containsAny(lower, "امنیت", "قفل اضطراری", "دستگاه", "جفت", "رمز", "هک")) {
            onAction("بازبینی گزارش رویدادها و دستگاه‌ها")
            return "این پاسخ محلی دستگاه‌های جفت‌شده یا گزارش ممیزی را بررسی نکرده است. برای مشاهدهٔ وضعیت واقعی، بخش امنیت و دستگاه‌ها را باز کنید. " +
                "قفل اضطراری در تنظیمات امنیت در دسترس است؛ وضعیت و محدودیت‌های هر اقدام را جداگانه بررسی کنید."
        }
        if (containsAny(lower, "ترید", "معامله", "بازار", "متاتریدر", "بروکر", "طلا", "دلار", "ارز", "سهام", "بیت", "کریپتو", "فارکس")) {
            onAction("باز کردن درگاه ترمینال ترید")
            return "این پاسخ محلی اتصال بروکر، تازگی قیمت، تحلیل LIT یا آمادگی معاملهٔ واقعی را بررسی نکرده است.\n" +
                "برای بررسی اتصال و وضعیت واقعی، درگاه معاملاتی و منبع داده را مشاهده کنید؛ شبیه‌سازی معادل سفارش واقعی نیست."
        }
        if (containsAny(lower, "اسکریپت", "کد", "خودکارسازی", "ربات", "برنامه نویسی", "python", "kotlin")) {
            onAction("باز کردن ویرایشگر اسکریپت")
            return "امکانات اسکریپت را در بخش ابزارها بررسی کنید؛ این پاسخ محلی اسکریپتی تولید یا اجرا نکرده است."
        }
        if (containsAny(lower, "تنظیمات", "کلید", "api", "زبان", "فارسی", "انگلیسی")) {
            onAction("باز کردن تنظیمات نرم‌افزار")
            return "گزینه‌های زبان، سرویس هوش، درگاه ترید و امنیت در تنظیمات قرار دارند. " +
                "وضعیت ذخیره‌سازی کلید را روی دستگاه بررسی کنید؛ در صورت در دسترس نبودن Keystore، حالت جایگزین رمزنگاری واقعی نیست."
        }
        if (containsAny(lower, "ترجمه", "translate", "انگلیسی به فارسی")) {
            return "واژه‌نامهٔ محلی پوشش محدودی دارد و ترجمهٔ متن آزاد یا دقت آن را تضمین نمی‌کند. برای متن آزاد به سرویس ترجمه یا مدل در دسترس نیاز است."
        }
        if (containsAny(lower, "چگونه", "چطور", "چرا", "چیست", "چقدر", "کی", "کجا", "راهنما", "آموزش", "توضیح")) {
            // Generic how-to / what-is — give structured answer
            return sovereignGeneralFa(prompt, uic, sys, history)
        }
        // 4) Generic limited guidance
        return sovereignGeneralFa(prompt, uic, sys, history)
    }

    private fun sovereignGeneralFa(prompt: String, uic: String, sys: String, history: String): String {
        val contextLine = when {
            sys.isNotBlank() && sys.length < 240 -> "\n\n📡 زمینهٔ ارائه‌شده: $sys"
            uic.isNotBlank() && uic.length < 240 -> "\n\n🧠 پروندهٔ شناختی: ${uic.take(180)}"
            history.isNotBlank() -> "\n\n💬 گفتگوی قبلی: $history"
            else -> ""
        }
        return "راهنمای محلی محدود سایویس:\n" +
            "برای «$prompt» در این حالت پاسخ تخصصی یا تحلیل تأییدشده در دسترس نیست. " +
            "می‌توانید هدف را مشخص و به مراحل کوچک تقسیم کنید؛ برای پاسخ دقیق از سرویس مدلِ در دسترس استفاده کنید.$contextLine\n\nبرای ثبت کارها، صفحهٔ مأموریت‌ها را باز کنید."
    }

    private fun buildEnglishAnswer(
        prompt: String,
        lower: String,
        uic: String,
        sys: String,
        history: String,
        onAction: (String) -> Unit
    ): String {
        if (isGreetingEn(lower)) {
            return "Hello! I am the local SAYVIS responder. 🌟\n" +
                "I can offer limited prewritten guidance. Configure an available provider for language-model responses."
        }
        if (containsAny(lower, "who are you", "what are you", "sayvis")) {
            return "I am the local SAYVIS responder, using prewritten rules and templates. " +
                "Check missions, security and trading in their respective screens; a reachable provider is needed for language-model responses."
        }
        if (containsAny(lower, "mission", "task", "goal")) {
            onAction("Inspect active missions & blockers")
            return "Local guidance: open the missions screen to view, create or change tasks. " +
                "This response does not itself execute a mission or verify its status."
        }
        if (containsAny(lower, "security", "lock", "device", "pair")) {
            onAction("Audit device sessions & trust")
            return "This local response has not checked paired devices or the audit log. Open Security and Devices to inspect their actual status. " +
                "The emergency lock is available in security settings; verify the constraints of each action separately."
        }
        if (containsAny(lower, "trade", "trading", "market", "broker", "metatrader", "gold", "crypto", "forex", "stock")) {
            onAction("Open the trading terminal gateway")
            return "This local response has not checked the broker connection, price freshness or live-trading readiness. " +
                "Inspect the trading gateway and data source for their actual state; simulation is not a real broker order."
        }
        if (containsAny(lower, "script", "code", "automation", "bot", "program")) {
            onAction("Open the script editor")
            return "Inspect the scripting tools in the application; this local response has not generated or executed a script."
        }
        if (containsAny(lower, "settings", "api", "key", "language")) {
            onAction("Open application settings")
            return "Language, AI providers, trading and security options are in Settings. " +
                "Check the actual vault status on the device; if Keystore is unavailable, the fallback is obfuscation rather than encryption."
        }
        if (containsAny(lower, "how", "what", "why", "when", "where", "explain", "guide", "tutorial")) {
            return sovereignGeneralEn(prompt, uic, sys, history)
        }
        return sovereignGeneralEn(prompt, uic, sys, history)
    }

    private fun sovereignGeneralEn(prompt: String, uic: String, sys: String, history: String): String {
        val ctx = when {
            sys.isNotBlank() && sys.length < 240 -> "\n\n📡 Supplied context: $sys"
            uic.isNotBlank() && uic.length < 240 -> "\n\n🧠 Cognitive profile: ${uic.take(180)}"
            history.isNotBlank() -> "\n\n💬 Previous: $history"
            else -> ""
        }
        return "SAYVIS limited local guidance:\n" +
            "No verified subject-specific answer is available here for \"$prompt\". You can define the objective and break it into smaller steps; " +
            "use a reachable language-model provider for a detailed answer.$ctx\n\nOpen missions to track your own tasks."
    }

    private fun isGreetingFa(lower: String): Boolean =
        containsAny(lower, "سلام", "درود", "صبح بخیر", "عصر بخیر", "شب بخیر", "خوبی", "چطوری", "سلام سایویس")

    private fun isGreetingEn(lower: String): Boolean =
        containsAny(lower, "hello", "hi there", "hey", "good morning", "good afternoon", "how are you")

    private fun containsAny(haystack: String, vararg needles: String): Boolean =
        needles.any { haystack.contains(it) }
}
