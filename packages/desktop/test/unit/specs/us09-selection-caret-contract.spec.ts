import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../../../..')
const read = (relativePath: string): string =>
  readFileSync(resolve(repoRoot, relativePath), 'utf8')

describe('US09 selection, caret and pointer contract', () => {
  it('uses native text cursors on editable WYSIWYG landing surfaces without blanketing the editor', () => {
    const blockStyles = read('packages/desktop/src/renderer/src/assets/styles/blockSyntax.css')

    expect(blockStyles).toContain('.mu-container p.mu-paragraph')
    expect(blockStyles).toContain('.mu-table-inner tr td')
    expect(blockStyles).toMatch(
      /\.mu-container p\.mu-paragraph,[\s\S]*\.mu-table-inner tr td[\s\S]*cursor:\s*text;/
    )
    expect(blockStyles).not.toMatch(/\.mu-editor\s*\{[^}]*cursor:\s*text;/s)
    expect(blockStyles).not.toMatch(/\.mu-container\s*\{[^}]*cursor:\s*text;/s)
  })

  it('preserves actionable pointer and drag cursors inside editable surfaces', () => {
    const blockStyles = read('packages/desktop/src/renderer/src/assets/styles/blockSyntax.css')
    const inlineStyles = read('packages/desktop/src/renderer/src/assets/styles/inlineSyntax.css')
    const tableTools = read('packages/desktop/src/renderer/src/editor/inkivayaTableTools.ts')
    const imageTools = read('packages/desktop/src/renderer/src/editor/inkivayaImageTools.ts')
    const imageOverlays = read('packages/desktop/src/renderer/src/editor/inkivayaImageOverlays.ts')

    expect(inlineStyles).toMatch(
      /a\.mu-inline-rule,[\s\S]*span\.mu-inline-rule\.mu-link[\s\S]*cursor:\s*pointer;/
    )
    expect(blockStyles).toMatch(
      /li\.mu-task-list-item > input\[type='checkbox'\],[\s\S]*span\.mu-task-list-checkbox[\s\S]*cursor:\s*pointer;/
    )
    expect(tableTools).toContain("bar.className = 'mu-table-drag-bar'")
    expect(tableTools).toContain('bar.style.cursor =')
    expect(imageTools).toContain("from './inkivayaImageOverlays'")
    expect(imageTools).toContain('getImageToolsStyleText')
    expect(imageOverlays).toContain('cursor: pointer;')
    expect(imageOverlays).toMatch(
      /\.mu-inline-image \.mu-image-container img[\s\S]*cursor:\s*pointer;/
    )
    expect(imageOverlays).toMatch(/\.mu-image-resize-bar[\s\S]*cursor:\s*ew-resize;/)
  })

  it('uses the native text cursor in Source Mode while leaving CodeMirror controls alone', () => {
    const sourceStyles = read('packages/desktop/src/renderer/src/codeMirror/index.css')

    expect(sourceStyles).toMatch(
      /\.source-code \.cm-(?:content|line)[^{]*\{[^}]*cursor:\s*text;/s
    )
    expect(sourceStyles).not.toMatch(/\.source-code\s*\{[^}]*cursor:\s*text;/s)
    expect(sourceStyles).not.toMatch(/\.cm-editor\s*\{[^}]*cursor:\s*text;/s)
  })

  it('keeps links editable on plain click and opens them only with Ctrl/Cmd-click', () => {
    const floatTools = read('packages/desktop/src/renderer/src/editor/inkivayaFloatTools.ts')
    const editor = read('packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue')

    expect(floatTools).toContain('event.preventDefault()')
    expect(floatTools).toContain('if (event.metaKey || event.ctrlKey)')
    expect(floatTools).toContain('onJumpClick?.({ href })')
    expect(editor).toContain('attachInkivayaFloatTools(')
    expect(editor).toContain('onJumpClick: jumpClick')
  })

  it('delegates inline formatting through the Inkivaya editor host adapter', () => {
    const hostAdapter = read('packages/desktop/src/renderer/src/editor/InkivayaHostAdapter.ts')

    expect(hostAdapter).toContain('formatInline(type: string): boolean')
  })

  it('cancels delayed caret or viewport restoration after a newer trusted user interaction', () => {
    const editor = read('packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue')
    const interaction = read('packages/desktop/src/renderer/src/services/editorInteraction.ts')
    const interactionHandler = editor.match(
      /const markExplicitEditorInteraction = \(event: Event\): void => \{([\s\S]*?)\n\}/
    )?.[1] ?? ''

    expect(interaction).toContain('let editorUserInteractionRevision = 0')
    expect(interaction).toContain('markExplicitEditorInteractionRevision = (): void =>')
    expect(interaction).toContain('getExplicitEditorInteractionRevision = (): number =>')
    expect(interactionHandler).toContain('if (!event.isTrusted) return')
    expect(interactionHandler).toContain('markExplicitEditorInteractionRevision()')
    expect(editor).toContain('runWhenEditorRenderCompleteUnlessUserMoved')
    expect(editor).toContain('const interactionRevision = getExplicitEditorInteractionRevision()')
    expect(editor).toContain('if (getExplicitEditorInteractionRevision() !== interactionRevision) return')
    expect(editor).toContain('ele.addEventListener(eventName, markExplicitEditorInteraction, true)')
    expect(editor).toContain('container.removeEventListener(eventName, markExplicitEditorInteraction, true)')
  })

  it('runs command-palette mutations only after the overlay has fully closed', () => {
    const palette = read('packages/desktop/src/renderer/src/components/commandPalette/index.vue')

    expect(palette).toContain('@closed="handleDialogClosed"')
    expect(palette).toContain('pendingCommandExecution')
    expect(palette).toContain('Promise.resolve(pending?.())')
  })

  it('keeps format commands behind editor readiness so selection restoration precedes mutation', () => {
    const commands = read('packages/desktop/src/renderer/src/commands/index.ts')
    const readiness = read('packages/desktop/src/renderer/src/services/editorCommandReadiness.ts')

    for (const type of ['strong', 'em', 'del', 'inline_code', 'link']) {
      expect(commands).toContain(`focusEditorAndExecute(() => bus.emit('format', '${type}'))`)
    }
    expect(readiness).toContain("bus.emit('editor-command-readiness'")
    expect(readiness).toContain('if (ready) execute()')
  })
})
