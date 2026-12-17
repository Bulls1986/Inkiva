import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const mockState = vi.hoisted(() => ({
  resolve: vi.fn(),
  formatLinkClick: vi.fn(),
  tabs: [] as Array<{ id: string; pathname: string; markdown: string; isSaved: boolean }>,
  currentFileId: null as string | null,
  rootFolder: '/ws'
}))

vi.mock('@/store/editor', () => ({
  useEditorStore: () => ({
    tabs: mockState.tabs,
    currentFile: mockState.tabs.find((t) => t.id === mockState.currentFileId) ?? null,
    FORMAT_LINK_CLICK: mockState.formatLinkClick
  })
}))

vi.mock('@/store/project', () => ({
  useProjectStore: () => ({
    projectTree: { pathname: mockState.rootFolder }
  })
}))

import { useEmbedStore } from '@/store/embed'

const REPO_ROOT = path.resolve(__dirname, '../../../..')

describe('BL-074 embed store, overlay contracts, and i18n', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mockState.tabs = [
      { id: 'tab-1', pathname: '/ws/main.md', markdown: '# Title\n\nPlain text', isSaved: true }
    ]
    mockState.currentFileId = 'tab-1'
    mockState.rootFolder = '/ws'
    Object.assign(globalThis, {
      window: {
        ...(globalThis.window as unknown as Record<string, unknown> | undefined),
        markdownEmbed: {
          resolve: mockState.resolve
        }
      }
    })
  })

  it('skips IPC on plain documents without embed syntax', async() => {
    const store = useEmbedStore()
    await store.resolveForDocument({
      sourcePath: '/ws/main.md',
      markdown: '# Hello\nNo links here'
    })

    expect(mockState.resolve).not.toHaveBeenCalled()
    expect(store.blocks).toEqual([])
    expect(store.hasBlocks).toBe(false)
  })

  it('resolves embeds via structuredClone-safe IPC, supports collapse/reload and openSource navigation', async() => {
    mockState.resolve.mockResolvedValue({
      sourcePath: '/ws/main.md',
      maxDepth: 5,
      blocks: [
        {
          id: 'embed-5',
          line: 5,
          title: 'Intro',
          rawDestination: './chapters/intro.md#overview',
          targetPath: './chapters/intro.md',
          fragment: 'overview',
          resolvedPath: '/ws/chapters/intro.md',
          status: 'ok',
          expandedMarkdown: '## Overview\n\nHello',
          sourceLine: 4
        },
        {
          id: 'embed-7',
          line: 7,
          title: 'Loop',
          rawDestination: './a.md',
          targetPath: './a.md',
          fragment: null,
          resolvedPath: null,
          status: 'cycle',
          expandedMarkdown: '',
          cycleChain: ['main.md', 'a.md', 'main.md']
        }
      ]
    })

    const store = useEmbedStore()
    await store.resolveForDocument({
      sourcePath: '/ws/main.md',
      markdown: '# Doc\n\nText\n\n![Intro](./chapters/intro.md#overview)\n\n![Loop](./a.md)'
    })

    expect(mockState.resolve).toHaveBeenCalledTimes(1)
    const ipcPayload = mockState.resolve.mock.calls[0][0]
    expect(() => structuredClone(ipcPayload)).not.toThrow()
    expect(store.hasBlocks).toBe(true)
    expect(store.blocks).toHaveLength(2)

    store.toggleCollapsed('embed-5')
    expect(store.isCollapsed('embed-5')).toBe(true)
    store.toggleCollapsed('embed-5')
    expect(store.isCollapsed('embed-5')).toBe(false)

    store.openSource(store.blocks[0])
    expect(mockState.formatLinkClick).toHaveBeenCalledWith({
      data: { href: './chapters/intro.md#overview' },
      dirname: '/ws'
    })
  })

  it('enforces lazy overlay mount, zero hardcoded CJK, Wave 6 tokens, and i18n keys', () => {
    const editorVue = fs.readFileSync(
      path.join(REPO_ROOT, 'desktop/src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorVue).toContain('EditorEmbedOverlay')
    expect(editorVue).toContain('v-if="embedOverlayVisible"')

    const overlaySrc = fs.readFileSync(
      path.join(REPO_ROOT, 'desktop/src/renderer/src/components/editorWithTabs/EditorEmbedOverlay.vue'),
      'utf8'
    )
    expect(overlaySrc).toContain('--markdown-accent-muted')
    expect(overlaySrc).toContain('--color-warning-soft')
    expect(overlaySrc).toContain('--color-danger-soft')
    expect(overlaySrc).toContain('user-select: text')
    expect(/[\u4e00-\u9fff]/.test(overlaySrc)).toBe(false)

    const enJson = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'desktop/static/locales/en.json'), 'utf8')
    )
    const zhJson = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'desktop/static/locales/zh-CN.json'), 'utf8')
    )
    expect(enJson.embed?.badge).toBe('Embedded')
    expect(zhJson.embed?.badge).toBe('嵌入')
    expect(enJson.embed?.openSource).toBeTruthy()
    expect(enJson.embed?.missing).toBeTruthy()
    expect(enJson.embed?.cycle).toBeTruthy()
  })
})
