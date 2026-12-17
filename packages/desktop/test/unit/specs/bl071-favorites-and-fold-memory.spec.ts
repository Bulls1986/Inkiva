import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const readDesktop = (rel: string): string =>
  readFileSync(resolve(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n')

describe('BL-071 Sidebar Favorites & Folder Fold Memory', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('hydrates favorites and folder fold state on folder open and debounces saves on toggle', async() => {
    const loadApi = vi.fn().mockResolvedValue({
      favorites: ['docs/spec.md', 'README.md'],
      collapsedFolders: ['archive'],
      expandedFolders: ['docs'],
      updatedAt: 100
    })
    const saveApi = vi.fn().mockResolvedValue(undefined)
    const saveSyncApi = vi.fn().mockReturnValue(true)

    ;(window as unknown as Record<string, unknown>).sidebarState = {
      load: loadApi,
      save: saveApi,
      saveSync: saveSyncApi,
      clear: vi.fn().mockResolvedValue(undefined)
    }
    ;(window as unknown as Record<string, unknown>).path = {
      normalize: (p: string) => p.replace(/\/+$/, '') || '/',
      join: (...parts: string[]) => parts.join('/').replace(/\/+/g, '/'),
      relative: (from: string, to: string) =>
        to.startsWith(`${from}/`) ? to.slice(from.length + 1) : to,
      basename: (p: string) => p.split('/').pop() ?? p
    }

    const { useSidebarStateStore } = await import('@/store/sidebarState')
    const store = useSidebarStateStore()

    await store.hydrateWorkspace('/workspace')

    expect(loadApi).toHaveBeenCalledWith('/workspace')
    expect(store.favorites).toEqual(['/workspace/docs/spec.md', '/workspace/README.md'])
    expect(store.isFavorite('/workspace/docs/spec.md')).toBe(true)
    expect(store.isFavorite('/workspace/other.md')).toBe(false)
    expect(store.expandedFolders.has('/workspace/docs')).toBe(true)
    expect(store.collapsedFolders.has('/workspace/archive')).toBe(true)

    // Toggling favorite updates immediately and persists after debounce
    store.toggleFavorite('/workspace/other.md')
    expect(store.isFavorite('/workspace/other.md')).toBe(true)
    expect(store.favorites).toEqual([
      '/workspace/docs/spec.md',
      '/workspace/README.md',
      '/workspace/other.md'
    ])

    // Toggling folder expansion updates sets and coalesces with debounced save
    store.setFolderCollapsed('/workspace/archive', false)
    store.setFolderCollapsed('/workspace/docs', true)
    expect(store.expandedFolders.has('/workspace/archive')).toBe(true)
    expect(store.collapsedFolders.has('/workspace/archive')).toBe(false)
    expect(store.collapsedFolders.has('/workspace/docs')).toBe(true)
    expect(store.expandedFolders.has('/workspace/docs')).toBe(false)

    await vi.advanceTimersByTimeAsync(350)
    expect(saveApi).toHaveBeenCalledTimes(1)
    expect(saveApi).toHaveBeenCalledWith('/workspace', {
      favorites: [
        '/workspace/docs/spec.md',
        '/workspace/README.md',
        '/workspace/other.md'
      ],
      collapsedFolders: ['/workspace/docs'],
      expandedFolders: ['/workspace/archive']
    })

    // Rename & unlink clean up tracked paths
    store.handlePathRenamed('/workspace/other.md', '/workspace/renamed.md', false)
    expect(store.isFavorite('/workspace/other.md')).toBe(false)
    expect(store.isFavorite('/workspace/renamed.md')).toBe(true)

    store.handlePathRemoved('/workspace/renamed.md', false)
    expect(store.isFavorite('/workspace/renamed.md')).toBe(false)
  })

  it('ignores stale hydration responses when switching workspaces rapidly', async() => {
    let resolveFirst!: (val: unknown) => void
    const firstPromise = new Promise((resolve) => {
      resolveFirst = resolve
    })
    const loadApi = vi
      .fn()
      .mockReturnValueOnce(firstPromise)
      .mockResolvedValueOnce({
        favorites: ['b.md'],
        collapsedFolders: [],
        expandedFolders: ['subB'],
        updatedAt: 200
      })

    ;(window as unknown as Record<string, unknown>).sidebarState = {
      load: loadApi,
      save: vi.fn().mockResolvedValue(undefined),
      saveSync: vi.fn().mockReturnValue(true),
      clear: vi.fn().mockResolvedValue(undefined)
    }
    ;(window as unknown as Record<string, unknown>).path = {
      normalize: (p: string) => p.replace(/\/+$/, '') || '/',
      join: (...parts: string[]) => parts.join('/').replace(/\/+/g, '/'),
      relative: (from: string, to: string) =>
        to.startsWith(`${from}/`) ? to.slice(from.length + 1) : to,
      basename: (p: string) => p.split('/').pop() ?? p
    }

    const { useSidebarStateStore } = await import('@/store/sidebarState')
    const store = useSidebarStateStore()

    const p1 = store.hydrateWorkspace('/wsA')
    const p2 = store.hydrateWorkspace('/wsB')
    await p2

    resolveFirst({
      favorites: ['a.md'],
      collapsedFolders: ['subA'],
      expandedFolders: [],
      updatedAt: 100
    })
    await p1

    expect(store.workspaceRoot).toBe('/wsB')
    expect(store.favorites).toEqual(['/wsB/b.md'])
    expect(store.expandedFolders.has('/wsB/subB')).toBe(true)
  })

  it('defines Favorites UI, star interactions, context menu, --favorite-star token, and bilingual locales', () => {
    const tokensCss = readDesktop('src/renderer/src/assets/styles/design-tokens.css')
    expect(tokensCss).toContain('--favorite-star: #D97706;')
    expect(tokensCss).toContain('--favorite-star: #FBBF24;')
    expect(tokensCss).toContain('--favorite-star: #C26D05;')

    const treeVue = readDesktop('src/renderer/src/components/sideBar/tree.vue')
    const treeFileVue = readDesktop('src/renderer/src/components/sideBar/treeFile.vue')
    const treeVirtVue = readDesktop('src/renderer/src/components/sideBar/treeVirtualized.vue')
    expect(treeVue).toContain('sidebar-favorites-section')
    expect(treeVue).toContain('favoriteItems.length > 0')
    expect(treeFileVue).toContain('star-btn')
    expect(treeVirtVue).toContain('star-btn')
    for (const sfc of [treeVue, treeFileVue, treeVirtVue]) {
      expect(sfc).not.toMatch(/[\u4e00-\u9fff]/)
    }

    const en = JSON.parse(readDesktop('static/locales/en.json'))
    const zh = JSON.parse(readDesktop('static/locales/zh-CN.json'))
    for (const locale of [en, zh]) {
      expect(locale.sideBar.favorites.title).toBeTruthy()
      expect(locale.sideBar.favorites.add).toBeTruthy()
      expect(locale.sideBar.favorites.remove).toBeTruthy()
    }
  })
})
