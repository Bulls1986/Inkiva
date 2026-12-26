import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import bus from '../bus'
import { usePreferencesStore } from './preferences'
import { commitSessionManifest, scheduleSessionManifestCommit } from './bufferedState'
import { SPLIT_RATIO_DEFAULT, clampSplitRatio, type SplitMode } from '../util/splitSync'

interface LayoutPartial {
  rightColumn?: string
  showSideBar?: boolean
  showTabBar?: boolean
  showStatusBar?: boolean
  sideBarWidth?: number | string
  pinOutlineRight?: boolean
  rightOutlineWidth?: number
  splitEditor?: boolean
  splitTabId?: string | null
  splitMode?: SplitMode
  splitSyncScroll?: boolean
  splitRatio?: number
  focus?: boolean
  typewriter?: boolean
}

export const DEFAULT_RIGHT_COLUMN = 'toc'
export const DEFAULT_SIDE_BAR_WIDTH = 288
export const MIN_SIDE_BAR_WIDTH = 220
export const DUAL_SIDEBAR_MIN_WINDOW_WIDTH = 1200
export const DUAL_SIDEBAR_CRITICAL_UPPER_WIDTH = 1280
export const DUAL_SIDEBAR_CRITICAL_LEFT_CAP = 260
export const RIGHT_OUTLINE_MIN_WIDTH = 200
export const RIGHT_OUTLINE_MAX_WIDTH = 260
export const DEFAULT_RIGHT_OUTLINE_WIDTH = 220
export const EDITOR_NARROW_PADDING_THRESHOLD = 840
export const EDITOR_MIN_NET_WRITING_WIDTH = 480
export const STANDARD_EDITOR_SIDE_PADDING = 50
export const NARROW_EDITOR_SIDE_PADDING = 26

export interface DualSidebarGeometryInput {
  windowWidth: number
  showSideBar: boolean
  leftSideBarWidth: number
  pinOutlineRight: boolean
  rightOutlineWidth?: number
}

export interface DualSidebarGeometry {
  isOverlayWindow: boolean
  effectiveLeftWidth: number
  canPinRight: boolean
  showRightOutline: boolean
  effectiveRightWidth: number
  editorPaneWidth: number
  editorSidePadding: number
  netWritingWidth: number
}

export const computeDualSidebarGeometry = ({
  windowWidth,
  showSideBar,
  leftSideBarWidth,
  pinOutlineRight,
  rightOutlineWidth = DEFAULT_RIGHT_OUTLINE_WIDTH
}: DualSidebarGeometryInput): DualSidebarGeometry => {
  const safeWindowWidth = Number.isFinite(windowWidth) ? Math.max(0, windowWidth) : 1200
  const isOverlayWindow = safeWindowWidth <= 590
  const normalizedLeft = Math.max(Number(leftSideBarWidth) || DEFAULT_SIDE_BAR_WIDTH, MIN_SIDE_BAR_WIDTH)

  const clampedRightWidth = Math.min(
    Math.max(Number(rightOutlineWidth) || DEFAULT_RIGHT_OUTLINE_WIDTH, RIGHT_OUTLINE_MIN_WIDTH),
    RIGHT_OUTLINE_MAX_WIDTH
  )

  let canPinRight = false
  if (safeWindowWidth >= DUAL_SIDEBAR_MIN_WINDOW_WIDTH) {
    const candidateLeftWidth =
      showSideBar && !isOverlayWindow
        ? safeWindowWidth <= DUAL_SIDEBAR_CRITICAL_UPPER_WIDTH
          ? Math.min(normalizedLeft, DUAL_SIDEBAR_CRITICAL_LEFT_CAP)
          : normalizedLeft
        : 0
    const candidateEditorPaneWidth = safeWindowWidth - candidateLeftWidth - clampedRightWidth
    const candidatePadding =
      candidateEditorPaneWidth < EDITOR_NARROW_PADDING_THRESHOLD
        ? NARROW_EDITOR_SIDE_PADDING
        : STANDARD_EDITOR_SIDE_PADDING
    const candidateNetWidth = candidateEditorPaneWidth - candidatePadding * 2
    canPinRight = candidateNetWidth >= EDITOR_MIN_NET_WRITING_WIDTH
  }

  const showRightOutline = Boolean(pinOutlineRight && canPinRight)

  let effectiveLeftWidth = 0
  if (showSideBar && !isOverlayWindow) {
    if (safeWindowWidth <= 1000) {
      effectiveLeftWidth = Math.min(normalizedLeft, 240)
    } else if (
      showRightOutline &&
      safeWindowWidth >= DUAL_SIDEBAR_MIN_WINDOW_WIDTH &&
      safeWindowWidth <= DUAL_SIDEBAR_CRITICAL_UPPER_WIDTH
    ) {
      effectiveLeftWidth = Math.min(normalizedLeft, DUAL_SIDEBAR_CRITICAL_LEFT_CAP)
    } else {
      effectiveLeftWidth = normalizedLeft
    }
  }

  const effectiveRightWidth = showRightOutline ? clampedRightWidth : 0
  const editorPaneWidth = Math.max(0, safeWindowWidth - effectiveLeftWidth - effectiveRightWidth)
  const editorSidePadding =
    showRightOutline && editorPaneWidth < EDITOR_NARROW_PADDING_THRESHOLD
      ? NARROW_EDITOR_SIDE_PADDING
      : STANDARD_EDITOR_SIDE_PADDING
  const netWritingWidth = Math.max(0, editorPaneWidth - editorSidePadding * 2)

  return {
    isOverlayWindow,
    effectiveLeftWidth,
    canPinRight,
    showRightOutline,
    effectiveRightWidth,
    editorPaneWidth,
    editorSidePadding,
    netWritingWidth
  }
}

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
  pinOutlineRight: boolean
  rightOutlineWidth: number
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
    pinOutlineRight: !!s.pinOutlineRight,
    rightOutlineWidth: Math.min(
      Math.max(Number(s.rightOutlineWidth) || DEFAULT_RIGHT_OUTLINE_WIDTH, RIGHT_OUTLINE_MIN_WIDTH),
      RIGHT_OUTLINE_MAX_WIDTH
    ),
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
  const pinOutlineRight = ref(false)
  const rightOutlineWidth = ref<number>(DEFAULT_RIGHT_OUTLINE_WIDTH)
  const windowWidth = ref<number>(typeof window !== 'undefined' ? window.innerWidth : 1200)
  const splitEditor = ref(false)
  const splitTabId = ref<string | null>(null)
  const splitMode = ref<SplitMode>('wysiwyg-source')
  const splitSyncScroll = ref(true)
  const splitRatio = ref(SPLIT_RATIO_DEFAULT)

  const dualLayout = computed<DualSidebarGeometry>(() =>
    computeDualSidebarGeometry({
      windowWidth: windowWidth.value,
      showSideBar: showSideBar.value,
      leftSideBarWidth: sideBarWidth.value,
      pinOutlineRight: pinOutlineRight.value,
      rightOutlineWidth: rightOutlineWidth.value
    })
  )

  function SET_WINDOW_WIDTH(width: number): void {
    if (Number.isFinite(width) && width > 0) {
      windowWidth.value = width
    }
  }

  watch(
    () => dualLayout.value.showRightOutline,
    (shown) => {
      if (shown && rightColumn.value === 'toc') {
        rightColumn.value = 'files'
      }
    }
  )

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
    if (layout.pinOutlineRight !== undefined) {
      pinOutlineRight.value = !!layout.pinOutlineRight
      if (scheduleBufferUpdate) {
        const preferencesStore = usePreferencesStore()
        void preferencesStore.SET_SINGLE_PREFERENCE({
          type: 'pinOutlineRight',
          value: pinOutlineRight.value
        })
      }
      if (
        pinOutlineRight.value &&
        dualLayout.value.showRightOutline &&
        rightColumn.value === 'toc' &&
        layout.rightColumn === undefined
      ) {
        rightColumn.value = 'files'
      }
    }
    if (layout.rightOutlineWidth !== undefined) {
      rightOutlineWidth.value = Math.min(
        Math.max(Number(layout.rightOutlineWidth) || DEFAULT_RIGHT_OUTLINE_WIDTH, RIGHT_OUTLINE_MIN_WIDTH),
        RIGHT_OUTLINE_MAX_WIDTH
      )
    }
    if (layout.splitEditor !== undefined) splitEditor.value = !!layout.splitEditor
    if (layout.splitTabId !== undefined) splitTabId.value = layout.splitTabId ?? null
    if (layout.splitMode !== undefined) splitMode.value = layout.splitMode
    if (layout.splitSyncScroll !== undefined) splitSyncScroll.value = !!layout.splitSyncScroll
    if (layout.splitRatio !== undefined) splitRatio.value = clampSplitRatio(layout.splitRatio)
    if (layout.splitEditor === false) splitTabId.value = null
    if (scheduleBufferUpdate) {
      scheduleSessionManifestCommit()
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
      pinOutlineRight: pinOutlineRight.value,
      rightOutlineWidth: rightOutlineWidth.value,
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
        pinOutlineRight: layout.pinOutlineRight,
        rightOutlineWidth: layout.rightOutlineWidth,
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
    entryName: 'showSideBar' | 'showTabBar' | 'showStatusBar' | 'splitEditor' | 'pinOutlineRight'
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
    } else if (entryName === 'pinOutlineRight') {
      pinOutlineRight.value = !pinOutlineRight.value
      const preferencesStore = usePreferencesStore()
      void preferencesStore.SET_SINGLE_PREFERENCE({
        type: 'pinOutlineRight',
        value: !!pinOutlineRight.value
      })
      if (pinOutlineRight.value && dualLayout.value.showRightOutline && rightColumn.value === 'toc') {
        rightColumn.value = 'files'
      }
    }
    void commitSessionManifest()
  }

  function SET_SIDE_BAR_WIDTH(
    width: number | string,
    { scheduleBufferUpdate = true }: SetLayoutOptions = {}
  ): void {
    const normalizedWidth = normalizeSideBarWidth(width)
    localStorage.setItem('side-bar-width', String(normalizedWidth))
    sideBarWidth.value = normalizedWidth
    if (scheduleBufferUpdate) {
      scheduleSessionManifestCommit()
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
        entryName as 'showSideBar' | 'showTabBar' | 'showStatusBar' | 'splitEditor' | 'pinOutlineRight'
      )
      DISPATCH_LAYOUT_MENU_ITEMS()
    })

    bus.on('view:toggle-layout-entry', (entryName: unknown) => {
      const name = entryName as
        | 'showSideBar'
        | 'showTabBar'
        | 'showStatusBar'
        | 'splitEditor'
        | 'pinOutlineRight'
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
                : name === 'pinOutlineRight'
                  ? pinOutlineRight.value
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
      pinOutlineRight: pinOutlineRight.value,
      splitEditor: splitEditor.value
    })
  }

  function SET_SPLIT_TAB(tabId: string | null): void {
    splitTabId.value = tabId
    if (tabId !== null) splitEditor.value = true
    void commitSessionManifest()
  }

  function SET_SPLIT_EDITOR(enabled: boolean, tabId?: string | null): void {
    splitEditor.value = enabled
    splitTabId.value = enabled ? (tabId ?? splitTabId.value) : null
    void commitSessionManifest()
  }

  function SET_SPLIT_MODE(mode: SplitMode): void {
    splitMode.value = mode
    if (!splitEditor.value) splitEditor.value = true
    void commitSessionManifest()
  }

  function SET_SPLIT_SYNC_SCROLL(enabled: boolean): void {
    splitSyncScroll.value = Boolean(enabled)
  }

  function TOGGLE_SPLIT_SYNC_SCROLL(): void {
    splitSyncScroll.value = !splitSyncScroll.value
  }

  function SET_SPLIT_RATIO(ratio: number): void {
    splitRatio.value = clampSplitRatio(ratio)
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
    pinOutlineRight,
    rightOutlineWidth,
    windowWidth,
    dualLayout,
    splitEditor,
    splitTabId,
    splitMode,
    splitSyncScroll,
    splitRatio,
    effectiveSideBarWidth,
    SET_WINDOW_WIDTH,
    SET_LAYOUT,
    CREATE_BUFFERED_STATE,
    RESTORE_BUFFERED_STATE,
    TOGGLE_LAYOUT_ENTRY,
    SET_SIDE_BAR_WIDTH,
    LISTEN_FOR_LAYOUT,
    DISPATCH_LAYOUT_MENU_ITEMS,
    CHANGE_SIDE_BAR_WIDTH,
    SET_SPLIT_TAB,
    SET_SPLIT_EDITOR,
    SET_SPLIT_MODE,
    SET_SPLIT_SYNC_SCROLL,
    TOGGLE_SPLIT_SYNC_SCROLL,
    SET_SPLIT_RATIO
  }
})
