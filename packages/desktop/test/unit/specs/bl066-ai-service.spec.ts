import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildAiDiffRows,
  buildAiPrompt,
  computeAiAppliedMarkdown,
  isLoopbackAiEndpoint,
  maskApiKey,
  redactAiSecret
} from '@shared/ai/aiAssistantEngine'
import { createAiAssistantConfigStore } from '../../../src/main/ai/aiAssistantConfigStore'
import { createAiAssistantService } from '../../../src/main/ai/aiAssistantService'

const tempDirs: string[] = []

const createTempDir = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'inkiva-bl066-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('BL-066 AI Assistant main service & privacy boundaries', () => {
  it('validates loopback endpoints strictly for BL-057 offline guard', () => {
    expect(isLoopbackAiEndpoint('http://127.0.0.1:11434')).toBe(true)
    expect(isLoopbackAiEndpoint('http://localhost:11434/v1')).toBe(true)
    expect(isLoopbackAiEndpoint('http://[::1]:11434')).toBe(true)
    expect(isLoopbackAiEndpoint('https://api.openai.com/v1')).toBe(false)
    expect(isLoopbackAiEndpoint('https://127.0.0.1.evil.example/v1')).toBe(false)
    expect(isLoopbackAiEndpoint('file:///etc/passwd')).toBe(false)
    expect(isLoopbackAiEndpoint('not a url')).toBe(false)
  })

  it('encrypts API keys with safeStorage, never returns raw key, and redacts secrets from errors', async() => {
    const dir = createTempDir()
    const filePath = path.join(dir, 'ai-assistant.json')
    const store = createAiAssistantConfigStore({
      filePath,
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (plain) => Buffer.from(`ENC:${plain}`, 'utf8'),
        decryptString: (buf) => {
          const text = buf.toString('utf8')
          if (!text.startsWith('ENC:')) throw new Error('corrupt')
          return text.slice(4)
        }
      }
    })

    const saved = await store.saveConfig({
      enabled: true,
      provider: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-super-secret-token-9876',
      timeoutMs: 30000,
      linkAuthorship: true
    })

    expect(saved.hasApiKey).toBe(true)
    expect(saved.maskedApiKey).toBe('sk-••••9876')
    expect(saved.encryptionMode).toBe('safeStorage')
    expect(JSON.stringify(saved)).not.toContain('sk-super-secret-token-9876')
    expect(JSON.stringify(saved)).not.toContain('ENC:')

    const diskRaw = readFileSync(filePath, 'utf8')
    expect(diskRaw).not.toContain('sk-super-secret-token-9876')

    const runtime = await store.getRuntimeConfig()
    expect(runtime.apiKey).toBe('sk-super-secret-token-9876')

    expect(maskApiKey('sk-super-secret-token-9876')).toBe('sk-••••9876')
    expect(
      redactAiSecret(
        'HTTP 401 with Bearer sk-super-secret-token-9876 rejected',
        'sk-super-secret-token-9876'
      )
    ).not.toContain('sk-super-secret-token-9876')
  })

  it('allows local Ollama when BL-057 offline mode is ON and blocks remote BYOK endpoints', async() => {
    const dir = createTempDir()
    const store = createAiAssistantConfigStore({
      filePath: path.join(dir, 'ai-assistant.json'),
      safeStorage: {
        isEncryptionAvailable: () => false,
        encryptString: () => Buffer.alloc(0),
        decryptString: () => ''
      }
    })

    const fetchMock = vi.fn(async(url: string): Promise<Response> => {
      if (url.endsWith('/api/tags')) {
        return {
          ok: true,
          status: 200,
          json: async() => ({ models: [{ name: 'llama3.2' }, { name: 'qwen2.5:7b' }] }),
          text: async() => ''
        } as unknown as Response
      }
      return {
        ok: true,
        status: 200,
        json: async() => ({ message: { content: 'Polished local output.' } }),
        text: async() => ''
      } as unknown as Response
    })

    const service = createAiAssistantService({
      configStore: store,
      fetchImpl: fetchMock as unknown as typeof fetch,
      getOfflineMode: () => true
    })

    await store.saveConfig({
      enabled: true,
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      model: 'llama3.2'
    })

    const localProbe = await service.testConnection({
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434'
    })
    expect(localProbe.ok).toBe(true)
    expect(localProbe.models).toEqual(['llama3.2', 'qwen2.5:7b'])

    const remoteBlockedTest = await service.testConnection({
      provider: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-secret-key-123456'
    })
    expect(remoteBlockedTest.ok).toBe(false)
    expect(remoteBlockedTest.errorCode).toBe('OFFLINE_BLOCKED')

    await store.saveConfig({
      enabled: true,
      provider: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-secret-key-123456'
    })

    const remoteBlockedRun = await service.runAction({
      requestId: 'req-offline-1',
      action: 'polish',
      selectedText: 'Draft text.'
    })
    expect(remoteBlockedRun.ok).toBe(false)
    expect(remoteBlockedRun.errorCode).toBe('OFFLINE_BLOCKED')
    // Must not attempt any outbound fetch when blocked in offline mode.
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('builds provider requests, supports AbortController cancel/timeout, and redacts HTTP errors', async() => {
    const dir = createTempDir()
    const store = createAiAssistantConfigStore({
      filePath: path.join(dir, 'ai-assistant.json'),
      safeStorage: {
        isEncryptionAvailable: () => false,
        encryptString: () => Buffer.alloc(0),
        decryptString: () => ''
      }
    })

    let lastFetchUrl = ''
    let lastAuthHeader = ''
    let lastBody = ''

    const fetchMock = vi.fn(async(url: string, init?: RequestInit) => {
      lastFetchUrl = url
      const headers = (init?.headers ?? {}) as Record<string, string>
      lastAuthHeader = headers.Authorization ?? ''
      lastBody = String(init?.body ?? '')

      if (url.includes('slow-endpoint')) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('The operation was aborted')
            err.name = 'AbortError'
            reject(err)
          })
        })
      }

      if (url.includes('error-endpoint')) {
        return {
          ok: false,
          status: 401,
          text: async() => 'Invalid token Bearer sk-live-secret-abcdefg',
          json: async() => ({})
        } as unknown as Response
      }

      return {
        ok: true,
        status: 200,
        json: async() => ({
          choices: [{ message: { content: 'Concise polished paragraph.' } }]
        }),
        text: async() => ''
      } as unknown as Response
    })

    const service = createAiAssistantService({
      configStore: store,
      fetchImpl: fetchMock as unknown as typeof fetch,
      getOfflineMode: () => false
    })

    // Default off must reject without touching fetch.
    const disabledRes = await service.runAction({
      requestId: 'req-disabled',
      action: 'polish',
      selectedText: 'Hello world'
    })
    expect(disabledRes.ok).toBe(false)
    expect(disabledRes.errorCode).toBe('DISABLED')
    expect(fetchMock).not.toHaveBeenCalled()

    await store.saveConfig({
      enabled: true,
      provider: 'openai-compatible',
      baseUrl: 'https://custom-llm.example.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-live-secret-abcdefg',
      timeoutMs: 15000
    })

    const runRes = await service.runAction({
      requestId: 'req-ok-1',
      action: 'summarize',
      selectedText: 'Long source paragraph to summarize cleanly.'
    })
    expect(runRes.ok).toBe(true)
    expect(runRes.resultText).toBe('Concise polished paragraph.')
    expect(lastFetchUrl).toBe('https://custom-llm.example.com/v1/chat/completions')
    expect(lastAuthHeader).toBe('Bearer sk-live-secret-abcdefg')
    expect(JSON.parse(lastBody).model).toBe('deepseek-chat')

    // Redact secret from HTTP failure responses.
    await store.saveConfig({
      enabled: true,
      provider: 'openai-compatible',
      baseUrl: 'https://error-endpoint.example.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-live-secret-abcdefg'
    })
    const errRes = await service.runAction({
      requestId: 'req-err-1',
      action: 'polish',
      selectedText: 'Check error redaction'
    })
    expect(errRes.ok).toBe(false)
    expect(errRes.errorCode).toBe('AUTH')
    expect(errRes.message).not.toContain('sk-live-secret-abcdefg')

    // Cancel active request cleanly.
    await store.saveConfig({
      enabled: true,
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/slow-endpoint',
      model: 'llama3.2'
    })
    const pendingPromise = service.runAction({
      requestId: 'req-abort-1',
      action: 'continue',
      selectedText: 'Keep writing...'
    })
    await Promise.resolve()
    const cancelled = service.cancelRun('req-abort-1')
    expect(cancelled).toBe(true)
    const abortRes = await pendingPromise
    expect(abortRes.ok).toBe(false)
    expect(abortRes.aborted).toBe(true)
    expect(abortRes.errorCode).toBe('ABORTED')
  })

  it('builds structured prompts and non-destructive diff rows', () => {
    const prompt = buildAiPrompt({
      action: 'translate',
      selectedText: 'Inkiva keeps Markdown clean.',
      targetLanguage: 'zh-CN'
    })
    expect(prompt.userPrompt).toContain('Inkiva keeps Markdown clean.')

    const diff = buildAiDiffRows('Line A\nLine B', 'Line A\nLine B updated\nLine C')
    expect(diff.some((row) => row.kind === 'same' && row.text === 'Line A')).toBe(true)
    expect(diff.some((row) => row.kind === 'del' && row.text === 'Line B')).toBe(true)
    expect(diff.some((row) => row.kind === 'add' && row.text === 'Line B updated')).toBe(true)
    expect(diff.some((row) => row.kind === 'add' && row.text === 'Line C')).toBe(true)

    expect(
      computeAiAppliedMarkdown({
        beforeMarkdown: '# Heading\n\nOld line here.\n\nFooter',
        originalText: 'Old line here.',
        suggestedText: 'New refined line.',
        mode: 'replace'
      })
    ).toBe('# Heading\n\nNew refined line.\n\nFooter')

    expect(
      computeAiAppliedMarkdown({
        beforeMarkdown: '# Heading\n\nOld line here.\n\nFooter',
        originalText: 'Old line here.',
        suggestedText: 'Appended insight.',
        mode: 'insert-below'
      })
    ).toBe('# Heading\n\nOld line here.\n\nAppended insight.\n\nFooter')
  })
})
