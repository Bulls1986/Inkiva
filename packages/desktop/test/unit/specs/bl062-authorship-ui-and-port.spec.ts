import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const readDesktop = (rel: string): string =>
  readFileSync(resolve(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n')

describe('BL-062 Authorship UI Store, ReadOnlyDecorationPort & Visual Contracts', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('keeps review overlay off by default, projects outer-lane decorations when enabled, and supports AI marking API', async() => {
    const loadMock = vi.fn().mockResolvedValue(null)
    const saveMock = vi.fn().mockImplementation((_pathname: unknown, payload: unknown) => {
      // Simulate Electron structured-clone boundary (throws if Vue Proxy leaks through)
      expect(() => structuredClone(payload)).not.toThrow()
      return Promise.resolve(undefined)
    })
    const saveSyncMock = vi.fn().mockImplementation((_pathname: unknown, payload: unknown) => {
      expect(() => structuredClone(payload)).not.toThrow()
      return true
    })
    const clearMock = vi.fn().mockResolvedValue(true)
    const exportReportMock = vi.fn().mockImplementation((payload: unknown) => {
      expect(() => structuredClone(payload)).not.toThrow()
      return Promise.resolve({
        ok: true,
        format: 'markdown',
        content: '# Authorship Provenance'
      })
    })

    ;(window as unknown as Record<string, unknown>).authorship = {
      load: loadMock,
      save: saveMock,
      saveSync: saveSyncMock,
      clear: clearMock,
      exportReport: exportReportMock
    }

    const { useAuthorshipStore } = await import('@/store/authorship')
    const { sharedReadOnlyDecorations } = await import(
      '@/services/editor/readOnlyDecorations'
    )

    const store = useAuthorshipStore()
    // Default off (zero visual noise & zero overlay active)
    expect(store.reviewModeEnabled).toBe(false)
    expect(store.reviewDrawerOpen).toBe(false)

    await store.hydrateDocument('tab-1', '/ws/doc.md', '# Title\n\nHuman line.')
    expect(loadMock).toHaveBeenCalledWith('/ws/doc.md')

    // Unified AI/paste attribution API updates breakdown & projects into ReadOnlyDecorationPort on review enable
    const nextMd = '# Title\n\nHuman line.\nAI suggested block\nSecond AI line'
    store.recordAttribution({
      documentKey: '/ws/doc.md',
      beforeMarkdown: '# Title\n\nHuman line.',
      afterMarkdown: nextMd,
      source: 'ai',
      note: 'ai-assistant'
    })

    expect(store.activeSegments.some((s) => s.source === 'ai')).toBe(true)
    expect(store.activeSummary.aiChars).toBeGreaterThan(0)
    expect(store.getActiveGutterDecorations('tab-1')).toHaveLength(0)

    store.setReviewModeEnabled(true)
    expect(store.reviewModeEnabled).toBe(true)
    const decorations = sharedReadOnlyDecorations.getDecorations('tab-1')
    expect(decorations.length).toBeGreaterThan(0)
    expect(decorations.every((d) => d.kind === 'gutter' && d.lane === 'authorship')).toBe(true)

    // Filter by source narrows displayed/projected segments
    store.setSourceFilter('ai')
    expect(store.filteredSegments.every((s) => s.source === 'ai')).toBe(true)

    // Export provenance proof
    const report = await store.exportProvenanceReport('/ws/doc.md', nextMd, 'markdown')
    expect(report?.ok).toBe(true)
    expect(exportReportMock).toHaveBeenCalled()

    // Approve all as human clears AI ratio and flushes structured-clone-safe IPC sync payload
    store.approveAllAsHuman('/ws/doc.md', nextMd)
    expect(store.activeSummary.aiChars).toBe(0)
    expect(store.activeSummary.humanPct).toBe(100)
    store.flushPendingSaveSync()
    expect(saveSyncMock).toHaveBeenCalled()
  })

  it('strips Vue reactive proxies so save/saveSync/exportReport IPC payloads pass structuredClone', async() => {
    vi.useFakeTimers()
    try {
      const savePayloads: unknown[] = []
      const syncPayloads: unknown[] = []
      ;(window as unknown as Record<string, unknown>).authorship = {
        load: vi.fn().mockResolvedValue(null),
        save: vi.fn().mockImplementation((_pathname: unknown, payload: unknown) => {
          savePayloads.push(structuredClone(payload))
          return Promise.resolve(undefined)
        }),
        saveSync: vi.fn().mockImplementation((_pathname: unknown, payload: unknown) => {
          syncPayloads.push(structuredClone(payload))
          return true
        }),
        clear: vi.fn().mockResolvedValue(true),
        exportReport: vi.fn().mockImplementation((payload: unknown) =>
          Promise.resolve({ ok: true, format: 'json', content: JSON.stringify(structuredClone(payload)) })
        )
      }

      const { useAuthorshipStore } = await import('@/store/authorship')
      const store = useAuthorshipStore()
      await store.hydrateDocument('tab-clone', '/ws/clone.md', 'Line 1')
      store.recordAttribution({
        documentKey: '/ws/clone.md',
        beforeMarkdown: 'Line 1',
        afterMarkdown: 'Line 1\nLine 2',
        source: 'ai'
      })

      vi.advanceTimersByTime(400)
      expect(savePayloads).toHaveLength(1)

      store.approveAllAsHuman('/ws/clone.md', 'Line 1\nLine 2')
      store.flushPendingSaveSync()
      expect(syncPayloads).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('defines BL-062 tokens in 3 themes, mounts outer lane without CJK literals, and includes full i18n', () => {
    const tokensCss = readDesktop('src/renderer/src/assets/styles/design-tokens.css')
    for (const expected of [
      '--authorship-human: #34A874;',
      '--authorship-ai: #7C58D3;',
      '--authorship-agent: #C88424;',
      '--authorship-human: #5BD197;',
      '--authorship-ai: #B899F0;',
      '--authorship-agent: #FBBF24;',
      '--authorship-human: #2E9666;',
      '--authorship-ai: #6B46C1;',
      '--authorship-agent: #B7791F;'
    ]) {
      expect(tokensCss).toContain(expected)
    }

    const overlayVue = readDesktop('src/renderer/src/components/editorWithTabs/EditorAuthorshipOverlay.vue')
    const drawerVue = readDesktop('src/renderer/src/components/editorWithTabs/AuthorshipReviewDrawer.vue')
    const statusBarVue = readDesktop('src/renderer/src/components/statusBar/EditorStatusBar.vue')
    const editorVue = readDesktop('src/renderer/src/components/editorWithTabs/editor.vue')

    expect(overlayVue).toContain('leftPx - 22')
    expect(overlayVue).toContain('pointer-events: none')
    expect(drawerVue).toContain('authorship-review-drawer')
    expect(statusBarVue).toContain('statusbar-authorship-pill')
    expect(editorVue).toContain('v-if="authorshipOverlayVisible"')
    for (const sfc of [overlayVue, drawerVue]) {
      expect(sfc).not.toMatch(/[\u4e00-\u9fff]/)
    }

    const en = JSON.parse(readDesktop('static/locales/en.json'))
    const zh = JSON.parse(readDesktop('static/locales/zh-CN.json'))
    for (const locale of [en, zh]) {
      expect(locale.authorship.source.human).toBeTruthy()
      expect(locale.authorship.source.paste).toBeTruthy()
      expect(locale.authorship.source.ai).toBeTruthy()
      expect(locale.authorship.approveAllHuman).toBeTruthy()
      expect(locale.authorship.reset).toBeTruthy()
      expect(locale.authorship.exportReport).toBeTruthy()
    }
  })
})
