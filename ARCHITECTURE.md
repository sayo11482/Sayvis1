# SAYVIS System Architecture

```text
                    ┌────────────────────────┐
                    │       SAYVIS UI        │
                    │   (Jetpack Compose)    │
                    │  4 tabs: Home /        │
                    │  Assistant / Tools /   │
                    │        Settings        │
                    └───────────┬────────────┘
                                │  SayvisText → TranslationBridge
                                ▼
                    ┌────────────────────────┐
                    │   Localisation Layer   │
                    │ SayvisStrings (offline │
                    │ dictionary) + AI tier  │
                    └───────────┬────────────┘
                                ▼
                    ┌────────────────────────┐
                    │     SayvisViewModel    │
                    │   (StateFlow / Flows)  │
                    └───────────┬────────────┘
                                │
        ┌───────────┬───────────┼───────────┬───────────────┐
        ▼           ▼           ▼           ▼               ▼
 ┌────────────┐┌────────────┐┌────────────┐┌──────────────┐┌───────────────┐
 │ UIC Engine ││Aware Engine││Memory System││ Script Engine││Settings Store │
 └─────┬──────┘└─────┬──────┘└─────┬──────┘└──────┬───────┘└──────┬────────┘
       │             │             │              │ effects only  │
       └─────────────┴─────────────┴──────────────┘               ▼
                                │                        ┌───────────────┐
                                ▼                        │  Secure Vault │
                    ┌────────────────────────┐           │(Android       │
                    │    AI Orchestrator     │           │ Keystore AES) │
                    │ Gemini / OpenRouter /  │           └───────────────┘
                    │ Groq / Custom / Local  │
                    └───────────┬────────────┘
                                │ (Proposed Action)
                                ▼
                    ┌────────────────────────┐
                    │ Zero-Trust Permission  │
                    │  (Risk / Kill Switch)  │
                    └───────────┬────────────┘
                                │ (Explicit Consent)
              ┌─────────────────┴─────────────────┐
              ▼                                   ▼
     ┌──────────────┐                    ┌──────────────────┐
     │Repository/DAO│                    │ Automation router│
     │ (Room/Cache) │                    │ (notify/webhook) │
     └──────┬───────┘                    └────────┬─────────┘
            │                                     │
            └──────────────────┬──────────────────┘
                                ▼
                    ┌────────────────────────┐
                    │   Audit Trail (SHA256) │
                    └────────────────────────┘
```

## Data Isolation & Decoupling
AI outputs are strictly proposals (`ProposedAction`) and never possess direct hardware, execution, or persistent write capabilities without moving through the `ZeroTrustPermissionEngine`.

## Trust Boundaries

| Boundary | Rule |
|---|---|
| AI → app | An answer is text. Any action it suggests becomes a `ProposedAction` shown to the owner. |
| Script → app | `ScriptEngine` performs **no I/O** and failed runs emit no effects. The ViewModel handles successful effects; webhook dispatch requires automation enabled and the emergency lock off, but does not provide a separate per-send approval. |
| Separated legacy trading | No dedicated broker gateway, market polling or built-in order routing remains in active Android/desktop source. Generic script webhooks can still contact arbitrary URLs without per-send approval; old scripts must be reviewed. Old installed versions, external accounts and outstanding orders are unaffected by a source change. The archived code is not a runnable independent product. |
| Secrets | `SecureVault` attempts Android Keystore AES-GCM; its fallback is reversible obfuscation, not encryption. The flag does not independently verify hardware backing. Legacy trading vault slots are retained without use. |
| Audit | The app records events such as settings resets, blocks and script runs in a SHA-256 chained log. Historical entries are retained. |

## Presentation Layer
The bottom bar carries four general categories — **Home**, **Assistant**, **Tools**,
**Settings**. Every concrete capability lives inside Tools (grouped as Work & Planning,
Cognition & Context, System & Development) or inside Settings.
`SayvisScreen.primaryTab()` maps every secondary destination back to the tab that owns it,
so the bar stays highlighted and the top bar shows a back affordance.

`SayvisMainApp` provides three CompositionLocals that make localisation automatic:
`LocalLayoutDirection` (RTL for Persian), `LocalStrings` (the offline dictionary) and
`LocalTranslation` (the hybrid bridge). Screens use `SayvisText` instead of `Text` for
anything free-form, so no string can silently fall through to English.

## Degradation Paths
- **No network / offline mode**: the AI orchestrator falls back to `LocalCognitiveProvider`
  and *says so*; translation stops at the offline dictionary and cache.
- **No API key configured**: the app is fully usable; Settings shows what is missing and
  the probe reports the exact reason instead of a generic failure.
- **No usable Keystore**: `SecureVault` falls back to reversible obfuscation and the
  Settings screen can surface the fallback. Its flag does not independently prove hardware backing.
