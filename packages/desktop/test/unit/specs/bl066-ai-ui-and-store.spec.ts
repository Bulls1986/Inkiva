import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  toPlainAiConfigInput,
  toPlainAiRunRequest,
  toPlainAiTestRequest
} from '@shared/ai/aiAssistantEngine'
import { usePreferencesStore } from '@/store/preferences'
import { useAiAssistantStore } from '@/store/aiAssistant'
import bus from '@/bus'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

describe('BL-066 AI Assistant store, IPC clone safety & UI contracts', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('defaults aiAssistantEnabled to false for zero cold-start / zero-overhead', () => {
    const preferences = usePreferencesStore()
    const aiStore = useAiAssistantStore()

    expect(preferences.aiAssistantEnabled).toBe(false)
    expect(aiStore.preview.visible).toBe(false)
    expect(aiStore.isRunning).toBe(false)
  })

  it('produces strictly structuredClone-safe plain IPC payloads from reactive Vue state', async() => {
    const invokeCalls: unknown[] = []
    Object.defineProperty(window, 'aiAssistant', {
      configurable: true,
      value: {
        getConfig: vi.fn(async() => ({
          enabled: true,
          provider: 'ollama',
          baseUrl: 'http://127.0.0.1:11434',
          model: 'llama3.2',
          timeoutMs: 30000,
          linkAuthorship: true,
          hasApiKey: false,
          maskedApiKey: '',
          encryptionMode: 'none'
        })),
        saveConfig: vi.fn(async(payload: unknown) => {
          structuredClone(payload)
          invokeCalls.push(payload)
          return {
            enabled: true,
            provider: 'openai-compatible',
            baseUrl: 'https://api.example.com/v1',
            model: 'gpt-4o-mini',
            timeoutMs: 30000,
            linkAuthorship: true,
            hasApiKey: true,
            maskedApiKey: 'sk-••••abcd',
            encryptionMode: 'safeStorage'
          }
        }),
        testConnection: vi.fn(async(payload: unknown) => {
          structuredClone(payload)
          invokeCalls.push(payload)
          return { ok: true, latencyMs: 12, models: ['gpt-4o-mini'] }
        }),
        runAction: vi.fn(async(payload: unknown) => {
          structuredClone(payload)
          invokeCalls.push(payload)
          return {
            ok: true,
            requestId: (payload as { requestId: string }).requestId,
            action: 'polish',
            resultText: 'Refined paragraph.',
            model: 'gpt-4o-mini',
            durationMs: 42
          }
        }),
        cancelRun: vi.fn(async() => true)
      }
    })

    const preferences = usePreferencesStore()
    preferences.SET_USER_PREFERENCE({ aiAssistantEnabled: true })

    const aiStore = useAiAssistantStore()
    await aiStore.saveConfig({
      enabled: true,
      provider: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test-abcd',
      timeoutMs: 30000,
      linkAuthorship: true
    })
    await aiStore.testConnection({
      provider: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini'
    })
    await aiStore.runSelectionAction({
      action: 'polish',
      selectedText: 'Original paragraph.',
      documentId: 'doc-1',
      pathname: '/tmp/doc-1.md',
      beforeMarkdown: 'Original paragraph.',
      replaceStart: 0,
      replaceEnd: 'Original paragraph.'.length
    })

    expect(invokeCalls).toHaveLength(3)
    for (const payload of invokeCalls) {
      expect(() => structuredClone(payload)).not.toThrow()
    }

    // Reactive helper sanity
    expect(() =>
      structuredClone(
        toPlainAiConfigInput({
          enabled: true,
          provider: 'ollama',
          baseUrl: 'http://127.0.0.1:11434',
          model: 'llama3.2'
        })
      )
    ).not.toThrow()
    expect(() =>
      structuredClone(
        toPlainAiTestRequest({
          provider: 'ollama',
          baseUrl: 'http://127.0.0.1:11434'
        })
      )
    ).not.toThrow()
    expect(() =>
      structuredClone(
        toPlainAiRunRequest({
          requestId: 'r1',
          action: 'summarize',
          selectedText: 'Hello'
        })
      )
    ).not.toThrow()
  })

  it('requires explicit Diff confirmation before applying and emits decoupled BL-062 authorship event', async() => {
    Object.defineProperty(window, 'aiAssistant', {
      configurable: true,
      value: {
        getConfig: vi.fn(async() => ({
          enabled: true,
          provider: 'ollama',
          baseUrl: 'http://127.0.0.1:11434',
          model: 'llama3.2',
          timeoutMs: 30000,
          linkAuthorship: true,
          hasApiKey: false,
          maskedApiKey: '',
          encryptionMode: 'none'
        })),
        saveConfig: vi.fn(),
        testConnection: vi.fn(),
        runAction: vi.fn(async(payload: { requestId: string }) => ({
          ok: true,
          requestId: payload.requestId,
          action: 'polish',
          resultText: 'Better sentence.',
          model: 'llama3.2',
          durationMs: 25
        })),
        cancelRun: vi.fn(async() => true)
      }
    })

    const preferences = usePreferencesStore()
    preferences.SET_USER_PREFERENCE({ aiAssistantEnabled: true })

    const aiStore = useAiAssistantStore()
    await aiStore.hydrateConfig()

    await aiStore.runSelectionAction({
      action: 'polish',
      selectedText: 'Rough sentence.',
      documentId: 'tab-42',
      pathname: '/workspace/notes.md',
      beforeMarkdown: '# Title\n\nRough sentence.',
      replaceStart: 9,
      replaceEnd: 9 + 'Rough sentence.'.length
    })

    expect(aiStore.preview.visible).toBe(true)
    expect(aiStore.preview.originalText).toBe('Rough sentence.')
    expect(aiStore.preview.suggestedText).toBe('Better sentence.')
    expect(aiStore.preview.diffRows.length).toBeGreaterThan(0)

    const emitted: unknown[] = []
    const onAuthorship = (payload: unknown): void => {
      emitted.push(payload)
    }
    bus.on('mt::authorship-mark-range', onAuthorship)

    const appliedChunks: Array<{ mode: string; text: string }> = []
    try {
      const ok = aiStore.applyPreview('replace', (mode, suggestedText) => {
        appliedChunks.push({ mode, text: suggestedText })
        return '# Title\n\nBetter sentence.'
      })
      expect(ok).toBe(true)
      expect(aiStore.preview.visible).toBe(false)
      expect(appliedChunks).toEqual([{ mode: 'replace', text: 'Better sentence.' }])
      expect(emitted).toHaveLength(1)
      expect(emitted[0]).toMatchObject({
        documentId: 'tab-42',
        pathname: '/workspace/notes.md',
        beforeMarkdown: '# Title\n\nRough sentence.',
        afterMarkdown: '# Title\n\nBetter sentence.',
        source: 'ai'
      })
    } finally {
      bus.off('mt::authorship-mark-range', onAuthorship)
    }
  })

  it('adds 0 new CSS design tokens, avoids hardcoded CJK in Vue components, and wires lazy v-if overlay', () => {
    const tokensCss = readFileSync(
      resolve(rootDir, 'src/renderer/src/assets/styles/design-tokens.css'),
      'utf8'
    )
    expect(tokensCss).not.toMatch(/--ai-assistant-/)

    const overlayVue = readFileSync(
      resolve(rootDir, 'src/renderer/src/components/editorWithTabs/AiAssistantOverlay.vue'),
      'utf8'
    )
    expect(overlayVue).not.toMatch(/[\u4e00-\u9fff]/)

    const prefVue = readFileSync(
      resolve(rootDir, 'src/renderer/src/prefComponents/aiAssistant/index.vue'),
      'utf8'
    )
    expect(prefVue).not.toMatch(/[\u4e00-\u9fff]/)

    const editorVue = readFileSync(
      resolve(rootDir, 'src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorVue).toContain('AiAssistantOverlay')
    expect(editorVue).toContain('defineAsyncComponent')
    expect(editorVue).toMatch(/v-if="[^"]*aiAssistantEnabled/)
  })
})
