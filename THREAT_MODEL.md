# SAYVIS Threat Model

| Threat ID | Threat Vector | Impact | Likelihood | Mitigation Strategy | Detection & Recovery |
|-----------|---------------|--------|------------|---------------------|----------------------|
| TM-01 | Prompt Injection via External Document/Chat | Critical | Medium | Strict decoupling of instructions from data. LLM output treated strictly as untrusted proposed action. | AI cannot execute commands directly; must pass schema validator and Zero-Trust gate. |
| TM-02 | Compromised Device Node | High | Low | Ephemeral cryptographic device pairing. Immediate capability to `REVOKE` or `SUSPEND` device trust. | Audit log hash deviation alerts user; remote pairing keys invalidated. |
| TM-03 | Replay & Tampering of Audit Logs | High | Low | SHA-256 linear hash chaining ($H_n = \text{Hash}(Data_n + H_{n-1})$). | Broken hash chain indicates immediate tampering; emergency lock auto-engages. |
| TM-04 | Legacy trading installation, stored credentials or outstanding external order | Critical | Depends on deployment | The active Android/desktop source no longer contains a dedicated broker or order path; generic webhooks still reach arbitrary URLs. This does not disable old installations or revoke credentials. The legacy archive is not a production-ready app. | Review installed versions, scripts, broker permissions and any open orders separately. Rebuild and test before deployment. |
| TM-05 | Inferred Attribute Hallucination in UIC | Medium | High | Epistemic states ensure inferences start as `INFERRED` with low confidence until confirmed by owner. | Owner can inspect, override, or revoke any cognitive attribute at any time. |
