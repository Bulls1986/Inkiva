import { nextTick, reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { sharedReadOnlyDecorations } from '@/services/editor/readOnlyDecorations'
import { STYLE_LINTER_PLUGIN_ID } from '@shared/plugins/styleLinter'

const storeMocks = vi.hoisted(() => ({
  preferences: null as {
    styleLinterPluginEnabled: boolean
    styleLinterIgnoredItems: string[]
  } | null,
  editor: null as {
    currentFile: {
      id: string
      pathname: string
      filename: string
      markdown: string
      isReadOnly: boolean
    } | null
  } | null,
  setSinglePreference: vi.fn()
}))

vi.mock('@/store/preferences', () => ({
  usePreferencesStore: () => ({
    get styleLinterPluginEnabled() {
      return storeMocks.preferences?.styleLinterPluginEnabled ?? false
    },
    get styleLinterIgnoredItems() {
      return storeMocks.preferences?.styleLinterIgnoredItems ?? []
    },
    SET_SINGLE_PREFERENCE: storeMocks.setSinglePreference
  })
}))

vi.mock('@/store/editor', () => ({
  useEditorStore: () => storeMocks.editor
}))

vi.mock('@/store/project', () => ({
  useProjectStore: () => ({ projectTree: null })
}))

import { useStyleLinterStore } from '@/store/styleLinter'
import { usePreflightStore } from '@/store/preflight'

describe('BL-076 useStyleLinterStore & single-slot drawer exclusivity', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    sharedReadOnlyDecorations.clearDecorations(STYLE_LINTER_PLUGIN_ID)

    storeMocks.preferences = reactive({
      styleLinterPluginEnabled: false,
      styleLinterIgnoredItems: []
    })
    storeMocks.editor = reactive({
      currentFile: {
        id: 'tab-sl-1',
        pathname: '/ws/article.md',
        filename: 'article.md',
        markdown: 'In conclusion, we will delve into this tapestry.',
        isReadOnly: false
      }
    })
    storeMocks.setSinglePreference.mockImplementation(
      async(payload: { type: string; value: unknown }) => {
        if (!storeMocks.preferences) return
        if (payload.type === 'styleLinterPluginEnabled') {
          storeMocks.preferences.styleLinterPluginEnabled = Boolean(payload.value)
        } else if (payload.type === 'styleLinterIgnoredItems') {
          storeMocks.preferences.styleLinterIgnoredItems = Array.isArray(payload.value)
            ? [...payload.value]
            : []
        }
      }
    )
  })

  it('keeps zero scans when disabled, projects decorations when enabled, and enforces drawer mutual exclusion', async() => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const styleStore = useStyleLinterStore()
    const preflightStore = usePreflightStore()

    expect(styleStore.enabled).toBe(false)
    expect(styleStore.issues).toEqual([])
    expect(sharedReadOnlyDecorations.getDecorations('/ws/article.md')).toEqual([])

    // Enable -> runs offline checks immediately with zero network
    await styleStore.toggleEnabled(true)
    await nextTick()

    expect(styleStore.enabled).toBe(true)
    expect(styleStore.issues.length).toBeGreaterThanOrEqual(2)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(sharedReadOnlyDecorations.getDecorations('/ws/article.md').length).toBe(
      styleStore.issues.length
    )

    // Opening StyleLinter drawer closes Preflight drawer and vice versa (§10.1)
    await preflightStore.openAndRun()
    expect(preflightStore.drawerOpen).toBe(true)
    expect(styleStore.drawerOpen).toBe(false)

    styleStore.openDrawer()
    expect(styleStore.drawerOpen).toBe(true)
    expect(preflightStore.drawerOpen).toBe(false)

    await preflightStore.openAndRun()
    expect(preflightStore.drawerOpen).toBe(true)
    expect(styleStore.drawerOpen).toBe(false)

    // Disabling clears all decorations
    await styleStore.toggleEnabled(false)
    await nextTick()
    expect(styleStore.issues).toEqual([])
    expect(sharedReadOnlyDecorations.getDecorations('/ws/article.md')).toEqual([])
  })
})
