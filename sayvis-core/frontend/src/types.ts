export type MissionStatus = 'planned' | 'in_progress' | 'blocked' | 'done'
export type Priority = 'low' | 'normal' | 'high'
export type MemoryKind = 'note' | 'preference' | 'fact' | 'idea'
export type View = 'overview' | 'voice' | 'team' | 'conference' | 'missions' | 'studio' | 'memories' | 'activity' | 'security' | 'roadmap'

export interface VoiceHistoryItem { role: 'user' | 'assistant'; text: string }
export type NeuralVoice = 'parisa' | 'mana'
export type AsrEngine = 'whisper' | 'vosk'
export interface AsrStatus { available: boolean; loaded: boolean; model_label: string; reason: string }
export interface VoiceStatus {
  asr: AsrStatus & { engine?: AsrEngine; engines?: Partial<Record<AsrEngine, AsrStatus>> }
  tts: { available: boolean; voice: string; engine?: 'espeak' | 'piper' | 'tinyava'; preferred_engine?: 'espeak' | 'piper' | 'tinyava'; fallback?: boolean; loaded?: boolean; reason?: string; voices?: NeuralVoice[]; default_voice?: NeuralVoice }
  llm: LocalModelStatus
  offline: boolean
}

export interface User { username: string; display_name: string }
export interface AuthStatus { needs_setup: boolean; setup_enabled: boolean; user: User | null; csrf: string | null; demo_mode?: boolean }
export interface AuthResult { user: User; csrf: string; demo_mode?: boolean; preview_session?: string }
export interface Mission {
  id: string; title: string; description: string; status: MissionStatus; priority: Priority
  created_at: string; updated_at: string
}
export interface Memory {
  id: string; title: string; content: string; kind: MemoryKind; source: string; revision: string
  created_at: string; updated_at: string
}
export interface AuditEvent { id: number; action: string; subject: string; subject_id: string; created_at: string }

export const statusLabels: Record<MissionStatus, string> = {
  planned: 'برنامه‌ریزی‌شده', in_progress: 'در حال انجام', blocked: 'متوقف‌شده', done: 'تکمیل‌شده',
}
export const priorityLabels: Record<Priority, string> = { low: 'معمولی', normal: 'متوسط', high: 'بالا' }
export const memoryLabels: Record<MemoryKind, string> = { note: 'یادداشت', preference: 'ترجیح', fact: 'واقعیت', idea: 'ایده' }

export interface TeamAgent {
  id: string; name: string; specialty: string; learning_mission: string; continuous_learning: boolean
  knowledge_count: number; created_at: string; updated_at: string
}
export interface AgentKnowledge { id: string; agent_id: string; content: string; created_at: string }
export interface LocalModelOption { id: string; label: string; description: string; available: boolean; loaded: boolean; selected: boolean; reason: string }
export interface LocalModelStatus {
  available: boolean; loaded: boolean; model_label: string; offline: boolean; reason: string
  selected_model_id?: string | null; busy?: boolean; models?: LocalModelOption[]
}
export interface TeamMessage {
  id: string; room_id: string; author_type: 'owner' | 'agent'; agent_id: string | null
  author_name: string; content: string; created_at: string
}
export type TeamRunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
export interface TeamRun {
  id: string; room_id: string; mode: 'discussion' | 'summary'; status: TeamRunStatus; agent_ids: string[]
  total: number; completed: number; cancel_requested: boolean; error: string; created_at: string; updated_at: string
}
export interface TeamRoomSummary {
  id: string; title: string; brief: string; status: 'discussion' | 'queued'; proposed_decision: string
  approved_decision: string; mission_id: string | null; created_at: string; updated_at: string
  agent_count: number; message_count: number
}
export interface TeamRoom extends Omit<TeamRoomSummary, 'agent_count' | 'message_count'> {
  agents: TeamAgent[]; messages: TeamMessage[]; run: TeamRun | null
}
export type AgentValues = Pick<TeamAgent, 'name' | 'specialty' | 'learning_mission' | 'continuous_learning'>
