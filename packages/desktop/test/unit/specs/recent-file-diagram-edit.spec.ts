import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { attachInkivayaDiagramTools } from '@/editor/inkivayaDiagramTools'
import { attachInkivayaCodeHighlight } from '@/editor/inkivayaCodeHighlight'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'

const DOC_A = [
  '# Doc A',
  '',
  '```mermaid',
  'flowchart TD',
  '  A[Start] --> B[End]',
  '```',
  '',
  'Tail A'
].join('\n')

const DOC_B = [
  '# Doc B (recent)',
  '',
  '```mermaid',
  'flowchart TD',
  '  X[Recent] --> Y[Done]',
  '```',
  '',
  'Tail B'
].join('\n')

const DOC_C = '# Doc C\n\nPlain text only.\n'

const fakeSvg = (label: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" data-label="${label}"><rect width="200" height="100"/></svg>`

async function flushMilestones(container: HTMLElement) {
  await Promise.resolve()
  container.dataset.editorEditableAt = '200'
  await new Promise((resolve) => setTimeout(resolve, 40))
}

describe('recent file diagram click-to-edit lifecycle', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('S1: Tab A (mermaid NOT editing) -> detach -> attachTab(Tab B recent with mermaid) -> click preview enters edit mode', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    container.dataset.editorOpenStartAt = '100'
    document.body.appendChild(container)

    const host = new InkivayaHostAdapter()
    host.mount(container, DOC_A, { readOnly: false })

    const onRequestFocusBlock = vi.fn((idx: number) => {
      host.getInkivayaEditor()?.focusCodeBlockBody(idx)
    })
    const diag = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      isReadOnly: () => false,
      renderMermaid: async(code) => fakeSvg(code.includes('Start') ? 'A' : 'B'),
      onRequestFocusBlock
    })
    const hl = attachInkivayaCodeHighlight({
      container,
      isReadOnly: () => false,
      onExitDiagramEdit: (el) => diag.exitEditMode?.(el)
    })

    await flushMilestones(container)
    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })

    container.dataset.editorOpenStartAt = '300'
    delete container.dataset.editorEditableAt
    const coldA = host.detachTab('tab-a')
    diag.resetEditState?.()
    host.attachTab('tab-b', DOC_B)
    diag.refresh()
    hl.refresh()
    await flushMilestones(container)
    await vi.waitFor(() => {
      const svg = container.querySelector('.mu-diagram-preview svg')
      expect(svg?.getAttribute('data-label')).toBe('B')
    })

    const blockB = container.querySelector('.mu-fenced-code[data-code-lang="mermaid"]') as HTMLElement
    const previewB = blockB.querySelector('.mu-diagram-preview') as HTMLElement
    previewB.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await new Promise((resolve) => setTimeout(resolve, 260))
    expect(blockB.classList.contains('mu-diagram-editing')).toBe(true)
    expect(onRequestFocusBlock).toHaveBeenCalledWith(2)

    coldA.dispose()
    hl.dispose()
    diag.dispose()
    host.destroy()
  })

  it('S2: Tab A (mermaid EDITING) -> tab switch to Tab B (recent with mermaid) starts preview-only and accepts click-to-edit', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    container.dataset.editorOpenStartAt = '100'
    document.body.appendChild(container)

    const host = new InkivayaHostAdapter()
    host.mount(container, DOC_A, { readOnly: false })

    const onRequestFocusBlock = vi.fn((idx: number) => {
      host.getInkivayaEditor()?.focusCodeBlockBody(idx)
    })
    const diag = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      isReadOnly: () => false,
      renderMermaid: async(code) => fakeSvg(code.includes('Start') ? 'A' : 'B'),
      onRequestFocusBlock
    })
    const hl = attachInkivayaCodeHighlight({
      container,
      isReadOnly: () => false,
      onExitDiagramEdit: (el) => diag.exitEditMode?.(el)
    })

    await flushMilestones(container)
    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })

    const blockA = container.querySelector('.mu-fenced-code[data-code-lang="mermaid"]') as HTMLElement
    const previewA = blockA.querySelector('.mu-diagram-preview') as HTMLElement
    previewA.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await new Promise((resolve) => setTimeout(resolve, 260))
    expect(blockA.classList.contains('mu-diagram-editing')).toBe(true)

    container.dataset.editorOpenStartAt = '300'
    delete container.dataset.editorEditableAt
    diag.resetEditState?.()
    const coldA = host.detachTab('tab-a')
    host.attachTab('tab-b', DOC_B)
    diag.refresh()
    hl.refresh()
    await flushMilestones(container)
    await vi.waitFor(() => {
      const svg = container.querySelector('.mu-diagram-preview svg')
      expect(svg?.getAttribute('data-label')).toBe('B')
    })

    const blockB = container.querySelector('.mu-fenced-code[data-code-lang="mermaid"]') as HTMLElement
    expect(blockB.classList.contains('mu-diagram-editing')).toBe(false)
    expect(blockB.classList.contains('mu-diagram-preview-only')).toBe(true)

    const previewB = blockB.querySelector('.mu-diagram-preview') as HTMLElement
    onRequestFocusBlock.mockClear()
    previewB.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await new Promise((resolve) => setTimeout(resolve, 260))
    expect(blockB.classList.contains('mu-diagram-editing')).toBe(true)
    expect(onRequestFocusBlock).toHaveBeenCalledWith(2)

    coldA.dispose()
    hl.dispose()
    diag.dispose()
    host.destroy()
  })

  it('S3: Tab A (mermaid) -> Tab C plain -> attachTab(Tab A cold) -> click preview enters edit mode', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    container.dataset.editorOpenStartAt = '100'
    document.body.appendChild(container)

    const host = new InkivayaHostAdapter()
    host.mount(container, DOC_A, { readOnly: false })

    const onRequestFocusBlock = vi.fn((idx: number) => {
      host.getInkivayaEditor()?.focusCodeBlockBody(idx)
    })
    const diag = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      isReadOnly: () => false,
      renderMermaid: async(code) => fakeSvg(code.includes('Start') ? 'A' : 'B'),
      onRequestFocusBlock
    })

    await flushMilestones(container)
    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })

    diag.resetEditState?.()
    const coldA = host.detachTab('tab-a')
    host.attachTab('tab-c', DOC_C)
    diag.refresh()
    await new Promise((resolve) => setTimeout(resolve, 30))

    diag.resetEditState?.()
    host.detachTab('tab-c').dispose()
    host.attachTab('tab-a', coldA)
    diag.refresh()
    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })

    const blockA2 = container.querySelector('.mu-fenced-code[data-code-lang="mermaid"]') as HTMLElement
    const previewA2 = blockA2.querySelector('.mu-diagram-preview') as HTMLElement
    previewA2.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await new Promise((resolve) => setTimeout(resolve, 260))
    expect(blockA2.classList.contains('mu-diagram-editing')).toBe(true)
    expect(onRequestFocusBlock).toHaveBeenCalledWith(2)

    diag.dispose()
    host.destroy()
  })

  it('S4: Tab B opened fresh while editorEditableAt pending -> click after milestone enters edit mode', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    container.dataset.editorOpenStartAt = '100'
    document.body.appendChild(container)

    const host = new InkivayaHostAdapter()
    host.mount(container, DOC_B, { readOnly: false })

    const onRequestFocusBlock = vi.fn((idx: number) => {
      host.getInkivayaEditor()?.focusCodeBlockBody(idx)
    })
    const diag = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      isReadOnly: () => false,
      renderMermaid: async() => fakeSvg('B'),
      onRequestFocusBlock
    })

    await flushMilestones(container)
    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })
    const blockB = container.querySelector('.mu-fenced-code[data-code-lang="mermaid"]') as HTMLElement
    const previewB = blockB.querySelector('.mu-diagram-preview') as HTMLElement
    previewB.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await new Promise((resolve) => setTimeout(resolve, 260))
    expect(blockB.classList.contains('mu-diagram-editing')).toBe(true)
    expect(onRequestFocusBlock).toHaveBeenCalledWith(2)

    diag.dispose()
    host.destroy()
  })

  it('S5: svgCache warm hit during switch -> clean preview-only and click enters edit mode', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)

    const host = new InkivayaHostAdapter()
    host.mount(container, DOC_B, { readOnly: false })

    const onRequestFocusBlock = vi.fn((idx: number) => {
      host.getInkivayaEditor()?.focusCodeBlockBody(idx)
    })
    const diag = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      isReadOnly: () => false,
      renderMermaid: async() => fakeSvg('B'),
      onRequestFocusBlock
    })

    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })
    diag.resetEditState?.()
    const cold = host.detachTab('tab-1')
    cold.dispose()
    container.dataset.editorOpenStartAt = '300'
    delete container.dataset.editorEditableAt
    host.attachTab('tab-2', DOC_B)
    diag.refresh()
    await flushMilestones(container)
    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })
    const blockB = container.querySelector('.mu-fenced-code[data-code-lang="mermaid"]') as HTMLElement
    expect(blockB.classList.contains('mu-diagram-editing')).toBe(false)
    expect(blockB.classList.contains('mu-diagram-preview-only')).toBe(true)
    const previewB = blockB.querySelector('.mu-diagram-preview') as HTMLElement
    previewB.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await new Promise((resolve) => setTimeout(resolve, 260))
    expect(blockB.classList.contains('mu-diagram-editing')).toBe(true)
    expect(onRequestFocusBlock).toHaveBeenCalledWith(2)

    diag.dispose()
    host.destroy()
  })

  it('S6: Tab A (mermaid EDITING) -> Tab C plain -> attachTab(Tab A cold) starts preview-only', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)

    const host = new InkivayaHostAdapter()
    host.mount(container, DOC_A, { readOnly: false })

    const onRequestFocusBlock = vi.fn((idx: number) => {
      host.getInkivayaEditor()?.focusCodeBlockBody(idx)
    })
    const diag = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      isReadOnly: () => false,
      renderMermaid: async(code) => fakeSvg(code.includes('Start') ? 'A' : 'B'),
      onRequestFocusBlock
    })

    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })
    const blockA = container.querySelector('.mu-fenced-code[data-code-lang="mermaid"]') as HTMLElement
    diag.enterEditMode?.(blockA)
    expect(blockA.classList.contains('mu-diagram-editing')).toBe(true)

    diag.resetEditState?.()
    const coldA = host.detachTab('tab-a')
    host.attachTab('tab-c', DOC_C)
    diag.refresh()
    await new Promise((resolve) => setTimeout(resolve, 30))
    diag.resetEditState?.()
    const coldC = host.detachTab('tab-c')
    coldC.dispose()
    host.attachTab('tab-a', coldA)
    diag.refresh()
    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })
    const blockA2 = container.querySelector('.mu-fenced-code[data-code-lang="mermaid"]') as HTMLElement
    expect(blockA2.classList.contains('mu-diagram-editing')).toBe(false)
    expect(blockA2.classList.contains('mu-diagram-preview-only')).toBe(true)

    diag.dispose()
    host.destroy()
  })

  it('S7: cancels pending 220ms click-to-edit timer when switching tabs so recycled block in Tab B stays preview-only', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)

    const host = new InkivayaHostAdapter()
    host.mount(container, DOC_A, { readOnly: false })

    const onRequestFocusBlock = vi.fn()
    const diag = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      isReadOnly: () => false,
      renderMermaid: async(code) => fakeSvg(code.includes('Start') ? 'A' : 'B'),
      onRequestFocusBlock
    })

    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })

    // Click in Tab A starts 220ms timer, then immediately switch to Tab B before timer fires
    const previewA = container.querySelector('.mu-diagram-preview') as HTMLElement
    previewA.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))

    diag.resetEditState?.()
    const coldA = host.detachTab('tab-a')
    host.attachTab('tab-b', DOC_B)
    diag.refresh()

    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-preview svg')?.getAttribute('data-label')).toBe('B')
    })
    await new Promise((resolve) => setTimeout(resolve, 260))

    const blockB = container.querySelector('.mu-fenced-code[data-code-lang="mermaid"]') as HTMLElement
    expect(blockB.classList.contains('mu-diagram-editing')).toBe(false)
    expect(blockB.classList.contains('mu-diagram-preview-only')).toBe(true)
    expect(onRequestFocusBlock).not.toHaveBeenCalled()

    coldA.dispose()
    diag.dispose()
    host.destroy()
  })

  it('S8: editor.vue resets diagram edit state during switchingTab before detach/attach', () => {
    const editorVuePath = path.resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )
    const content = fs.readFileSync(editorVuePath, 'utf8')
    expect(content).toContain('inkivayaDiagramTools?.resetEditState?.()')
  })

  it('S9: editor.vue resets diagram edit state in same-tab reload/content-replace branch before applyHostMarkdown/runHostSetContent', () => {
    const editorVuePath = path.resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )
    const content = fs.readFileSync(editorVuePath, 'utf8')
    const branchMarker = 'if (!(isHostSourceModeHandoff && sourceEdited === false) && typeof newMarkdown === \'string\') {'
    const branchStart = content.indexOf(branchMarker)
    expect(branchStart).toBeGreaterThan(-1)
    const branchEnd = content.indexOf('if (isHostSourceModeHandoff) {', branchStart)
    expect(branchEnd).toBeGreaterThan(branchStart)
    const branchBody = content.slice(branchStart, branchEnd)
    const resetIdx = branchBody.indexOf('inkivayaDiagramTools?.resetEditState?.()')
    const applyIdx = branchBody.search(/applyHostMarkdown\(\s*host,\s*null,\s*newMarkdown\b/)
    const setContentIdx = branchBody.indexOf('runHostSetContent(host, null, newMarkdown)')
    expect(resetIdx).toBeGreaterThan(-1)
    expect(applyIdx).toBeGreaterThan(-1)
    expect(resetIdx).toBeLessThan(applyIdx)
    expect(resetIdx).toBeLessThan(setContentIdx)
  })
})
