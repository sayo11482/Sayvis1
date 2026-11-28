export type MissionStatus = 'planned' | 'in_progress' | 'blocked' | 'done'
export type Priority = 'low' | 'normal' | 'high'
export type MemoryKind = 'note' | 'preference' | 'fact' | 'idea'
export type View = 'overview' | 'missions' | 'memories' | 'activity' | 'security' | 'roadmap'

export interface User { username: string; display_name: string }
export interface AuthStatus { needs_setup: boolean; setup_enabled: boolean; user: User | null; csrf: string | null }
export interface AuthResult { user: User; csrf: string }
export interface Mission {
  id: string; title: string; description: string; status: MissionStatus; priority: Priority
  created_at: string; updated_at: string
}
export interface Memory {
  id: string; title: string; content: string; kind: MemoryKind; source: string
  created_at: string; updated_at: string
}
export interface AuditEvent { id: number; action: string; subject: string; subject_id: string; created_at: string }

export const statusLabels: Record<MissionStatus, string> = {
  planned: 'برنامه‌ریزی‌شده', in_progress: 'در حال انجام', blocked: 'متوقف‌شده', done: 'تکمیل‌شده',
}
export const priorityLabels: Record<Priority, string> = { low: 'معمولی', normal: 'متوسط', high: 'بالا' }
export const memoryLabels: Record<MemoryKind, string> = { note: 'یادداشت', preference: 'ترجیح', fact: 'واقعیت', idea: 'ایده' }
