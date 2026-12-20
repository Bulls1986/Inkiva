import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'

const PERF_04_PATH = resolve(__dirname, '../../e2e/perf-04-large-document.spec.ts')
const LARGE_GATE_PATH = resolve(__dirname, '../../e2e/performance-large-gate.spec.ts')

const buildDoc = (sections: number): string => {
  const parts: string[] = ['# Hotpath fixture']
  for (let i = 0; i < sections; i += 1) {
    parts.push(`## Section ${i}`, `Paragraph ${i}: deterministic host hotpath body text.`)
  }
  return parts.join('\n\n')
}

describe('M4-Wave 10B: Inkivaya host G1/G2a hotpath and perf E2E alignment', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('does not call captureSnapshot().toMarkdownString() on ordinary paragraph edits or scroll', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientHeight', { value: 600, configurable: true })
    document.body.appendChild(container)

    adapter.mount(container, buildDoc(8), {})
    const editor = adapter.getInkivayaEditor()
    expect(editor).not.toBeNull()
    if (!editor) return

    const captureSpy = vi.spyOn(editor, 'captureSnapshot')

    // Ordinary non-empty paragraph keystroke (block 4 is "Paragraph 0: ...")
    const paragraphIdx = 4
    expect(editor.getBlockText(paragraphIdx)?.text).toContain('Paragraph 0')
    const focused = editor.focusBlock(paragraphIdx, 0)
    expect(focused.focused).toBe(true)
    editor.insertTextInBlock(paragraphIdx, 0, 'x')
    editor.insertTextInBlock(paragraphIdx, 1, 'y')
    expect(captureSpy).toHaveBeenCalledTimes(0)

    // Scroll event must not re-serialize the full document either
    Object.defineProperty(container, 'scrollTop', { value: 120, configurable: true })
    container.dispatchEvent(new Event('scroll'))
    expect(captureSpy).toHaveBeenCalledTimes(0)

    adapter.destroy()
  })

  it('skips full-document captureSnapshot() during computeCollapsibleHeadingMap on windowed mount', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientHeight', { value: 400, configurable: true })
    document.body.appendChild(container)

    // Build a document large enough that Inkivaya mounts only a subset of blocks (isWindowed() === true)
    const md = buildDoc(250)
    const origProto = InkivayaHostAdapter.prototype as unknown as {
      computeCollapsibleHeadingMap: (entries: unknown[]) => Map<string, boolean>
    }
    let capturedOnWindowed = 0
    const origCompute = origProto.computeCollapsibleHeadingMap
    vi.spyOn(origProto, 'computeCollapsibleHeadingMap').mockImplementation(function(
      this: InkivayaHostAdapter,
      entries: unknown[]
    ) {
      const ed = this.getInkivayaEditor()
      const spy = ed ? vi.spyOn(ed, 'captureSnapshot') : null
      try {
        return origCompute.call(this, entries)
      } finally {
        if (ed?.surface.isWindowed() && spy) {
          capturedOnWindowed += spy.mock.calls.length
        }
        spy?.mockRestore()
      }
    })

    adapter.mount(container, md, {})
    expect(adapter.surface.isWindowed()).toBe(true)
    expect(capturedOnWindowed).toBe(0)

    adapter.destroy()
  })

  it('aligns perf-04-large-document.spec.ts and performance-large-gate.spec.ts selectors for Inkivaya and CM6', () => {
    const perf04 = readFileSync(PERF_04_PATH, 'utf8')
    const largeGate = readFileSync(LARGE_GATE_PATH, 'utf8')

    expect(perf04).toContain('[data-block-kind="paragraph"]')
    expect(perf04).toContain('data-inkiva-kernel="inkivaya"')
    expect(perf04).toContain('cm6Adapter')
    expect(largeGate).toContain(
      '.editor-component[data-inkiva-kernel="inkivaya"][data-virtualization-enabled="true"]'
    )
  })

  it('does not call captureSnapshot() inside getMenuSelectionState() during typing selection updates', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientHeight', { value: 600, configurable: true })
    document.body.appendChild(container)

    adapter.mount(container, '---\ntitle: Demo\n---\n\n# Heading\n\nBody paragraph text.\n\n- item 1\n\n- item 2', {})
    const editor = adapter.getInkivayaEditor()
    expect(editor).not.toBeNull()
    if (!editor) return

    const captureSpy = vi.spyOn(editor, 'captureSnapshot')
    // Focus frontmatter line, body paragraph, and loose list item
    editor.focusBlock(1, 0)
    const fmState = adapter.getMenuSelectionState()
    expect(fmState?.hasFrontMatter).toBe(true)
    expect(fmState?.affiliation[0]).toEqual({ type: 'pre', functionType: 'frontmatter' })

    editor.focusBlock(6, 2)
    const paraState = adapter.getMenuSelectionState()
    expect(paraState?.hasFrontMatter).toBe(true)
    expect(paraState?.affiliation[0]).toEqual({ type: 'p' })

    editor.focusBlock(8, 2)
    const listState = adapter.getMenuSelectionState()
    expect(listState?.affiliation[0]).toMatchObject({ type: 'ul', listType: 'bullet', isLooseListItem: true })

    expect(captureSpy).toHaveBeenCalledTimes(0)
    adapter.destroy()
  })
})
