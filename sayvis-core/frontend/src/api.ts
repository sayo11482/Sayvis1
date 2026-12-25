import type { AgentKnowledge, AgentValues, AsrEngine, AuditEvent, AuthResult, AuthStatus, LocalModelStatus, Memory, Mission, MemoryKind, MissionStatus, NeuralVoice, Priority, TeamAgent, TeamMessage, TeamRoom, TeamRoomSummary, TeamRun, VoiceHistoryItem, VoiceStatus } from './types'
import type { ArenaSummaryRequest, ConferenceCreate, ConferenceProject, ConferenceProvider, ConferenceSession } from './conferenceTypes'
import type { WebFile, WebProject, WebProjectDraft, WebProjectSummary, WebSuggestion } from './webStudioTypes'

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message) }
}
let csrf: string | null = null
export const setCsrf = (token: string | null) => { csrf = token }

// Explicitly opt-in demo mode only: the token is JS-readable and is never a
// substitute for a production HttpOnly cookie. Some embeds block even tab
// storage, in which case the in-memory token works until a reload.
const previewKey = 'sayvis_preview_session'
let previewSession: string | null = null
let demoMode = false
try { previewSession = sessionStorage.getItem(previewKey) } catch { /* storage blocked */ }
function setPreviewSession(value: string | null) {
  previewSession = value
  try {
    if (value) sessionStorage.setItem(previewKey, value)
    else sessionStorage.removeItem(previewKey)
  } catch { /* in-memory fallback */ }
}

async function request<T>(path: string, method = 'GET', data?: unknown, signal?: AbortSignal): Promise<T> {
  const write = method !== 'GET'
  const headers: Record<string, string> = {}
  if (previewSession) headers['X-Sayvis-Preview-Session'] = previewSession
  if (write) {
    headers['Content-Type'] = 'application/json'
    if (csrf) headers['X-CSRF-Token'] = csrf
  }
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method, headers, credentials: demoMode || previewSession ? 'omit' : 'same-origin', body: write ? JSON.stringify(data ?? {}) : undefined, signal,
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiError('ارتباط با هسته برقرار نشد. اتصال یا سرور را بررسی کنید.', 0)
  }
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    // A protected request can fail after the session expires or is revoked.
    // Login's own 401 is instead displayed inline as a credential error.
    if (response.status === 401 && path !== '/auth/login' && path !== '/auth/setup') {
      setPreviewSession(null)
      window.dispatchEvent(new Event('sayvis:session-expired'))
    }
    throw new ApiError(typeof body.detail === 'string' ? body.detail : 'درخواست انجام نشد.', response.status)
  }
  if (path === '/auth/status') {
    demoMode = body.demo_mode === true
    if (!demoMode || !body.user) setPreviewSession(null)
  } else if (path === '/auth/login' || path === '/auth/setup') {
    demoMode = body.demo_mode === true
    if (demoMode && (typeof body.preview_session !== 'string' || !body.preview_session)) {
      throw new ApiError('نسخهٔ قدیمی پیش‌نمایش باز است؛ صفحه را تازه کنید.', 0)
    }
    setPreviewSession(demoMode ? body.preview_session : null)
  } else if (path === '/auth/logout') setPreviewSession(null)
  return body as T
}

export const api = {
  status: () => request<AuthStatus>('/auth/status'),
  setup: (data: { username: string; display_name: string; password: string; setup_token: string }) => request<AuthResult>('/auth/setup', 'POST', data),
  login: (data: { username: string; password: string }) => request<AuthResult>('/auth/login', 'POST', data),
  logout: () => request<{ ok: boolean }>('/auth/logout', 'POST'),
  missions: () => request<Mission[]>('/missions'),
  createMission: (data: { title: string; description: string; priority: Priority }) => request<Mission>('/missions', 'POST', data),
  updateMission: (id: string, data: Partial<Pick<Mission, 'title' | 'description' | 'priority' | 'status'>>) => request<Mission>(`/missions/${encodeURIComponent(id)}`, 'PATCH', data),
  deleteMission: (id: string) => request<{ ok: boolean }>(`/missions/${encodeURIComponent(id)}`, 'DELETE'),
  memories: () => request<Memory[]>('/memories'),
  createMemory: (data: { title: string; content: string; kind: MemoryKind }) => request<Memory>('/memories', 'POST', data),
  updateMemory: (id: string, data: Partial<Pick<Memory, 'title' | 'content' | 'kind'>>) => request<Memory>(`/memories/${encodeURIComponent(id)}`, 'PATCH', data),
  deleteMemory: (id: string) => request<{ ok: boolean }>(`/memories/${encodeURIComponent(id)}`, 'DELETE'),
  activity: () => request<AuditEvent[]>('/activity'),
  voiceStatus: () => request<VoiceStatus>('/voice/status'),
  transcribeVoice: (audioBase64: string, signal?: AbortSignal, engine?: AsrEngine) => request<{ text: string }>('/voice/transcribe', 'POST', engine ? { audio_base64: audioBase64, engine } : { audio_base64: audioBase64 }, signal),
  voiceReply: (text: string, history: VoiceHistoryItem[], signal?: AbortSignal) => request<{ text: string; model_id?: string; model_label?: string }>('/voice/respond', 'POST', { text, history }, signal),
  synthesizeVoice: (text: string, signal?: AbortSignal, voice?: NeuralVoice) => request<{ audio_base64: string; format: 'wav'; engine?: 'piper' | 'espeak' | 'tinyava'; voice?: NeuralVoice; fallback?: boolean; reason?: string }>('/voice/synthesize', 'POST', voice ? { text, voice } : { text }, signal),
  teamStatus: () => request<LocalModelStatus>('/team/status'),
  localModels: () => request<LocalModelStatus>('/models'),
  selectLocalModel: (modelId: string) => request<LocalModelStatus>('/models/selected', 'PUT', { model_id: modelId }),
  agents: () => request<TeamAgent[]>('/team/agents'),
  createAgent: (data: AgentValues) => request<TeamAgent>('/team/agents', 'POST', data),
  updateAgent: (id: string, data: Partial<AgentValues>) => request<TeamAgent>(`/team/agents/${encodeURIComponent(id)}`, 'PATCH', data),
  deleteAgent: (id: string) => request<{ ok: boolean }>(`/team/agents/${encodeURIComponent(id)}`, 'DELETE'),
  agentKnowledge: (id: string) => request<AgentKnowledge[]>(`/team/agents/${encodeURIComponent(id)}/knowledge`),
  addAgentKnowledge: (id: string, content: string) => request<AgentKnowledge>(`/team/agents/${encodeURIComponent(id)}/knowledge`, 'POST', { content }),
  deleteAgentKnowledge: (id: string, itemId: string) => request<{ ok: boolean }>(`/team/agents/${encodeURIComponent(id)}/knowledge/${encodeURIComponent(itemId)}`, 'DELETE'),
  rooms: () => request<TeamRoomSummary[]>('/team/rooms'),
  room: (id: string) => request<TeamRoom>(`/team/rooms/${encodeURIComponent(id)}`),
  createRoom: (data: { title: string; brief: string; agent_ids: string[] }) => request<TeamRoom>('/team/rooms', 'POST', data),
  deleteRoom: (id: string) => request<{ ok: boolean }>(`/team/rooms/${encodeURIComponent(id)}`, 'DELETE'),
  sendRoomMessage: (id: string, content: string) => request<TeamMessage>(`/team/rooms/${encodeURIComponent(id)}/messages`, 'POST', { content }),
  startRoomRun: (id: string, mode: 'discussion' | 'summary', agentIds: string[]) => request<TeamRun>(`/team/rooms/${encodeURIComponent(id)}/runs`, 'POST', { mode, agent_ids: agentIds }),
  cancelRoomRun: (id: string, runId: string) => request<{ ok: boolean }>(`/team/rooms/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}/cancel`, 'POST'),
  approveRoomDecision: (id: string, content: string) => request<Mission>(`/team/rooms/${encodeURIComponent(id)}/decision`, 'POST', { content }),
  webProjects: () => request<WebProjectSummary[]>('/studio/projects'),
  webProject: (id: string) => request<WebProject>(`/studio/projects/${encodeURIComponent(id)}`),
  createWebProject: (title: string) => request<WebProject>('/studio/projects', 'POST', { title }),
  saveWebProject: (id: string, data: WebProjectDraft, expected_revision: number) => request<WebProject>(`/studio/projects/${encodeURIComponent(id)}`, 'PUT', { ...data, expected_revision }),
  deleteWebProject: (id: string, expected_revision: number) => request<{ ok: boolean }>(`/studio/projects/${encodeURIComponent(id)}`, 'DELETE', { expected_revision }),
  suggestWebFile: (data: { file: WebFile; source: string; instruction: string; model_id: string }) => request<WebSuggestion>('/studio/suggest', 'POST', data),
  conferenceProviders: () => request<{ providers: ConferenceProvider[]; projects: ConferenceProject[] }>('/conference/providers'),
  conferenceSessions: () => request<ConferenceSession[]>('/conference/sessions'),
  conferenceSession: (id: string) => request<ConferenceSession>(`/conference/sessions/${encodeURIComponent(id)}`),
  startConference: (data: ConferenceCreate) => request<ConferenceSession>('/conference/sessions', 'POST', data),
  cancelConference: (id: string) => request<{ ok: boolean }>(`/conference/sessions/${encodeURIComponent(id)}/cancel`, 'POST'),
  importConferenceAnswer: (id: string, data: { source_label: string; model_label: string; content: string }) => request<ConferenceSession>(`/conference/sessions/${encodeURIComponent(id)}/imports`, 'POST', data),
  summarizeConference: (id: string, answerIds: string[]) => request<ConferenceSession>(`/conference/sessions/${encodeURIComponent(id)}/summary`, 'POST', { answer_ids: answerIds }),
  summarizeConferenceWithArena: (id: string, data: ArenaSummaryRequest) => request<ConferenceSession>(`/conference/sessions/${encodeURIComponent(id)}/arena-summary`, 'POST', data),
  rememberConference: (id: string, data: { source_id: string; title: string; content: string }) => request<Memory>(`/conference/sessions/${encodeURIComponent(id)}/memories`, 'POST', data),
  deleteConference: (id: string) => request<{ ok: boolean }>(`/conference/sessions/${encodeURIComponent(id)}`, 'DELETE'),
}

export type { MissionStatus }
