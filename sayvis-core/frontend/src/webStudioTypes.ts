export type WebFile = 'html' | 'css' | 'javascript'
export interface WebSuggestion { suggestion: string; raw_suggestion: string; fence_removed: boolean; model_id: string; model_label: string; warning: string }
export interface WebProjectSummary {
  id: string; title: string; revision: number; created_at: string; updated_at: string
}
export interface WebProject extends WebProjectSummary { html: string; css: string; javascript: string }
export type WebProjectDraft = Pick<WebProject, 'title' | 'html' | 'css' | 'javascript'>
