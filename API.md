# SAYVIS — AI Orchestration, Scripting & Deployment Guide

> This describes the Android source, not the independent `sayvis-core` web foundation. Android and desktop builds and Google sign-in need verification in a complete build environment.

## 1. AI Orchestrator
- Routes between the owner-selected cloud provider and the deterministic local fallback
  (`LocalCognitiveProvider`).
- **Providers are configured at runtime**, not only at build time. The owner enters the
  key in *Settings → Artificial Intelligence & API*; the compile-time `GEMINI_API_KEY`
  secret is still honoured as a fallback for packaged builds.

| Provider | Settings fields used | Endpoint |
|---|---|---|
| `LOCAL` | — | on-device, always available |
| `GEMINI` | `geminiApiKey`, `geminiModel` | `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` |
| `OPENROUTER` | `openRouterApiKey`, `openRouterModel` | `POST https://openrouter.ai/api/v1/chat/completions` |
| `GROQ` | `groqApiKey`, `groqModel` | `POST https://api.groq.com/openai/v1/chat/completions` |
| `CUSTOM` | `customBaseUrl`, `customModel`, `customApiKey` | `POST {baseUrl}/v1/chat/completions` (OpenAI-compatible) |

- Any provider failure degrades to the local core and **reports the reason to the owner**
  in the chat instead of failing silently.
- `Settings → Test connection` runs a live probe and reports latency plus the real error.

### Secret storage
`settings/SecureVault.kt` attempts AES-GCM using Android Keystore. If that fails,
the fallback is reversible obfuscation, **not encryption**, and legacy clear values are
accepted on read. The `isHardwareBacked` flag does not independently verify hardware
backing. Device-level verification and a complete secrets-storage audit remain necessary.

## 2. Separated trading project

Built-in trading, market polling, broker connections and order execution are no longer
part of the active Android or desktop SAYVIS source. A legacy source snapshot is retained in
[`separated-trading/legacy-snapshot/`](separated-trading/legacy-snapshot/); it is not a
standalone application. Existing device settings, vault slots and historical content
are not removed. Read [the separation notes](separated-trading/README.md) before
restoring anything. Source changes do not close existing broker orders, disable old
installed versions or revoke external credentials.

## 3. Scripting & Automation
`scripts/ScriptEngine.kt` implements a small line-based rule language. It performs **no
I/O**: it returns `ScriptEffect` values for the ViewModel to handle. Effects are applied
only after a successful run; webhooks additionally require automation enabled and the
emergency lock disengaged. This is not an independent per-send consent mechanism.

```
SET $threshold = 20
WHEN battery < $threshold THEN notify "Battery is at {battery}%"
ON SCHEDULE THEN log "Scheduled review"
WHEN network.online == false THEN webhook "https://example.com/hook" "{\"state\":\"offline\"}"
```

- Variables: `battery`, `battery.charging`, `network.online`, `lock.active`,
  `focus.active`, `load`, `mission.active`, `mission.blocked`, `time.hour`, `time.minute`.
- Operators: `< > <= >= == !=` and `+ - * /` with parentheses; unary minus is only unary
  in operand position, so `0 - $cap` is subtraction.
- Unknown variables resolve to `Nothing` and comparisons **fail closed** (the rule does not
  fire) rather than throwing.
- Actions: `notify`, `log`, `propose`, `block`, `webhook`, `set`.
- Old `MARKET` triggers, `set_mode` actions and account/quote context references are
  rejected before any effects. Stored script text is retained; review before editing.
- Webhooks require automation enabled **and** the emergency lock disengaged, and are
  audited without a separate confirmation for each send. They can target arbitrary URLs;
  an old script with only a hard-coded external endpoint is not necessarily detected as
  trading-related. Review scripts and destinations before running them.
- Scripts persist as JSON in `ScriptStore` (deliberately outside Room so the language can
  evolve without a migration).

## 4. Localisation
Two layers, because a single approach cannot cover both cases:

1. **Built-in dictionary** (`i18n/SayvisStrings.kt`) — every piece of interface chrome in
   Persian and English, resolved offline. `i18n/ContextLocalization.kt` renders the
   language-neutral `ContextSnapshot`, and `i18n/PersianFormat.kt` handles Persian digits,
   currency word order (`۱٬۲۵۰ دلار`) and Jalali dates.
2. **Hybrid free-text translation** (`ai/TranslationService.kt`) — for text that cannot be
   enumerated (AI answers, personal notes, owner-entered titles):
   - exact dictionary match (covers seed data and every string the AWARE engine emits),
   - numeric / quoted templates, so `"Battery level at 17%"` resolves offline and nested
     fragments such as an embedded task title are translated recursively,
   - a persisted cache,
   - online AI translation as the last tier, disabled entirely in offline mode.

Machine identifiers, tickers and fingerprints are detected and left untouched rather than
being sent to a model. `SayvisText` is the drop-in `Text` replacement that runs this
pipeline and can mark machine-translated output.

## 5. Memory, Missions, Devices & Audit
- **Memory**: Working / Episodic / Semantic / Preference / Long-Term layers in
  `memory_items` with provenance and priority.
- **Missions**: `Goal → Mission → Objectives → Tasks` with completion percentages and
  `PLANNED / ACTIVE / AT_RISK / BLOCKED / COMPLETED / CANCELLED`.
- **Devices**: public-key authenticated pairing with suspend, verify and revoke.
- **Audit**: SHA-256 chained events covering settings resets, blocks and script runs.
  Historical entries from older versions remain readable.

## 6. Testing & Verification
- JVM unit tests for zero-trust gates, SHA-256 chaining, UIC transitions and AWARE rules.
- Roborazzi visual regression.
- The scripting grammar and the translation dictionary are additionally verified against
  the real strings the app emits, so coverage regressions are caught.

## 7. Deployment & Privacy
- Offline-first standalone APK; zero telemetry.
- Personal and credential data handling depends on the selected provider and device
  configuration; legacy vault slots remain on the original device and are not a backup.
