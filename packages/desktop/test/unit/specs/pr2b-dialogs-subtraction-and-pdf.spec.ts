import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { getPdfPageOptions } from '../../../src/main/pdfPreview/pageOptions'
import { computePrintViewportSize } from '../../../src/main/pdfPreview/isolatedPrintShell'

const desktopRoot = resolve(__dirname, '../../..')
const readDesktop = (rel: string): string =>
  readFileSync(resolve(desktopRoot, rel), 'utf8').replace(/\r\n/g, '\n')

describe('PR 2B: 12-component cleanup, ShortcutCheatsheet -> keybindings, and PDF Plan A must-haves', () => {
  it('has zero references to the 12+1 cut/unmounted components in app.vue, editor.vue, PreflightDrawer, menus, general prefs, statusBar & listenForMain', () => {
    const targets = [
      'src/renderer/src/pages/app.vue',
      'src/renderer/src/components/editorWithTabs/editor.vue',
      'src/renderer/src/components/preflight/PreflightDrawer.vue',
      'src/main/menu/templates/help.ts',
      'src/main/menu/actions/help.ts',
      'src/renderer/src/prefComponents/general/index.vue',
      'src/renderer/src/components/statusBar/EditorStatusBar.vue',
      'src/renderer/src/store/listenForMain.ts'
    ]
    const cutSymbols = [
      'DeliveryHubModal',
      'delivery-hub-modal',
      'PortableBundleDialog',
      'portable-bundle-dialog',
      'RelationVeinBar',
      'relation-vein-bar',
      'OutlineIntelligenceDrawer',
      'outline-intelligence-drawer',
      'LiveWhiteboardModal',
      'live-whiteboard-modal',
      'WhatsNewModal',
      'whats-new-modal',
      'SandboxPlaygroundPane',
      'sandbox-playground-pane',
      'SandboxStickyBar',
      'sandbox-sticky-bar',
      'ContextualHintCapsule',
      'contextual-hint-capsule',
      'LiveLinkCardOverlay',
      'live-link-card-overlay',
      'PreflightSecurityHubSection',
      'HookConfirmDialog',
      'ShortcutCheatsheetModal',
      'shortcut-cheatsheet-modal',
      'pref-contextual-hints-toggle',
      'statusbar-whats-new-capsule',
      'onboardingSandboxMenuItem',
      'whatsNewMenuItem',
      'mt::open-onboarding-sandbox',
      'mt::open-whats-new',
      'mt::open-shortcut-cheatsheet'
    ]

    for (const rel of targets) {
      const content = readDesktop(rel)
      for (const sym of cutSymbols) {
        expect(content, `${rel} must not reference ${sym}`).not.toContain(sym)
      }
    }

    // Converge File -> Export to exportCenterMenuItem in file.ts and preserve changelog in help.ts
    expect(readDesktop('src/main/menu/templates/file.ts')).toContain('exportCenterMenuItem')
    expect(readDesktop('src/main/menu/templates/file.ts')).not.toContain('exportPortableZipMenuItem')
    expect(readDesktop('src/main/menu/templates/help.ts')).toContain('menu.help.changelog')
  })

  it('routes openShortcutCheatsheet action directly to Preferences -> keybindings', async() => {
    vi.resetModules()
    const emitMock = vi.fn()
    vi.doMock('electron', () => ({
      dialog: { showMessageBox: vi.fn() },
      ipcMain: { emit: emitMock }
    }))
    vi.doMock('@/pages/app.vue', () => ({ default: {} }))

    try {
      const helpActions = await import('../../../src/main/menu/actions/help')
      helpActions.openShortcutCheatsheet(null)
      expect(emitMock).toHaveBeenCalledWith('app-create-settings-window', 'keybindings')

      const { default: routes } = await import('@/router')
      const rootRoute = routes('settings/keybindings').find((r) => r.path === '/')
      expect(rootRoute?.redirect).toBe('/preference/keybindings')
    } finally {
      vi.doUnmock('@/pages/app.vue')
      vi.doUnmock('electron')
      vi.resetModules()
    }
  })

  it('exposes A3 / A6 / B5 / Legal / Tabloid / custom in More paper dropdown and handles A6 & B5 in PDF print options', async() => {
    const exportOptions = await import('@/components/exportSettings/exportOptions')
    expect(typeof (exportOptions as Record<string, unknown>).getMorePageSizeList).toBe('function')
    const moreList = (
      exportOptions as { getMorePageSizeList: () => Array<{ value: string; label: string }> }
    ).getMorePageSizeList()
    expect(moreList.map((item) => item.value)).toEqual([
      'A3',
      'A6',
      'B5',
      'Legal',
      'Tabloid',
      'custom'
    ])

    // B5 (176x250mm) must be converted to inches for Electron printToPDF, and A6 must have exact viewport dimensions
    const b5Print = getPdfPageOptions({ pageSize: 'B5', isLandscape: false })
    expect(b5Print.pageSize).toEqual({
      width: expect.closeTo(176 / 25.4, 4),
      height: expect.closeTo(250 / 25.4, 4)
    })
    const a6Viewport = computePrintViewportSize({ pageSize: 'A6', isLandscape: false })
    expect(a6Viewport.width).toBe(Math.round((105 / 25.4) * 96))
    expect(a6Viewport.height).toBe(Math.round((148 / 25.4) * 96))
    const b5Viewport = computePrintViewportSize({ pageSize: 'B5', isLandscape: false })
    expect(b5Viewport.width).toBe(Math.round((176 / 25.4) * 96))
    expect(b5Viewport.height).toBe(Math.round((250 / 25.4) * 96))
  })

  it('protects pdfPreviewContentProvider against stale async serialization races and cancellation', async() => {
    const providerMod = await import('@/services/pdfPreviewContentProvider')
    expect(typeof (providerMod as Record<string, unknown>).cancelPendingPdfPreviewRequests).toBe(
      'function'
    )

    const staleStates: Array<{ label: string; stale: boolean }> = []
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })

    providerMod.setPdfPreviewContentProvider((async(options: Record<string, unknown>, isStale?: () => boolean) => {
      const label = String(options.label)
      if (label === 'first') {
        await firstGate
      }
      staleStates.push({ label, stale: Boolean(isStale?.()) })
    }) as never)

    try {
      const p1 = providerMod.requestPdfPreviewFromEditor({ label: 'first' })
      const p2 = providerMod.requestPdfPreviewFromEditor({ label: 'second' })
      await p2
      releaseFirst()
      await p1

      expect(staleStates).toEqual([
        { label: 'second', stale: false },
        { label: 'first', stale: true }
      ])
    } finally {
      providerMod.setPdfPreviewContentProvider(null)
    }
  })

  it('wires debounced auto-preview, race sequence guard, More… label, and Export PDF sole primary CTA in exportSettings', () => {
    const exportVue = readDesktop('src/renderer/src/components/exportSettings/index.vue')
    const panelVue = readDesktop('src/renderer/src/components/exportSettings/PdfPreviewPanel.vue')

    expect(exportVue).toContain('autoPreviewTimer')
    expect(exportVue).toContain('previewRequestSeq')
    expect(exportVue).toContain('scheduleAutoPreview')
    expect(exportVue).toContain('effectivePreviewStatus')
    expect(exportVue).toContain('activePreviewReason')
    expect(exportVue).toContain(':data-status="effectivePreviewStatus"')
    expect(exportVue).toContain(':preparing="isPreparingPreview"')
    expect(exportVue).toMatch(/更多…|More…/)
    expect(panelVue).toContain('preparing?: boolean')
  })
})
