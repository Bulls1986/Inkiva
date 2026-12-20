import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { EditorHostPort } from '@/editor/EditorHostPort'
import { isHostCommandReadyForFocus } from '@/editor/editorHostActions'

const EDITOR_VUE_PATH = resolve(
  __dirname,
  '../../../src/renderer/src/components/editorWithTabs/editor.vue'
)

describe('M3-Stream B-3k: Inkivaya editor-command-readiness wiring', () => {
  it('focuses host and container when not yet focused and rejects hidden container', () => {
    let focused = false
    const host = {
      kernel: 'inkivaya',
      hasFocus: () => focused,
      focus: vi.fn(() => {
        focused = true
      })
    } as unknown as EditorHostPort

    const container = document.createElement('div')
    const domFocusSpy = vi.spyOn(container, 'focus')

    container.style.visibility = 'hidden'
    expect(isHostCommandReadyForFocus(host, container)).toBe(false)
    expect(host.focus).not.toHaveBeenCalled()

    container.style.visibility = 'visible'
    expect(isHostCommandReadyForFocus(host, container)).toBe(true)
    expect(domFocusSpy).toHaveBeenCalledTimes(1)
    expect(host.focus).toHaveBeenCalledTimes(1)
    expect(isHostCommandReadyForFocus(null, container)).toBe(false)
  })

  it('registers editor-command-readiness and marks context ready in Inkivaya branches of editor.vue', () => {
    const src = readFileSync(EDITOR_VUE_PATH, 'utf8')
    const inkivayaMountStart = src.indexOf("if (activeKernel === 'inkivaya') {")
    const inkivayaMountEnd = src.indexOf('const muya = markRaw', inkivayaMountStart)
    const inkivayaMountBlock = src.slice(inkivayaMountStart, inkivayaMountEnd)

    expect(inkivayaMountBlock).toContain(
      "registerBusHandler('editor-command-readiness', ensureEditorCommandReadiness)"
    )
    expect(inkivayaMountBlock).toContain('markEditorCommandContextReady(currentFile.value?.id)')

    const resolveStart = src.indexOf('const resolveEditorCommandReadiness =')
    const resolveEnd = src.indexOf('const markEditorCommandContextReady =', resolveStart)
    const resolveBlock = src.slice(resolveStart, resolveEnd)
    expect(resolveBlock).toContain('isHostCommandReadyForFocus')

    const tabSwitchStart = src.indexOf('if (switchingTab && id) {')
    expect(tabSwitchStart).toBeGreaterThan(-1)
    const tabSwitchEnd = src.indexOf(
      'if (!(isHostSourceModeHandoff && sourceEdited === false)',
      tabSwitchStart
    )
    expect(tabSwitchEnd).toBeGreaterThan(tabSwitchStart)
    const tabSwitchBlock = src.slice(tabSwitchStart, tabSwitchEnd)
    expect(tabSwitchBlock).toContain('markEditorCommandContextReady(id)')
  })
})
