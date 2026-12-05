import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import bus from '../bus'
import { usePreferencesStore } from './preferences'
import { debouncedSendBufferedState } from './bufferedState'

interface LayoutPartial {
  rightColumn?: string
  showSideBar?: boolean
  showTabBar?: boolean
  showStatusBar?: boolean
  sideBarWidth?: number | string
  splitEditor?: boolean
  splitTabId?: string | null
  focus?: boolean
  typewriter?: boolean
}

export const DEFAULT_RIGHT_COLUMN = 'toc'
export const DEFAULT_SIDE_BAR_WIDTH = 288
export const MIN_SIDE_BAR_WIDTH = 220

interface SetLayoutOptions {
  scheduleBufferUpdate?: boolean
}

const normalizeSideBarWidth = (width: unknown): number => {
  if (width === null || width === undefined || width === '') {
    return DEFAULT_SIDE_BAR_WIDTH
  }

  const numericWidth = Number(width)
  return Number.isFinite(numericWidth)
    ? Math.max(numericWidth, MIN_SIDE_BAR_WIDTH)
    : DEFAULT_SIDE_BAR_WIDTH
}

interface BufferedLayout {
  rightColumn: string | undefined
  showSideBar: boolean
  showTabBar: boolean
  showStatusBar: boolean
  sideBarWidth: number
  splitEditor: boolean
  splitTabId: string | null
  focus: boolean
  typewriter: boolean
}

const createBufferedLayoutState = (state: unknown): BufferedLayout | null => {
  if (!state || typeof state !== 'object') return null
  const s = state as LayoutPartial

  return {
    rightColumn: s.rightColumn,
    showSideBar: !!s.showSideBar,
    showTabBar: !!s.showTabBar,
    showStatusBar: s.showStatusBar !== false,
    sideBarWidth: normalizeSideBarWidth(s.sideBarWidth),
    splitEditor: !!s.splitEditor,
    splitTabId: typeof s.splitTabId === 'string' ? s.splitTabId : null,
    focus: !!s.focus,
    typewriter: !!s.typewriter
  }
}

const initialWidth = localStorage.getItem('side-bar-width')
const initialSideBarWidth = normalizeSideBarWidth(initialWidth)

export const useLayoutStore = defineStore('layout', () => {
  const rightColumn = ref<string>(DEFAULT_RIGHT_COLUMN)
  const showSideBar = ref(false)
  const showTabBar = ref(false)
  const showStatusBar = ref(true)
  const sideBarWidth = ref<number>(initialSideBarWidth)
  const splitEditor = ref(false)
  const splitTabId = ref<string | null>(null)

  const effectiveSideBarWidth = computed<number>(() => {
    if (!showSideBar.value) return 0
    // The writing layout no longer reserves a permanent icon rail when a
    // panel is closed. Reopening is handled by the explicit View > Sidebar
    // action, so the editor can reclaim the full width.
    if (!rightColumn.value) return 0
    return Number(sideBarWidth.value)
  })

  function SET_LAYOUT(
    layout: LayoutPartial,
    { scheduleBufferUpdate = true }: SetLayoutOptions = {}
  ): void {
    if (layout.showSideBar !== undefined) {
      const { windowId } = window.inkiva?.env ?? {}
      window.electron.ipcRenderer.send(
        'mt::update-sidebar-menu',
        Number(windowId),
        !!layout.showSideBar
      )
      const preferencesStore = usePreferencesStore()
      preferencesStore.SET_SINGLE_PREFERENCE({
        type: 'sideBarVisibility',
        value: !!layout.showSideBar
      })
    }
    if (layout.rightColumn !== undefined) rightColumn.value = layout.rightColumn
    if (layout.showSideBar !== undefined) showSideBar.value = !!layout.showSideBar
    if (layout.showTabBar !== undefined) showTabBar.value = !!layout.showTabBar
    if (layout.showStatusBar !== undefined) showStatusBar.value = !!layout.showStatusBar
    if (layout.sideBarWidth !== undefined) sideBarWidth.value = layout.sideBarWidth as number
    if (layout.splitEditor !== undefined) splitEditor.value = !!layout.splitEditor
    if (layout.splitTabId !== undefined) splitTabId.value = layout.splitTabId ?? null
    if (layout.splitEditor === false) splitTabId.value = null
    if (scheduleBufferUpdate) {
      debouncedSendBufferedState()
    }
  }

  function CREATE_BUFFERED_STATE(): BufferedLayout | null {
    const preferencesStore = usePreferencesStore()
    return createBufferedLayoutState({
      rightColumn: rightColumn.value,
      showSideBar: showSideBar.value,
      showTabBar: showTabBar.value,
      showStatusBar: showStatusBar.value,
      sideBarWidth: sideBarWidth.value,
      splitEditor: splitEditor.value,
      splitTabId: splitTabId.value,
      focus: preferencesStore.focus,
      typewriter: preferencesStore.typewriter
    })
  }

  function RESTORE_BUFFERED_STATE(state: unknown): void {
    const layout = createBufferedLayoutState(state)
    if (!layout) return
    const preferencesStore = usePreferencesStore()

    SET_SIDE_BAR_WIDTH(layout.sideBarWidth, { scheduleBufferUpdate: false })
    SET_LAYOUT(
      {
        rightColumn: layout.rightColumn,
        showSideBar: layout.showSideBar,
        showTabBar: layout.showTabBar,
        showStatusBar: layout.showStatusBar,
        splitEditor: layout.splitEditor,
        splitTabId: layout.splitTabId
      },
      { scheduleBufferUpdate: false }
    )
    preferencesStore.SET_MODE({ type: 'focus', checked: layout.focus })
    preferencesStore.SET_MODE({ type: 'typewriter', checked: layout.typewriter })
    DISPATCH_LAYOUT_MENU_ITEMS()
    preferencesStore.DISPATCH_EDITOR_VIEW_STATE({
      focus: layout.focus,
      typewriter: layout.typewriter
    })
  }

  function TOGGLE_LAYOUT_ENTRY(
    entryName: 'showSideBar' | 'showTabBar' | 'showStatusBar' | 'splitEditor'
  ): void {
    if (entryName === 'showSideBar') {
      showSideBar.value = !showSideBar.value
      const preferencesStore = usePreferencesStore()
      preferencesStore.SET_SINGLE_PREFERENCE({
        type: 'sideBarVisibility',
        value: !!showSideBar.value
      })
    } else if (entryName === 'showTabBar') {
      showTabBar.value = !showTabBar.value
    } else if (entryName === 'showStatusBar') {
      showStatusBar.value = !showStatusBar.value
      const preferencesStore = usePreferencesStore()
      preferencesStore.SET_SINGLE_PREFERENCE({
        type: 'statusBarVisibility',
        value: !!showStatusBar.value
      })
    } else if (entryName === 'splitEditor') {
      splitEditor.value = !splitEditor.value
      if (!splitEditor.value) splitTabId.value = null
    }
    debouncedSendBufferedState()
  }

  function SET_SIDE_BAR_WIDTH(
    width: number | string,
    { scheduleBufferUpdate = true }: SetLayoutOptions = {}
  ): void {
    const normalizedWidth = normalizeSideBarWidth(width)
    localStorage.setItem('side-bar-width', String(normalizedWidth))
    sideBarWidth.value = normalizedWidth
    if (scheduleBufferUpdate) {
      debouncedSendBufferedState()
    }
  }

  function LISTEN_FOR_LAYOUT(): void {
    window.electron.ipcRenderer.on('mt::set-view-layout', (_e, layout) => {
      const l = layout as unknown as LayoutPartial
      if (l.rightColumn) {
        SET_LAYOUT({
          ...l,
          rightColumn: l.rightColumn === rightColumn.value ? '' : l.rightColumn,
          showSideBar: true
        })
      } else {
        SET_LAYOUT(l)
      }
      DISPATCH_LAYOUT_MENU_ITEMS()
    })

    window.electron.ipcRenderer.on('mt::toggle-view-layout-entry', (_e, entryName) => {
      TOGGLE_LAYOUT_ENTRY(
        entryName as 'showSideBar' | 'showTabBar' | 'showStatusBar' | 'splitEditor'
      )
      DISPATCH_LAYOUT_MENU_ITEMS()
    })

    bus.on('view:toggle-layout-entry', (entryName: unknown) => {
      const name = entryName as 'showSideBar' | 'showTabBar' | 'showStatusBar' | 'splitEditor'
      TOGGLE_LAYOUT_ENTRY(name)
      const { windowId } = window.inkiva?.env ?? {}
      window.electron.ipcRenderer.send('mt::view-layout-changed', Number(windowId), {
        [name]:
          name === 'showSideBar'
            ? showSideBar.value
            : name === 'showTabBar'
              ? showTabBar.value
              : name === 'showStatusBar'
                ? showStatusBar.value
                : splitEditor.value
      })
    })
  }

  function DISPATCH_LAYOUT_MENU_ITEMS(): void {
    const { windowId } = window.inkiva?.env ?? {}
    window.electron.ipcRenderer.send('mt::view-layout-changed', Number(windowId), {
      showTabBar: showTabBar.value,
      showStatusBar: showStatusBar.value,
      showSideBar: showSideBar.value,
      splitEditor: splitEditor.value
    })
  }

  function SET_SPLIT_TAB(tabId: string | null): void {
    splitTabId.value = tabId
    if (tabId !== null) splitEditor.value = true
    debouncedSendBufferedState()
  }

  function SET_SPLIT_EDITOR(enabled: boolean, tabId?: string | null): void {
    splitEditor.value = enabled
    splitTabId.value = enabled ? (tabId ?? splitTabId.value) : null
    debouncedSendBufferedState()
  }

  function CHANGE_SIDE_BAR_WIDTH(width: number | string): void {
    SET_SIDE_BAR_WIDTH(width)
  }

  return {
    rightColumn,
    showSideBar,
    showTabBar,
    showStatusBar,
    sideBarWidth,
    splitEditor,
    splitTabId,
    effectiveSideBarWidth,
    SET_LAYOUT,
    CREATE_BUFFERED_STATE,
    RESTORE_BUFFERED_STATE,
    TOGGLE_LAYOUT_ENTRY,
    SET_SIDE_BAR_WIDTH,
    LISTEN_FOR_LAYOUT,
    DISPATCH_LAYOUT_MENU_ITEMS,
    CHANGE_SIDE_BAR_WIDTH,
    SET_SPLIT_TAB,
    SET_SPLIT_EDITOR
  }
})
