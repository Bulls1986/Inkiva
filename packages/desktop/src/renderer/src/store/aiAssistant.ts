import { defineStore } from 'pinia'
import bus from '@/bus'
import {
  DEFAULT_AI_TIMEOUT_MS,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  buildAiDiffRows,
  toPlainAiConfigInput,
  toPlainAiRunRequest,
  toPlainAiTestRequest,
  type AiDiffRow
} from '@shared/ai/aiAssistantEngine'
import type {
  AiActionType,
  AiAssistantConfigInput,
  AiAssistantSanitizedConfig,
  AiRunActionResult,
  AiTestConnectionRequest,
  AiTestConnectionResult
} from '@shared/types/aiAssistant'
import { usePreferencesStore } from './preferences'

export interface AiPreviewSession {
  visible: boolean
  requestId: string
  action: AiActionType
  documentId: string
  pathname: string | null
  beforeMarkdown: string
  originalText: string
  suggestedText: string
  diffRows: AiDiffRow[]
  model: string
  durationMs: number
  replaceStart: number
  replaceEnd: number
}

export interface AiSelectionRunInput {
  action: AiActionType
  selectedText: string
  documentId: string
  pathname: string | null
  beforeMarkdown: string
  targetLanguage?: string
  customInstruction?: string
  replaceStart?: number
  replaceEnd?: number
}

const createEmptyConfig = (): AiAssistantSanitizedConfig => ({
  enabled: false,
  provider: 'ollama',
  baseUrl: DEFAULT_OLLAMA_BASE_URL,
  model: DEFAULT_OLLAMA_MODEL,
  timeoutMs: DEFAULT_AI_TIMEOUT_MS,
  linkAuthorship: true,
  hasApiKey: false,
  maskedApiKey: '',
  encryptionMode: 'none'
})

const createEmptyPreview = (): AiPreviewSession => ({
  visible: false,
  requestId: '',
  action: 'polish',
  documentId: '',
  pathname: null,
  beforeMarkdown: '',
  originalText: '',
  suggestedText: '',
  diffRows: [],
  model: '',
  durationMs: 0,
  replaceStart: 0,
  replaceEnd: 0
})

let requestCounter = 0

export const useAiAssistantStore = defineStore('aiAssistant', {
  state: () => ({
    config: createEmptyConfig(),
    hydrated: false,
    isRunning: false,
    activeRequestId: '',
    activeAction: 'polish' as AiActionType,
    lastError: '',
    lastErrorCode: '',
    preview: createEmptyPreview(),
    lastTestResult: null as AiTestConnectionResult | null
  }),

  actions: {
    async hydrateConfig(): Promise<AiAssistantSanitizedConfig> {
      const api = window.aiAssistant
      if (!api?.getConfig) return this.config
      const loaded = await api.getConfig()
      this.config = { ...loaded }
      this.hydrated = true
      return this.config
    },

    async saveConfig(input: AiAssistantConfigInput): Promise<AiAssistantSanitizedConfig> {
      const api = window.aiAssistant
      const payload = toPlainAiConfigInput(input)
      if (!api?.saveConfig) return this.config
      const saved = await api.saveConfig(payload)
      this.config = { ...saved }
      this.hydrated = true
      return this.config
    },

    async testConnection(request: AiTestConnectionRequest): Promise<AiTestConnectionResult> {
      const api = window.aiAssistant
      if (!api?.testConnection) {
        const fallback: AiTestConnectionResult = {
          ok: false,
          latencyMs: 0,
          errorCode: 'NETWORK',
          message: 'AI Assistant bridge is unavailable.'
        }
        this.lastTestResult = fallback
        return fallback
      }
      const res = await api.testConnection(toPlainAiTestRequest(request))
      this.lastTestResult = { ...res }
      return res
    },

    async runSelectionAction(input: AiSelectionRunInput): Promise<AiRunActionResult> {
      const preferences = usePreferencesStore()
      if (!preferences.aiAssistantEnabled) {
        return {
          ok: false,
          requestId: '',
          action: input.action,
          durationMs: 0,
          errorCode: 'DISABLED',
          message: 'AI Assistant is disabled.'
        }
      }

      const api = window.aiAssistant
      if (!api?.runAction) {
        return {
          ok: false,
          requestId: '',
          action: input.action,
          durationMs: 0,
          errorCode: 'NETWORK',
          message: 'AI Assistant bridge is unavailable.'
        }
      }

      const requestId = `ai-req-${Date.now()}-${++requestCounter}`
      this.isRunning = true
      this.activeRequestId = requestId
      this.activeAction = input.action
      this.lastError = ''
      this.lastErrorCode = ''

      try {
        const payload = toPlainAiRunRequest({
          requestId,
          action: input.action,
          selectedText: input.selectedText,
          targetLanguage: input.targetLanguage,
          customInstruction: input.customInstruction
        })
        const result = await api.runAction(payload)
        if (!result.ok || !result.resultText) {
          this.lastError = result.message ?? ''
          this.lastErrorCode = result.errorCode ?? ''
          return result
        }

        const originalText = input.selectedText
        const suggestedText = result.resultText
        this.preview = {
          visible: true,
          requestId,
          action: input.action,
          documentId: input.documentId,
          pathname: input.pathname,
          beforeMarkdown: input.beforeMarkdown,
          originalText,
          suggestedText,
          diffRows: buildAiDiffRows(originalText, suggestedText),
          model: result.model ?? this.config.model,
          durationMs: result.durationMs,
          replaceStart: input.replaceStart ?? 0,
          replaceEnd: input.replaceEnd ?? originalText.length
        }
        return result
      } finally {
        if (this.activeRequestId === requestId) {
          this.isRunning = false
          this.activeRequestId = ''
        }
      }
    },

    async cancelActiveRun(): Promise<boolean> {
      const id = this.activeRequestId
      this.isRunning = false
      this.activeRequestId = ''
      if (!id || !window.aiAssistant?.cancelRun) return false
      return window.aiAssistant.cancelRun(id)
    },

    discardPreview(): void {
      this.preview = createEmptyPreview()
      this.lastError = ''
      this.lastErrorCode = ''
    },

    applyPreview(
      mode: 'replace' | 'insert-below',
      commitToEditor: (mode: 'replace' | 'insert-below', suggestedText: string, originalText: string) => string | null
    ): boolean {
      if (!this.preview.visible || !this.preview.suggestedText) return false
      const snapshot = { ...this.preview }
      const afterMarkdown = commitToEditor(mode, snapshot.suggestedText, snapshot.originalText)
      if (afterMarkdown === null) return false

      this.preview = createEmptyPreview()

      if (this.config.linkAuthorship && snapshot.documentId) {
        bus.emit('mt::authorship-mark-range', {
          documentId: snapshot.documentId,
          pathname: snapshot.pathname,
          beforeMarkdown: snapshot.beforeMarkdown,
          afterMarkdown,
          source: 'ai',
          note: `AI: ${snapshot.action}`
        })
      }
      return true
    }
  }
})
