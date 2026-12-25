package com.example.sayvis.ai

import com.example.sayvis.settings.AiProviderKind
import com.example.sayvis.settings.AiSettings
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

/**
 * Selects among configured providers by probing them in parallel and ranking
 * successful responses by latency. Provider availability and regional access
 * can vary. If none responds, LOCAL selects the limited template responder,
 * not a language model or a guarantee of a verified answer.
 */
object SovereignEngine {

    data class ProbeCandidate(
        val kind: AiProviderKind,
        val success: Boolean,
        val latencyMs: Long,
        val model: String
    )

    /**
     * Returns the best [AiProviderKind] for [settings] right now.
     * Never throws; always returns a valid kind (LOCAL as ultimate fallback).
     *
     * @param orchestrator used to probe each provider; timeouts are handled by providers.
     */
    suspend fun bestKind(
        settings: AiSettings,
        orchestrator: AIOrchestrator = AIOrchestrator()
    ): AiProviderKind {
        val configured = AiProviderKind.entries.filter { it != AiProviderKind.LOCAL && isConfigured(it, settings) }
        if (configured.isEmpty()) return AiProviderKind.LOCAL

        // Probe in parallel, keep LOCAL as implicit fallback
        val results = coroutineScope {
            configured.map { kind ->
                async {
                    val start = System.currentTimeMillis()
                    val outcome = runCatching { orchestrator.probe(settings.copy(provider = kind)) }.getOrNull()
                    val success = outcome?.success == true
                    val latency = outcome?.latencyMs?.takeIf { it > 0 } ?: (System.currentTimeMillis() - start)
                    ProbeCandidate(kind, success, latency, outcome?.model ?: "")
                }
            }.map { it.await() }
        }

        // Prefer successful probes, then lowest latency, then stable preference order
        val preferenceOrder = listOf(
            AiProviderKind.DEEPSEEK,
            AiProviderKind.GROQ,
            AiProviderKind.OPENROUTER,
            AiProviderKind.CUSTOM,
            AiProviderKind.OPENAI,
            AiProviderKind.XAI,
            AiProviderKind.GEMINI
        )
        val successful = results.filter { it.success }
        if (successful.isNotEmpty()) {
            return successful.minWithOrNull(
                compareBy<ProbeCandidate> { it.latencyMs }.thenBy { preferenceOrder.indexOf(it.kind) }
            )!!.kind
        }
        // All probes failed → limited local fallback
        return AiProviderKind.LOCAL
    }

    /** True when [kind] has a non-blank key / config in [settings]. */
    fun isConfigured(kind: AiProviderKind, settings: AiSettings): Boolean = when (kind) {
        AiProviderKind.LOCAL -> true
        AiProviderKind.DEEPSEEK -> settings.deepSeekApiKey.isNotBlank()
        AiProviderKind.GEMINI -> settings.geminiApiKey.isNotBlank()
        AiProviderKind.GROQ -> settings.groqApiKey.isNotBlank()
        AiProviderKind.OPENAI -> settings.openAiApiKey.isNotBlank()
        AiProviderKind.XAI -> settings.xaiApiKey.isNotBlank()
        AiProviderKind.OPENROUTER -> settings.openRouterApiKey.isNotBlank()
        AiProviderKind.CUSTOM -> settings.customBaseUrl.isNotBlank() && settings.customModel.isNotBlank()
    }

    /** Stable preference order for tie-breaking (Iran-friendly: DeepSeek first). */
    fun preferenceOrder(): List<AiProviderKind> = listOf(
        AiProviderKind.DEEPSEEK,
        AiProviderKind.GROQ,
        AiProviderKind.OPENROUTER,
        AiProviderKind.CUSTOM,
        AiProviderKind.OPENAI,
        AiProviderKind.XAI,
        AiProviderKind.GEMINI
    )

    /** Human-readable label for the engine that will actually answer. */
    fun label(kind: AiProviderKind, fa: Boolean): String = when (kind) {
        AiProviderKind.LOCAL -> if (fa) "هستهٔ حاکم محلی (پاسخ محدود)" else "SAYVIS Sovereign Core (limited local templates)"
        else -> if (fa) kind.labelFa else kind.labelEn
    }
}
