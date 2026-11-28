package com.example.sayvis.ai

import android.util.Log
import com.example.sayvis.settings.AiProviderKind
import com.example.sayvis.settings.AiSettings

/**
 * Routes requests through configured providers, with a limited local template
 * fallback when no provider responds. The fallback is not a language model.
 * Emergency lock returns a local, read-only response with an explicit notice.
 */
open class AIOrchestrator(
    private val geminiProvider: GeminiProvider = GeminiProvider(),
    private val deepSeekProvider: OpenAiCompatibleProvider = OpenAiCompatibleProvider(AiProviderKind.DEEPSEEK),
    private val openRouterProvider: OpenAiCompatibleProvider = OpenAiCompatibleProvider(AiProviderKind.OPENROUTER),
    private val groqProvider: OpenAiCompatibleProvider = OpenAiCompatibleProvider(AiProviderKind.GROQ),
    private val openAiProvider: OpenAiCompatibleProvider = OpenAiCompatibleProvider(AiProviderKind.OPENAI),
    private val xaiProvider: OpenAiCompatibleProvider = OpenAiCompatibleProvider(AiProviderKind.XAI),
    private val customProvider: OpenAiCompatibleProvider = OpenAiCompatibleProvider(AiProviderKind.CUSTOM),
    private val localProvider: LocalCognitiveProvider = LocalCognitiveProvider()
) {

    /** Which provider is *selected* (not necessarily reachable). */
    fun selectedProvider(settings: AiSettings): ProviderType = ProviderType.from(settings.provider)

    /** True when a network provider is configured; reachability requires a probe. */
    fun isCloudReady(settings: AiSettings): Boolean =
        settings.provider != AiProviderKind.LOCAL && settings.isProviderConfigured()

    private fun networkProviderFor(kind: AiProviderKind): AIProvider? = when (kind) {
        AiProviderKind.DEEPSEEK -> deepSeekProvider
        AiProviderKind.GEMINI -> geminiProvider
        AiProviderKind.OPENROUTER -> openRouterProvider
        AiProviderKind.GROQ -> groqProvider
        AiProviderKind.OPENAI -> openAiProvider
        AiProviderKind.XAI -> xaiProvider
        AiProviderKind.CUSTOM -> customProvider
        AiProviderKind.LOCAL -> null
    }

    /** Main entry point, with an explicitly labelled local template fallback. */
    suspend fun querySAYVIS(
        prompt: String,
        uicContext: String,
        systemContext: String,
        languageFa: Boolean,
        emergencyLockActive: Boolean,
        settings: AiSettings = AiSettings(),
        history: List<ChatTurn> = emptyList(),
        taskInstruction: String? = null
    ): AIResponse {
        val context = AiRequestContext(
            prompt = prompt,
            uicContext = uicContext,
            systemContext = systemContext,
            languageFa = languageFa,
            persona = settings.systemPersona,
            temperature = settings.temperature,
            maxOutputTokens = settings.maxOutputTokens,
            taskInstruction = taskInstruction,
            history = history
        )

        if (emergencyLockActive) {
            val notice = if (languageFa) {
                "⚠️ قفل اضطراری برای این درخواست فعال است؛ این پاسخ فقط راهنمایی متنی است. وضعیت سایر مسیرهای اجرایی را جداگانه بررسی کنید."
            } else {
                "⚠️ Emergency lock is active for this request; this response is text guidance only. Verify other execution paths separately."
            }
            val base = localProvider.generateResponse(context, settings)
            return base.copy(text = "$notice\n\n${base.text}")
        }

        val isSovereignCore = settings.provider == AiProviderKind.LOCAL
        if (!isSovereignCore) {
            val provider = networkProviderFor(settings.provider)
            if (provider != null && provider.isConfigured(settings)) {
                val response = runCatching { provider.generateResponse(context, settings) }
                    .getOrElse { e ->
                        Log.w(TAG, "Network provider failed: ${e.message}")
                        null
                    }
                if (response != null && response.isSuccess) return response

                val reason = response?.errorMessage ?: "provider exception"
                Log.w(TAG, "Primary provider failed; trying automatic failover. Reason: $reason")

                // AUTOMATIC FAILOVER: try every OTHER configured cloud brain
                // before degrading to the local core — the owner asked for a
                // fully automatic pipeline, not silence.
                val tried = mutableListOf("${settings.provider.labelFa} ($reason)")
                for (candidate in failoverChain(settings.provider)) {
                    val provider = networkProviderFor(candidate) ?: continue
                    if (!provider.isConfigured(settings)) continue
                    val failoverResponse = runCatching { provider.generateResponse(context, settings) }
                        .getOrElse { null }
                    if (failoverResponse != null && failoverResponse.isSuccess) {
                        val note = if (languageFa) {
                            "🔁 سرویس اصلی («${settings.provider.labelFa}») پاسخ نداد؛ پاسخ از «${candidate.labelFa}» گرفته شد.\n"
                        } else {
                            "🔁 The primary service (\"${settings.provider.labelEn}\") was unreachable; answered via \"${candidate.labelEn}\".\n"
                        }
                        return failoverResponse.copy(text = note + "\n" + failoverResponse.text)
                    }
                    tried += "${candidate.labelFa} (${failoverResponse?.errorMessage ?: "provider exception"})"
                }

                val fallback = localProvider.generateResponse(context, settings)
                val warn = if (languageFa) {
                    "⚠ سرویس‌های هوشِ تنظیم‌شده پاسخ ندادند؛ پاسخ بعدی محلی و مبتنی بر الگو است، نه مدل زبانی.\n" +
                        tried.joinToString("\n") { "• $it" }
                } else {
                    "⚠ Configured AI services did not respond; the following response is a local template, not a language model.\n" +
                        tried.joinToString("\n") { "• $it" }
                }
                return fallback.copy(text = warn + "\n" + fallback.text, errorMessage = tried.firstOrNull() ?: reason)
            }
        }

        return localProvider.generateResponse(context, settings)
    }

    /**
     * Automatic failover order: every cloud provider except the selected one,
     * in a stable preference order (unit-tested).
     */
    fun failoverChain(selected: AiProviderKind): List<AiProviderKind> =
        listOf(
            AiProviderKind.DEEPSEEK,
            AiProviderKind.GROQ,
            AiProviderKind.OPENROUTER,
            AiProviderKind.CUSTOM,
            AiProviderKind.OPENAI,
            AiProviderKind.XAI,
            AiProviderKind.GEMINI
        ).filter { it != selected && it != AiProviderKind.LOCAL }

    /** Runs a live credential/reachability check for the Settings screen. */
    open suspend fun probe(settings: AiSettings): ProbeOutcome = when (settings.provider) {
        AiProviderKind.DEEPSEEK -> deepSeekProvider.probe(settings)
        AiProviderKind.GEMINI -> geminiProvider.probe(settings)
        AiProviderKind.OPENROUTER -> openRouterProvider.probe(settings)
        AiProviderKind.GROQ -> groqProvider.probe(settings)
        AiProviderKind.OPENAI -> openAiProvider.probe(settings)
        AiProviderKind.XAI -> xaiProvider.probe(settings)
        AiProviderKind.CUSTOM -> customProvider.probe(settings)
        AiProviderKind.LOCAL -> ProbeOutcome(
            success = true,
            latencyMs = 0,
            model = "sayvis-local-core",
            messageFa = "پاسخ‌گوی محلی محدود فعال است؛ اتصال به مدل زبانی تأیید نشده است.",
            messageEn = "Limited local template responder is available; a language-model connection has not been verified."
        )
    }

    /** Exposes the raw providers for specialised jobs such as translation. */
    fun providerFor(kind: AiProviderKind): AIProvider? = networkProviderFor(kind)

    companion object {
        private const val TAG = "AIOrchestrator"
    }
}
