export type ConferenceProviderId = 'local' | 'arena' | 'openai' | 'claude' | 'grok' | 'gemini' | 'openmaus'
export type ConferenceCategory = 'persian' | 'code' | 'decision'
export type ConferenceStatus = 'queued' | 'running' | 'summarizing' | 'completed' | 'partial' | 'failed' | 'cancelled' | 'interrupted'
export interface ConferenceProvider {
  id: ConferenceProviderId; label: string; kind: 'local' | 'cloud' | 'agent'; configured: boolean
  model: string; reason: string; input_bytes: number; assignments: Record<ConferenceCategory, string>
}
export interface ConferenceProject { id: string; name: string; license: string; url: string; revision: string; description: string; integration: string }
export interface ConferenceAnswer {
  id: string; session_id: string; source_id: string; source_label: string; source_kind: 'local' | 'cloud' | 'agent' | 'manual'
  model_label: string; status: 'pending' | 'running' | 'success' | 'error' | 'cancelled'; content: string; error: string
  usage: { input_tokens?: number; output_tokens?: number; total_tokens?: number }; created_at: string; updated_at: string
}
export interface ConferenceMemorySnapshot { id: string; title: string; content: string; kind: string; source: string }
export interface ConferenceSession {
  id: string; question: string; category: ConferenceCategory; selected_memories: ConferenceMemorySnapshot[]
  status: ConferenceStatus; cancel_requested: boolean; summary: string; summary_model: string; summary_sources: string[]
  summary_provider: 'local' | 'arena'; pending_summary_provider: '' | 'local' | 'arena'
  summary_warning: string; summary_usage: { input_tokens?: number; output_tokens?: number; total_tokens?: number }
  pending_summary_sources: string[]; summary_status: 'none' | 'current' | 'stale' | 'failed'; summary_clipped: boolean
  error: string; created_at: string; updated_at: string; answer_count?: number; answers?: ConferenceAnswer[]
}
export interface ConferenceCreate {
  question: string; category: ConferenceCategory; providers: ConferenceProviderId[]; memory_ids: string[]; memory_revisions: Record<string, string>
  external_consent: boolean; agent_consent: boolean
}
export type ArenaAnswerSnapshot = Pick<ConferenceAnswer, 'id' | 'source_label' | 'source_kind' | 'model_label' | 'content'>
export interface ArenaSummaryRequest { question: string; model: string; answers: ArenaAnswerSnapshot[]; external_consent: boolean }
