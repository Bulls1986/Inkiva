import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { InkivayaHostAdapter } from '../../../src/renderer/src/editor/InkivayaHostAdapter'
import { buildInkivayaSelectionChange } from '../../../src/renderer/src/editor/editorHostActions'
import type { EditorHostPort } from '../../../src/renderer/src/editor/EditorHostPort'

describe('M3-Stream B-3t: host autoPair passthrough & external reload undo parity', () => {
  it('mount passes initial autoPairBracket/autoPairQuote/autoPairMarkdownSyntax options to InkivayaEditor', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    try {
      adapter.mount(container, 'hello', {
        autoPairBracket: false,
        autoPairQuote: false,
        autoPairMarkdownSyntax: false
      })
      const editor = (adapter as unknown as {
        editor: {
          _autoPairBracket: boolean
          _autoPairQuote: boolean
          _autoPairMarkdownSyntax: boolean
        }
      }).editor
      expect(editor._autoPairBracket).toBe(false)
      expect(editor._autoPairQuote).toBe(false)
      expect(editor._autoPairMarkdownSyntax).toBe(false)

      adapter.setOptions({
        autoPairBracket: true,
        autoPairQuote: true,
        autoPairMarkdownSyntax: false
      })
      expect(editor._autoPairBracket).toBe(true)
      expect(editor._autoPairQuote).toBe(true)
      expect(editor._autoPairMarkdownSyntax).toBe(false)
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('editor.vue forwards autoPairBracket, autoPairMarkdownSyntax, and autoPairQuote watchers to editorHostPort', () => {
    const editorVuePath = resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )
    const src = readFileSync(editorVuePath, 'utf8')
    for (const option of ['autoPairBracket', 'autoPairMarkdownSyntax', 'autoPairQuote'] as const) {
      const start = src.indexOf(`watch(${option},`)
      expect(start, `watch(${option}) missing`).toBeGreaterThan(-1)
      const block = src.slice(start, start + 320)
      expect(block).toContain(`editorHostPort.value?.setOptions({ ${option}: value })`)
    }
  })

  it('editor.vue uses undo-safe applyHostMarkdown for isReload and resets synthetic history before applying', () => {
    const editorVuePath = resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )
    const src = readFileSync(editorVuePath, 'utf8')
    const start = src.indexOf('const handleFileChange = (payload: unknown) => {')
    expect(start).toBeGreaterThan(-1)
    const end = src.indexOf('closeLatexCompletion()', start)
    expect(end).toBeGreaterThan(start)
    const hostBranch = src.slice(start, end)
    expect(hostBranch).toMatch(/if\s*\(\s*isBatchReplace\s*\|\|\s*isHostSourceModeHandoff\s*\|\|\s*isReload\s*\)\s*\{/)
    const resetPos = hostBranch.indexOf('resetSyntheticHistory(id, newMarkdown)')
    const applyPos = hostBranch.search(/applyHostMarkdown\(\s*host,\s*null,\s*newMarkdown\b/)
    expect(resetPos).toBeGreaterThan(-1)
    expect(applyPos).toBeGreaterThan(-1)
    expect(resetPos).toBeLessThan(applyPos)
  })

  it('buildInkivayaSelectionChange recognizes inner lines of an aggregated fenced code block via data-fenced-end', () => {
    const container = document.createElement('div')
    const pre = document.createElement('pre')
    pre.className = 'mu-code-block mu-fenced-code'
    pre.setAttribute('data-block-index', '0')
    pre.setAttribute('data-block-kind', 'code')
    pre.setAttribute('data-fenced-end', '2')
    container.appendChild(pre)

    const fakeHost = {
      getSelectionBlockRange: () => [1, 1] as const
    } as unknown as EditorHostPort

    const next = buildInkivayaSelectionChange(fakeHost, container)
    expect(next?.start.block.functionType).toBe('codeContent')
    expect(next?.affiliation).toEqual([{ type: 'pre', functionType: 'code' }])
  })

  it('surface.revealBlock syncs container.scrollTop to the revealed block offset', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    try {
      const md = Array.from({ length: 120 }, (_, i) => `# Heading ${i + 1}\n\nbody ${i}`).join('\n\n')
      adapter.mount(container, md, {})
      container.scrollTop = 0
      const revealed = adapter.surface.revealBlock(200, { viewportOffset: 8 })
      expect(revealed).toBe(true)
      expect(container.scrollTop).toBeGreaterThan(0)
    } finally {
      adapter.destroy()
      container.remove()
    }
  })
})
