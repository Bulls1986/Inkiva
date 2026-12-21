// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@inkiva/kernel'
import {
  BlockKind,
  InkivayaEditor,
  type DomElementLike,
  type DomFactoryLike
} from '@inkiva/inkivaya'
import {
  createDiagramNodeViewPlugin,
  createMathNodeViewPlugin,
  createTableNodeViewPlugin,
  createTaskListPlugin,
  parseGfmTable,
  registerBuiltinNodeViewPlugins,
  serializeGfmTable,
  type NodeViewMountContext
} from '../../../src/renderer/src/editor/plugins/builtin'

function createBrowserFactory(): DomFactoryLike {
  return {
    createElement: (tag: string) => document.createElement(tag) as unknown as DomElementLike,
    createTextNode: (text: string) =>
      document.createTextNode(text) as unknown as ReturnType<DomFactoryLike['createTextNode']>
  }
}

function makeTableMarkdown(rows: number, cols: number): string {
  const header = Array.from({ length: cols }, (_, c) => `H${c}`).join(' | ')
  const sep = Array.from({ length: cols }, (_, c) =>
    c % 3 === 0 ? ':---' : c % 3 === 1 ? ':---:' : '---:'
  ).join(' | ')
  const body = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => `R${r}C${c}`).join(' | ')
  )
  return [`| ${header} |`, `| ${sep} |`, ...body.map((line) => `| ${line} |`)].join('\n')
}

function makeMountCtx(
  overrides: Partial<NodeViewMountContext> & { blockKind: BlockKind; rawText: string }
): NodeViewMountContext {
  const container = overrides.container ?? (document.createElement('div') as unknown as DomElementLike)
  return {
    blockIndex: overrides.blockIndex ?? 0,
    blockId: overrides.blockId ?? 1,
    blockKind: overrides.blockKind,
    rawText: overrides.rawText,
    container,
    factory: overrides.factory ?? createBrowserFactory(),
    dispatchCommand: overrides.dispatchCommand ?? vi.fn(() => false),
    commitBlockText: overrides.commitBlockText ?? vi.fn()
  }
}

describe('M2-Stream B: tableNodeViewPlugin (20x10 editing, Tab nav, row/col ops, 0 byte drift)', () => {
  it('parses and serializes a 20x10 GFM table with left/center/right alignments', () => {
    const md = makeTableMarkdown(20, 10)
    const model = parseGfmTable(md)
    expect(model).not.toBeNull()
    expect(model!.headers).toHaveLength(10)
    expect(model!.rows).toHaveLength(20)
    expect(model!.alignments[0]).toBe('left')
    expect(model!.alignments[1]).toBe('center')
    expect(model!.alignments[2]).toBe('right')
    const serialized = serializeGfmTable(model!)
    expect(serialized).toBe(md)
  })

  it('supports editing, Tab navigation, row/col insert/delete, alignment switch, and 0 byte drift on unedited paragraphs', () => {
    const prefixPara = 'Unedited intro paragraph with 中文字符 🚀.'
    const tableMd = makeTableMarkdown(20, 10)
    const suffixPara = 'Unedited trailing paragraph 保持零字节漂移。'
    const fullDoc = `${prefixPara}\n\n${tableMd}\n\n${suffixPara}`

    const editor = new InkivayaEditor()
    const editorRoot = document.createElement('div')
    editor.mount(editorRoot as unknown as DomElementLike, fullDoc, {
      factory: createBrowserFactory(),
      viewportHeight: 800
    })

    const tableBlockStart = fullDoc.indexOf(tableMd)
    const tableBlockEnd = tableBlockStart + tableMd.length

    const tableContainer = document.createElement('div')
    const committed: string[] = []
    const plugin = createTableNodeViewPlugin()
    const instance = plugin.provider.mount(
      makeMountCtx({
        blockKind: BlockKind.Table,
        rawText: tableMd,
        blockIndex: 2,
        container: tableContainer as unknown as DomElementLike,
        commitBlockText: (nextText) => {
          committed.push(nextText)
          const prevSnap = editor.captureSnapshot()
          const current = prevSnap.toMarkdownString()
          prevSnap.release()
          const nextDoc = current.slice(0, tableBlockStart) + nextText + current.slice(current.indexOf(suffixPara) - 2)
          editor.setContent(nextDoc)
        }
      })
    )

    expect(instance).not.toBeNull()
    const cells = tableContainer.querySelectorAll('th, td')
    expect(cells.length).toBe(21 * 10) // 1 header row + 20 body rows, 10 cols each

    // Focus first body cell (row 1, col 0) and navigate via Tab / Shift+Tab
    const firstBodyCell = tableContainer.querySelector('[data-row="1"][data-col="0"]') as HTMLElement
    expect(firstBodyCell).not.toBeNull()
    firstBodyCell.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(firstBodyCell.getAttribute('data-cell-active')).toBe('true')

    firstBodyCell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    const nextCell = tableContainer.querySelector('[data-row="1"][data-col="1"]') as HTMLElement
    expect(nextCell.getAttribute('data-cell-active')).toBe('true')

    nextCell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(firstBodyCell.getAttribute('data-cell-active')).toBe('true')

    // Edit cell (1, 0)
    const input = firstBodyCell.querySelector('[data-table-cell-input="true"]') as HTMLInputElement
    expect(input).not.toBeNull()
    input.value = 'EDITED_R0C0'
    input.dispatchEvent(new Event('change', { bubbles: true }))
    expect(committed.length).toBe(1)
    expect(committed[0]).toContain('EDITED_R0C0')

    // Verify prefix & suffix paragraphs have 0 byte drift!
    const snapAfter = editor.captureSnapshot()
    const saved = snapAfter.toMarkdownString()
    snapAfter.release()
    expect(saved.slice(0, prefixPara.length)).toBe(prefixPara)
    expect(saved.slice(saved.length - suffixPara.length)).toBe(suffixPara)
    expect(tableBlockEnd).toBeGreaterThan(tableBlockStart)

    // Row/col insert, delete, and alignment toggle via plugin controls
    expect(plugin.actions.insertRowBelow(1)).toBe(true)
    expect(tableContainer.querySelectorAll('tbody tr').length).toBe(21)

    expect(plugin.actions.deleteRow(1)).toBe(true)
    expect(tableContainer.querySelectorAll('tbody tr').length).toBe(20)

    expect(plugin.actions.insertColRight(0)).toBe(true)
    expect(tableContainer.querySelectorAll('thead th').length).toBe(11)

    expect(plugin.actions.deleteCol(1)).toBe(true)
    expect(tableContainer.querySelectorAll('thead th').length).toBe(10)

    expect(plugin.actions.setAlign(0, 'right')).toBe(true)
    const firstHeader = tableContainer.querySelector('thead th[data-col="0"]') as HTMLElement
    expect(firstHeader.getAttribute('data-align')).toBe('right')

    // Unmount cleans up all active mounts and child DOM
    instance!.unmount()
    expect(tableContainer.childNodes.length).toBe(0)
    expect(plugin.stats.activeMounts).toBe(0)
    expect(plugin.stats.totalUnmounts).toBe(plugin.stats.totalMounts)
    editor.destroy()
  })

  it('B-1: registers inkiva.table.nextCell / prevCell commands and switches activeState across dual mounted tables', () => {
    const plugin = createTableNodeViewPlugin()
    const nextCmd = plugin.commands.find((c) => c.id === 'inkiva.table.nextCell')
    const prevCmd = plugin.commands.find((c) => c.id === 'inkiva.table.prevCell')
    expect(nextCmd).toBeDefined()
    expect(prevCmd).toBeDefined()

    const dummyCtx = {
      docVersion: 1,
      selection: null,
      replaceBlockText: vi.fn(),
      applyBytePatch: vi.fn(),
      revealBlock: vi.fn(() => true)
    }

    const containerA = document.createElement('div')
    const containerB = document.createElement('div')
    const commitA = vi.fn()
    const commitB = vi.fn()

    const instA = plugin.provider.mount(
      makeMountCtx({
        blockKind: BlockKind.Table,
        blockId: 10,
        blockIndex: 1,
        rawText: makeTableMarkdown(2, 2),
        container: containerA as unknown as DomElementLike,
        commitBlockText: commitA
      })
    )
    const instB = plugin.provider.mount(
      makeMountCtx({
        blockKind: BlockKind.Table,
        blockId: 20,
        blockIndex: 3,
        rawText: makeTableMarkdown(2, 2),
        container: containerB as unknown as DomElementLike,
        commitBlockText: commitB
      })
    )
    expect(instA).not.toBeNull()
    expect(instB).not.toBeNull()

    // Focus table A cell (1,0) via input focus -> must switch activeState back to A
    const inputA = containerA.querySelector('[data-row="1"][data-col="0"] [data-table-cell-input="true"]') as HTMLInputElement
    inputA.dispatchEvent(new FocusEvent('focus', { bubbles: false }))

    // Execute nextCell / prevCell commands on table A
    expect(nextCmd!.execute(dummyCtx)).toBe(true)
    expect(containerA.querySelector('[data-row="1"][data-col="1"]')?.getAttribute('data-cell-active')).toBe('true')
    expect(containerB.querySelector('[data-cell-active="true"]')).toBeNull()

    expect(prevCmd!.execute(dummyCtx)).toBe(true)
    expect(containerA.querySelector('[data-row="1"][data-col="0"]')?.getAttribute('data-cell-active')).toBe('true')

    // Unmounting table B must NOT clear activeState belonging to focused table A
    instB!.unmount()
    expect(plugin.actions.insertRowBelow(1)).toBe(true)
    expect(commitA).toHaveBeenCalledTimes(1)
    expect(commitB).not.toHaveBeenCalled()
    expect(containerA.querySelectorAll('tbody tr').length).toBe(3)

    instA!.unmount()
    expect(plugin.stats.activeMounts).toBe(0)
  })
})

describe('M2-Stream B: taskListPlugin (atomic toggle + 1-step undo)', () => {
  it('returns null for non-task list items and toggles [ ] <-> [x] with 1-step undo', () => {
    const plugin = createTaskListPlugin()

    const plainContainer = document.createElement('div')
    const plainRes = plugin.provider.mount(
      makeMountCtx({
        blockKind: BlockKind.ListItem,
        rawText: '- normal bullet item',
        container: plainContainer as unknown as DomElementLike
      })
    )
    expect(plainRes).toBeNull()

    const editor = new InkivayaEditor()
    const editorRoot = document.createElement('div')
    editor.mount(editorRoot as unknown as DomElementLike, '- [ ] Ship Inkivaya M2', {
      factory: createBrowserFactory(),
      viewportHeight: 400
    })

    const taskContainer = document.createElement('div')
    const commitSpy = vi.fn((nextText: string) => {
      editor.replaceBlockText(0, nextText)
    })

    const instance = plugin.provider.mount(
      makeMountCtx({
        blockKind: BlockKind.ListItem,
        rawText: '- [ ] Ship Inkivaya M2',
        blockIndex: 0,
        container: taskContainer as unknown as DomElementLike,
        commitBlockText: commitSpy
      })
    )
    expect(instance).not.toBeNull()

    const checkbox = taskContainer.querySelector('[role="checkbox"]') as HTMLElement
    expect(checkbox).not.toBeNull()
    expect(checkbox.getAttribute('aria-checked')).toBe('false')

    // Click atomically toggles [ ] -> [x] in a single commit
    checkbox.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(commitSpy).toHaveBeenCalledTimes(1)
    expect(commitSpy).toHaveBeenCalledWith('- [x] Ship Inkivaya M2')
    expect(checkbox.getAttribute('aria-checked')).toBe('true')
    expect(editor.getBlockText(0)?.text).toBe('- [x] Ship Inkivaya M2')

    // 1-step undo restores [ ]
    expect(editor.undo()).toBe(true)
    expect(editor.getBlockText(0)?.text).toBe('- [ ] Ship Inkivaya M2')

    // In-place update keeps the same checkbox element
    expect(instance!.update({ blockIndex: 0, rawText: '- [x] Updated task' })).toBe(true)
    expect(taskContainer.querySelector('[role="checkbox"]')).toBe(checkbox)
    expect(checkbox.getAttribute('aria-checked')).toBe('true')

    // Converting to non-task returns false so host falls back
    expect(instance!.update({ blockIndex: 0, rawText: '- plain list now' })).toBe(false)

    // Unmount detaches listeners
    instance!.unmount()
    checkbox.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(commitSpy).toHaveBeenCalledTimes(1)
    editor.destroy()
  })
})

describe('M2-Stream B: mathNodeViewPlugin & diagramNodeViewPlugin (lazy render + unmount cleanup)', () => {
  it('mounts math placeholder synchronously and cancels async render if unmounted before resolution', async() => {
    let resolveRender!: () => void
    const renderCalls: string[] = []
    const plugin = createMathNodeViewPlugin({
      schedule: (cb) => {
        const handle = setTimeout(cb, 0)
        return () => clearTimeout(handle)
      },
      renderMath: (el, tex, signal) =>
        new Promise<void>((resolve) => {
          renderCalls.push(tex)
          resolveRender = () => {
            if (!signal.aborted) {
              const rendered = document.createElement('span')
              rendered.setAttribute('data-math-rendered', 'true')
              rendered.textContent = `MATH(${tex})`
              el.appendChild(rendered as unknown as DomElementLike)
            }
            resolve()
          }
        })
    })

    const container = document.createElement('div')
    const instance = plugin.provider.mount(
      makeMountCtx({
        blockKind: BlockKind.MathBlock,
        rawText: '$$\nE = mc^2\n$$',
        container: container as unknown as DomElementLike
      })
    )
    expect(instance).not.toBeNull()
    expect(plugin.stats.firstScreenSyncRender).toBe(0)
    expect(container.querySelector('[data-math-state="placeholder"]')).not.toBeNull()
    expect(renderCalls).toHaveLength(0)

    await new Promise((resolve) => setTimeout(resolve, 15))
    expect(renderCalls).toEqual(['E = mc^2'])

    // Unmount BEFORE promise resolves -> must NOT mutate detached element
    instance!.unmount()
    resolveRender()
    await Promise.resolve()
    expect(container.querySelector('[data-math-rendered="true"]')).toBeNull()
    expect(plugin.stats.activeMounts).toBe(0)
    expect(plugin.stats.totalUnmounts).toBe(plugin.stats.totalMounts)
  })

  it('enforces diagram.firstScreenSyncRender === 0, sanitizes SVG safely, and releases on unmount', async() => {
    let asyncCallback: (() => void) | null = null
    const plugin = createDiagramNodeViewPlugin({
      schedule: (cb) => {
        asyncCallback = cb
        return () => {
          asyncCallback = null
        }
      },
      renderDiagram: async(_lang, _code) =>
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="40"><script>alert(1)</script><rect width="100" height="40" onclick="evil()"/><a href="javascript:alert(2)"><text>JS</text></a><a id="data-raw" href="data:text/html,&lt;script&gt;alert(3)&lt;/script&gt;"><text>DR</text></a><a id="data-b64" xlink:href="data:text/html;base64,PHNjcmlwdD5hbGVydCg0KTwvc2NyaXB0Pg=="><text>DB</text></a></svg>'
    })

    // Non-diagram code block falls back to null
    const tsContainer = document.createElement('div')
    expect(
      plugin.provider.mount(
        makeMountCtx({
          blockKind: BlockKind.Code,
          rawText: '```ts\nconst x = 1\n```',
          container: tsContainer as unknown as DomElementLike
        })
      )
    ).toBeNull()

    const container = document.createElement('div')
    const instance = plugin.provider.mount(
      makeMountCtx({
        blockKind: BlockKind.Code,
        rawText: '```mermaid\ngraph TD\nA-->B\n```',
        container: container as unknown as DomElementLike
      })
    )
    expect(instance).not.toBeNull()
    // First-screen synchronous render MUST be strictly 0
    expect(plugin.stats.firstScreenSyncRender).toBe(0)
    const placeholder = container.querySelector('[data-diagram-state="pending"]')
    expect(placeholder).not.toBeNull()
    const attachedAttr = container
      .querySelector('[data-diagram-placeholder-attached-at]')
      ?.getAttribute('data-diagram-placeholder-attached-at')
    expect(Number.isFinite(Number(attachedAttr))).toBe(true)
    expect(Number(attachedAttr)).toBeGreaterThan(0)
    expect(container.querySelector('[data-diagram-first-render-start]')).toBeNull()

    // Updating diagram code before async render must preserve initial attached timestamp
    instance!.update({
      blockIndex: 0,
      rawText: '```mermaid\ngraph TD\nA-->C\n```'
    })
    expect(
      container
        .querySelector('[data-diagram-placeholder-attached-at]')
        ?.getAttribute('data-diagram-placeholder-attached-at')
    ).toBe(attachedAttr)

    // Trigger deferred async render
    expect(asyncCallback).not.toBeNull()
    asyncCallback!()
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(plugin.stats.firstScreenSyncRender).toBe(0)
    expect(plugin.stats.asyncRenderCount).toBe(1)
    expect(container.querySelector('[data-diagram-first-render-start]')).not.toBeNull()
    const svg = container.querySelector('svg')
    expect(svg).not.toBeNull()
    expect(svg!.querySelector('script')).toBeNull()
    expect(svg!.querySelector('rect')?.getAttribute('onclick')).toBeNull()
    expect(svg!.querySelector('a')?.getAttribute('href')).toBeNull()
    expect(svg!.querySelector('#data-raw')?.getAttribute('href')).toBeNull()
    expect(svg!.querySelector('#data-b64')?.getAttribute('xlink:href')).toBeNull()

    // Unmount releases slot 100%
    instance!.unmount()
    expect(container.childNodes.length).toBe(0)
    expect(plugin.stats.activeMounts).toBe(0)
    expect(plugin.stats.totalUnmounts).toBe(plugin.stats.totalMounts)
  })

  it('registers all 4 builtin plugins via @inkiva/kernel Context and LIFO-disposes cleanly', () => {
    const ctx = new Context()
    const registeredNodeViews = new Map<string, unknown>()
    const registeredCommands = new Map<string, unknown>()
    const registeredKeymaps = new Map<string, unknown>()

    const hostRegistry = {
      registerNodeView: (provider: { id: string }) => {
        registeredNodeViews.set(provider.id, provider)
        return () => {
          registeredNodeViews.delete(provider.id)
        }
      },
      registerCommand: (spec: { id: string }) => {
        registeredCommands.set(spec.id, spec)
        return () => {
          registeredCommands.delete(spec.id)
        }
      },
      registerKeymap: (spec: { key: string; commandId: string }) => {
        const key = `${spec.key}:${spec.commandId}`
        registeredKeymaps.set(key, spec)
        return () => {
          registeredKeymaps.delete(key)
        }
      }
    }

    const fork = ctx.plugin((childCtx) => {
      registerBuiltinNodeViewPlugins(childCtx, hostRegistry)
    })

    expect(registeredNodeViews.size).toBe(4)
    expect(registeredCommands.size).toBeGreaterThanOrEqual(7)
    expect(registeredKeymaps.size).toBeGreaterThanOrEqual(2)

    fork.dispose()
    expect(registeredNodeViews.size).toBe(0)
    expect(registeredCommands.size).toBe(0)
    expect(registeredKeymaps.size).toBe(0)
  })
})
