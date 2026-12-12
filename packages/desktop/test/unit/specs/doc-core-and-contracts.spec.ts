import { describe, expect, it, vi } from 'vitest'
import {
  buildContextBundle,
  estimateTokensHeuristic,
  formatPathLineRef,
  parseOutlineWithLines
} from '@inkiva/doc-core'
import {
  MAX_WORKSPACE_FILE_BYTES,
  assertRelativePathWithinRoot,
  createCapabilityBridge,
  createContentPipelineRegistry,
  createContributionRegistry,
  createDocumentEventBus,
  createDocumentReadPort,
  createSidecarMetadataPort
} from '@/services/contracts'

describe('@inkiva/doc-core & 6 minimal extension contracts', () => {
  it('consumes @inkiva/doc-core via workspace alias in desktop unit tests', () => {
    const md = '# Title\n\n## Section\nHello world'
    const outline = parseOutlineWithLines(md)
    expect(outline).toHaveLength(2)
    expect(formatPathLineRef('docs/spec.md', 3, 4)).toBe('docs/spec.md:L3-L4')
    expect(estimateTokensHeuristic(md).tokens).toBeGreaterThan(0)
    const bundle = buildContextBundle([{ relativePath: 'docs/spec.md', content: md }])
    expect(bundle.totalTokens).toBeGreaterThan(0)
    expect(bundle.output).toContain('<file path="docs/spec.md"')
  })

  it('DocumentReadPort delegates read-only queries and revealLine', () => {
    const revealLine = vi.fn()
    const port = createDocumentReadPort({
      getActiveDocumentId: () => 'doc-1',
      getFilePath: () => '/repo/docs/spec.md',
      getRelativePath: () => 'docs/spec.md',
      getMode: () => 'wysiwyg',
      isReadOnly: () => true,
      getMarkdown: () => '# Spec',
      getSelectionText: () => 'Spec',
      getSelectionLineRange: () => ({ startLine: 1, endLine: 1 }),
      getOutline: () => parseOutlineWithLines('# Spec'),
      revealLine
    })

    expect(port.getActiveDocumentId()).toBe('doc-1')
    expect(port.isReadOnly()).toBe(true)
    expect(port.getOutline()[0]?.title).toBe('Spec')
    port.revealLine(12, 4)
    expect(revealLine).toHaveBeenCalledWith(12, 4)
  })

  it('DocumentEventBus returns disposers, enforces >=300ms debounce, and cleans up on dispose', () => {
    vi.useFakeTimers()
    const bus = createDocumentEventBus()
    const opened = vi.fn()
    const changed = vi.fn()

    const offOpened = bus.on('doc:opened', opened)
    bus.on('doc:changed-debounced', changed)

    bus.emit('doc:opened', { documentId: 'doc-1', pathname: '/a.md' })
    expect(opened).toHaveBeenCalledTimes(1)

    offOpened()
    bus.emit('doc:opened', { documentId: 'doc-1', pathname: '/a.md' })
    expect(opened).toHaveBeenCalledTimes(1)

    // Passing <300ms is clamped to 300ms
    bus.scheduleChanged({ documentId: 'doc-1', pathname: '/a.md', revision: 1 }, 50)
    vi.advanceTimersByTime(250)
    expect(changed).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60)
    expect(changed).toHaveBeenCalledTimes(1)

    bus.scheduleChanged({ documentId: 'doc-1', pathname: '/a.md', revision: 2 }, 300)
    bus.dispose()
    vi.advanceTimersByTime(500)
    expect(changed).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })

  it('ContentPipelineRegistry orders paste preprocessors by priority and supports disposal', () => {
    const registry = createContentPipelineRegistry()
    const offLow = registry.registerPastePreprocessor({
      id: 'second',
      priority: 20,
      process: (ctx) => ({
        transformed: `${ctx.rawText}-b`,
        changed: true,
        appliedRules: ['rule-b']
      })
    })
    registry.registerPastePreprocessor({
      id: 'first',
      priority: 10,
      process: (ctx) => ({
        transformed: `${ctx.rawText}-a`,
        changed: true,
        appliedRules: ['rule-a']
      })
    })

    const res1 = registry.runPastePreprocessors({ rawText: 'x', mode: 'wysiwyg' })
    expect(res1).toEqual({
      transformed: 'x-a-b',
      changed: true,
      appliedRules: ['rule-a', 'rule-b']
    })

    offLow()
    const res2 = registry.runPastePreprocessors({ rawText: 'x', mode: 'wysiwyg' })
    expect(res2.transformed).toBe('x-a')
  })

  it('ContributionRegistry sorts status bar slots by priority and notifies listeners', () => {
    const registry = createContributionRegistry()
    const onChange = vi.fn()
    const offChange = registry.onChange(onChange)

    const offSlot = registry.registerStatusBarSlot({
      id: 'tokens',
      alignment: 'right',
      priority: 20,
      getLabel: () => '~1.2k tok'
    })
    registry.registerStatusBarSlot({
      id: 'readonly',
      alignment: 'right',
      priority: 10,
      getLabel: () => 'Read-Only'
    })

    expect(registry.listStatusBarSlots('right').map((s) => s.id)).toEqual(['readonly', 'tokens'])
    expect(onChange).toHaveBeenCalledTimes(2)

    offSlot()
    expect(registry.listStatusBarSlots('right').map((s) => s.id)).toEqual(['readonly'])
    offChange()
  })

  it('CapabilityBridge validates relative paths against traversal, absolutes, and file size cap', async() => {
    expect(assertRelativePathWithinRoot('/repo', 'docs\\sub\\a.md')).toBe('docs/sub/a.md')
    expect(() => assertRelativePathWithinRoot('/repo', '../secret.md')).toThrow(/traversal/i)
    expect(() => assertRelativePathWithinRoot('/repo', '/etc/passwd')).toThrow(/Absolute/i)
    expect(() => assertRelativePathWithinRoot('/repo', 'C:\\secret.md')).toThrow(/Absolute/i)
    expect(() => assertRelativePathWithinRoot('/repo', 'bad\0.md')).toThrow(/Invalid/i)

    const readMock = vi.fn(async(p: string) => ({ relativePath: p, content: 'ok' }))
    const bridge = createCapabilityBridge({
      getWorkspaceRoot: async() => '/repo',
      listWorkspaceMarkdownFiles: async() => [
        { relativePath: 'ok.md', sizeBytes: 100, mtimeMs: 1 },
        { relativePath: 'neg.md', sizeBytes: -1, mtimeMs: 1 },
        { relativePath: 'nan.md', sizeBytes: Number.NaN, mtimeMs: 1 },
        { relativePath: 'inf.md', sizeBytes: Number.POSITIVE_INFINITY, mtimeMs: 1 },
        { relativePath: 'huge.md', sizeBytes: MAX_WORKSPACE_FILE_BYTES + 1, mtimeMs: 1 }
      ],
      readWorkspaceFile: readMock
    })

    const files = await bridge.listWorkspaceMarkdownFiles()
    expect(files.map((f) => f.relativePath)).toEqual(['ok.md'])
    await expect(bridge.readWorkspaceFile('../escape.md')).rejects.toThrow(/traversal/i)
    await expect(bridge.readWorkspaceFile('a/./b.md')).rejects.toThrow(/traversal/i)
    await expect(bridge.readWorkspaceFile('docs/ok.md')).resolves.toEqual({
      relativePath: 'docs/ok.md',
      content: 'ok'
    })

    // CJK 3-byte UTF-8 expansion: character length < MAX_WORKSPACE_FILE_BYTES, UTF-8 byte length > MAX_WORKSPACE_FILE_BYTES
    const oversizedUtf8 = '中'.repeat(Math.floor(MAX_WORKSPACE_FILE_BYTES / 3) + 10)
    readMock.mockResolvedValueOnce({ relativePath: 'docs/cjk-huge.md', content: oversizedUtf8 })
    await expect(bridge.readWorkspaceFile('docs/cjk-huge.md')).rejects.toThrow(/exceeds/i)
  })

  it('SidecarMetadataPort scopes operations to its namespace', async() => {
    const save = vi.fn(async() => {})
    const port = createSidecarMetadataPort<{ count: number }>('review-annotations-v1', {
      load: async() => null,
      save,
      clear: async() => {},
      rekey: async() => {}
    })

    await port.save('/repo/doc.md', { count: 1 })
    expect(save).toHaveBeenCalledWith('review-annotations-v1', '/repo/doc.md', { count: 1 })
  })
})
