import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  const w = globalThis as unknown as {
    window?: {
      path?: { sep: string; dirname: (p: string) => string }
      inkiva?: { env: { windowId: number } }
      electron?: {
        ipcRenderer: { send: (...a: unknown[]) => void; invoke: (...a: unknown[]) => Promise<unknown>; on: (...a: unknown[]) => void }
      }
    }
  }
  w.window ??= {}
  w.window.path ??= { sep: '/', dirname: (p: string) => p }
  w.window.inkiva ??= { env: { windowId: 1 } }
  w.window.electron ??= {
    ipcRenderer: {
      send: () => {},
      invoke: async() => ({ ok: true, applied: {} }),
      on: () => {}
    }
  }
})

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const readDesktop = (rel: string): string => readFileSync(resolve(desktopRoot, rel), 'utf8')

const { useLayoutStore, ...layoutExports } = await import('@/store/layout') as unknown as {
  useLayoutStore: () => Record<string, unknown>
  computeDualSidebarGeometry?: unknown
}

describe('BL-022: >=1200px dual sidebar (file tree + right pinned outline) & breakpoints', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('persists pinOutlineRight preference separately from viewport collapse in layout store', () => {
    const store = useLayoutStore()

    expect(store.pinOutlineRight).toBe(false)
    ;(store.SET_LAYOUT as (l: Record<string, unknown>) => void)({ pinOutlineRight: true })
    expect(store.pinOutlineRight).toBe(true)

    const snapshot = (store.CREATE_BUFFERED_STATE as () => Record<string, unknown> | null)()
    expect(snapshot?.pinOutlineRight).toBe(true)

    ;(store.SET_LAYOUT as (l: Record<string, unknown>) => void)({ pinOutlineRight: false })
    ;(store.RESTORE_BUFFERED_STATE as (s: unknown) => void)(snapshot)
    expect(store.pinOutlineRight).toBe(true)
  })

  it('enforces >=1200px window, >=480px net editor width, critical 260px left cap and <840px padding narrowing', () => {
    expect(typeof layoutExports.computeDualSidebarGeometry).toBe('function')

    const compute = layoutExports.computeDualSidebarGeometry as (input: {
      windowWidth: number
      showSideBar: boolean
      leftSideBarWidth: number
      pinOutlineRight: boolean
      rightOutlineWidth: number
    }) => {
      isOverlayWindow: boolean
      effectiveLeftWidth: number
      showRightOutline: boolean
      effectiveRightWidth: number
      editorPaneWidth: number
      editorSidePadding: number
      netWritingWidth: number
    }

    // 590px: v0.7.1 overlay stays intact, right outline collapsed
    const bp590 = compute({
      windowWidth: 590,
      showSideBar: true,
      leftSideBarWidth: 288,
      pinOutlineRight: true,
      rightOutlineWidth: 220
    })
    expect(bp590.isOverlayWindow).toBe(true)
    expect(bp590.showRightOutline).toBe(false)

    // 591px: non-overlay single left sidebar, right outline collapsed
    const bp591 = compute({
      windowWidth: 591,
      showSideBar: true,
      leftSideBarWidth: 288,
      pinOutlineRight: true,
      rightOutlineWidth: 220
    })
    expect(bp591.isOverlayWindow).toBe(false)
    expect(bp591.showRightOutline).toBe(false)

    // 1199px: auto-collapses right outline while remembering preference
    const bp1199 = compute({
      windowWidth: 1199,
      showSideBar: true,
      leftSideBarWidth: 288,
      pinOutlineRight: true,
      rightOutlineWidth: 220
    })
    expect(bp1199.showRightOutline).toBe(false)

    // 1200px critical width: left capped <= 260px, right 200-260px, editor < 840px -> 26px side padding, net >= 480px
    const bp1200 = compute({
      windowWidth: 1200,
      showSideBar: true,
      leftSideBarWidth: 288,
      pinOutlineRight: true,
      rightOutlineWidth: 220
    })
    expect(bp1200.showRightOutline).toBe(true)
    expect(bp1200.effectiveLeftWidth).toBeLessThanOrEqual(260)
    expect(bp1200.effectiveRightWidth).toBeGreaterThanOrEqual(200)
    expect(bp1200.effectiveRightWidth).toBeLessThanOrEqual(260)
    expect(bp1200.editorPaneWidth).toBeLessThan(840)
    expect(bp1200.editorSidePadding).toBeGreaterThanOrEqual(24)
    expect(bp1200.editorSidePadding).toBeLessThanOrEqual(32)
    expect(bp1200.netWritingWidth).toBeGreaterThanOrEqual(480)

    // 1440px: dual sidebar active, editor >= 840px -> standard 50px side padding
    const bp1440 = compute({
      windowWidth: 1440,
      showSideBar: true,
      leftSideBarWidth: 288,
      pinOutlineRight: true,
      rightOutlineWidth: 220
    })
    expect(bp1440.showRightOutline).toBe(true)
    expect((bp1440 as { canPinRight?: boolean }).canPinRight).toBe(true)
    expect((bp590 as { canPinRight?: boolean }).canPinRight).toBe(false)
    expect((bp591 as { canPinRight?: boolean }).canPinRight).toBe(false)
    expect((bp1199 as { canPinRight?: boolean }).canPinRight).toBe(false)
    expect((bp1200 as { canPinRight?: boolean }).canPinRight).toBe(true)
    expect(bp1440.editorPaneWidth).toBeGreaterThanOrEqual(840)
    expect(bp1440.editorSidePadding).toBe(50)
    expect(bp1440.netWritingWidth).toBeGreaterThanOrEqual(480)

    // 550px single-sidebar/overlay: side padding stays standard 50px so compact visual baselines are preserved
    const bp550 = compute({
      windowWidth: 550,
      showSideBar: true,
      leftSideBarWidth: 288,
      pinOutlineRight: false,
      rightOutlineWidth: 220
    })
    expect(bp550.editorSidePadding).toBe(50)

    // Narrow viewport guard: when !canPinRight (<1200px), setting pinOutlineRight must not steal left toc panel
    const store = useLayoutStore()
    ;(store.SET_WINDOW_WIDTH as (w: number) => void)(1000)
    ;(store.SET_LAYOUT as (l: Record<string, unknown>) => void)({
      showSideBar: true,
      rightColumn: 'toc',
      pinOutlineRight: true
    })
    expect(store.rightColumn).toBe('toc')
  })

  it('wires right pinned outline, pin-before-expand Tab contract, !canPinRight guard, View menu & keybindings across 3 platforms', () => {
    const appVue = readDesktop('src/renderer/src/pages/app.vue')
    const tocVue = readDesktop('src/renderer/src/components/sideBar/toc.vue')
    const statusBarVue = readDesktop('src/renderer/src/components/statusBar/EditorStatusBar.vue')
    const wordGoalVue = readDesktop('src/renderer/src/components/statusBar/WordGoalPopover.vue')
    const viewMenu = readDesktop('src/main/menu/templates/view.ts')
    const winKeys = readDesktop('src/main/keyboard/keybindingsWindows.ts')
    const linKeys = readDesktop('src/main/keyboard/keybindingsLinux.ts')
    const macKeys = readDesktop('src/main/keyboard/keybindingsDarwin.ts')

    expect(appVue).toContain('data-testid="right-pinned-outline"')
    expect(tocVue).toContain('data-testid="toc-pin-right-btn"')
    // P1-331-01: pin button must precede toc-expand-all so toc-collapse-all -> Tab -> tree remains 1 hop
    expect(tocVue.indexOf('data-testid="toc-pin-right-btn"')).toBeLessThan(
      tocVue.indexOf('data-testid="toc-expand-all"')
    )
    expect(tocVue).toContain('canPinRight')
    // P1-331-02 & UI-P2-331-02: <=590px hides ABC spellcheck pill (keeping 550px EOL baseline intact), 591..760px hides EOL pill
    expect(statusBarVue).toMatch(/@media \(max-width:\s*600px\)[\s\S]*\.statusbar-spellcheck-wrap\s*\{[\s\S]*display:\s*none/)
    expect(wordGoalVue).toContain('word-goal-eol-toggle')
    expect(statusBarVue).toMatch(/accent-color:\s*var\(--color-accent-solid\)/)
    expect(viewMenu).toContain("id: 'pinOutlineRightMenuItem'")
    expect(winKeys).toContain("'view.pin-outline-right'")
    expect(linKeys).toContain("'view.pin-outline-right'")
    expect(macKeys).toContain("'view.pin-outline-right'")
  })
})
