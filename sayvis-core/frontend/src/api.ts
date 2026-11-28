import type { AuditEvent, AuthResult, AuthStatus, Memory, Mission, MemoryKind, MissionStatus, Priority } from './types'

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message) }
}
let csrf: string | null = null
export const setCsrf = (token: string | null) => { csrf = token }

async function request<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const write = method !== 'GET'
  const headers: Record<string, string> = {}
  if (write) {
    headers['Content-Type'] = 'application/json'
    if (csrf) headers['X-CSRF-Token'] = csrf
  }
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method, headers, credentials: 'same-origin', body: write ? JSON.stringify(data ?? {}) : undefined,
    })
  } catch {
    throw new ApiError('ارتباط با هسته برقرار نشد. اتصال یا سرور را بررسی کنید.', 0)
  }
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    // A protected request can fail after the session expires or is revoked.
    // Login's own 401 is instead displayed inline as a credential error.
    if (response.status === 401 && path !== '/auth/login' && path !== '/auth/setup') {
      window.dispatchEvent(new Event('sayvis:session-expired'))
    }
    throw new ApiError(typeof body.detail === 'string' ? body.detail : 'درخواست انجام نشد.', response.status)
  }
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
}

export type { MissionStatus }
