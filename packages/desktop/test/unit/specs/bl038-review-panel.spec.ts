import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import bus from '../../../src/renderer/src/bus'
import {
  formatAnnotationLineLabel,
  parseAnnotationKind,
  useReviewAnnotationsStore
} from '../../../src/renderer/src/store/reviewAnnotations'
import type {
  ReviewAnnotation,
  ReviewAnnotationDocumentRecord,
  ReviewPromptBuildResult
} from '../../../src/shared/types/reviewAnnotation'

const makeAnnotation = (overrides: Partial<ReviewAnnotation> = {}): ReviewAnnotation => ({
  id: 'ann-1',
  comment: '[修改] 请补充边界条件说明',
  status: 'open',
  anchorState: 'exact',
  anchor: {
    startLine: 12,
    endLine: 18,
    quote: 'const x = compute()'
  },
  lastKnownStartLine: 12,
  lastKnownEndLine: 18,
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
  ...overrides
})

describe('BL-038 Review Annotations UI (PR-W1-8)', () => {
  let loadMock: ReturnType<typeof vi.fn>
  let saveMock: ReturnType<typeof vi.fn>
  let reanchorMock: ReturnType<typeof vi.fn>
  let clearMock: ReturnType<typeof vi.fn>
  let buildPromptMock: ReturnType<typeof vi.fn>
  let clipboardWriteMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    setActivePinia(createPinia())
    loadMock = vi.fn(
      async(): Promise<ReviewAnnotationDocumentRecord | null> => ({
        version: 1,
        identity: 'dev:ino:1',
        realpathHash: 'hash-1',
        contentSha256: 'sha-1',
        annotations: [makeAnnotation()],
        updatedAt: 1700000000000
      })
    )
    saveMock = vi.fn(
      async(
        _pathname: string,
        annotations: ReviewAnnotation[]
      ): Promise<ReviewAnnotationDocumentRecord> => ({
        version: 1,
        identity: 'dev:ino:1',
        realpathHash: 'hash-1',
        contentSha256: 'sha-1',
        annotations,
        updatedAt: Date.now()
      })
    )
    reanchorMock = vi.fn(async() => null)
    clearMock = vi.fn(async() => true)
    buildPromptMock = vi.fn(
      async(annotations: ReviewAnnotation[]): Promise<ReviewPromptBuildResult> => ({
        prompt: `# Review Notes for docs/spec.md\n- L12-L18: ${annotations[0]?.comment ?? ''}`,
        includedCount: annotations.length,
        skippedResolvedCount: 0,
        orphanedCount: 0,
        format: 'markdown',
        language: 'zh-CN'
      })
    )
    clipboardWriteMock = vi.fn()

    vi.stubGlobal('window', {
      reviewAnnotations: {
        load: loadMock,
        save: saveMock,
        reanchor: reanchorMock,
        clear: clearMock,
        buildPrompt: buildPromptMock
      },
      electron: {
        clipboard: {
          writeText: clipboardWriteMock
        }
      },
      getSelection: () => ({ toString: () => '' })
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('loads annotations on document open and supports create, resolve, and delete via save', async() => {
    const store = useReviewAnnotationsStore()
    store.openPanel()
    await store.loadForDocument('/Users/demo/docs/spec.md', 'tab-1', '# Spec')

    expect(loadMock).toHaveBeenCalledWith('/Users/demo/docs/spec.md', '# Spec')
    expect(store.annotations).toHaveLength(1)
    expect(formatAnnotationLineLabel(store.annotations[0])).toBe('L12–L18')

    // Create new annotation
    const created = await store.createAnnotation({
      kind: 'question',
      body: '这里是否需要并发锁？',
      anchor: { startLine: 25, endLine: 28, quote: 'lock()' }
    })
    expect(created).not.toBeNull()
    expect(saveMock).toHaveBeenCalledTimes(1)
    const savedAfterCreate = saveMock.mock.calls[0][1] as ReviewAnnotation[]
    expect(savedAfterCreate).toHaveLength(2)
    expect(parseAnnotationKind(savedAfterCreate[1].comment)).toEqual({
      kind: 'question',
      body: '这里是否需要并发锁？'
    })

    // Resolve first annotation
    await store.toggleResolved('ann-1')
    expect(saveMock).toHaveBeenCalledTimes(2)
    const savedAfterResolve = saveMock.mock.calls[1][1] as ReviewAnnotation[]
    expect(savedAfterResolve[0].status).toBe('resolved')

    // Delete first annotation
    await store.deleteAnnotation('ann-1')
    expect(saveMock).toHaveBeenCalledTimes(3)
    const savedAfterDelete = saveMock.mock.calls[2][1] as ReviewAnnotation[]
    expect(savedAfterDelete.some((item) => item.id === 'ann-1')).toBe(false)
  })

  it('copies Review Prompt via buildPrompt without leaking local absolute paths', async() => {
    const store = useReviewAnnotationsStore()
    await store.loadForDocument('/Users/bulls/secret-workspace/docs/spec.md', 'tab-1', '# Spec')

    const result = await store.buildAndCopyPrompt()
    expect(buildPromptMock).toHaveBeenCalledTimes(1)
    expect(clipboardWriteMock).toHaveBeenCalledTimes(1)
    const copied = clipboardWriteMock.mock.calls[0][0] as string
    expect(result?.prompt).toBe(copied)
    expect(copied).toContain('docs/spec.md')
    expect(copied).not.toMatch(/\/Users\/|[A-Za-z]:\\/)
  })

  it('tracks orphaned annotations with lastKnown lines, clears state on tab switch, and registers commands', async() => {
    loadMock.mockResolvedValueOnce({
      version: 1,
      identity: 'dev:ino:1',
      realpathHash: 'hash-1',
      contentSha256: 'sha-1',
      annotations: [
        makeAnnotation({
          id: 'ann-orphan',
          anchorState: 'orphaned',
          lastKnownStartLine: 42,
          lastKnownEndLine: 45
        })
      ],
      updatedAt: 1700000000000
    })

    const store = useReviewAnnotationsStore()
    await store.loadForDocument('/tmp/doc-a.md', 'tab-a', '# A')
    expect(store.orphanedCount).toBe(1)
    expect(formatAnnotationLineLabel(store.annotations[0])).toBe('L42–L45')
    store.filter = 'orphaned'
    expect(store.filteredAnnotations).toHaveLength(1)

    // Jump emits navigate-document-line
    const navEvents: unknown[] = []
    const onNav = (payload: unknown): void => {
      navEvents.push(payload)
    }
    bus.on('navigate-document-line', onNav)
    store.jumpToAnnotation(store.annotations[0])
    bus.off('navigate-document-line', onNav)
    expect(navEvents).toEqual([
      { pathname: '/tmp/doc-a.md', documentId: 'tab-a', line: 42 }
    ])

    // Dynamic command registration
    const registered: string[] = []
    const onReg = (cmd: { id: string }): void => {
      registered.push(cmd.id)
    }
    bus.on('cmd::register-command', onReg)
    store.registerCommands({ togglePanel: 'Toggle', addAnnotation: 'Add' })
    bus.off('cmd::register-command', onReg)
    expect(registered).toEqual([
      'review-annotations.toggle-panel',
      'review-annotations.add-annotation'
    ])

    // Switching to an untitled tab clears previous document annotations immediately
    await store.loadForDocument(null, 'tab-untitled')
    expect(store.annotations).toEqual([])
    expect(store.activePathname).toBeNull()
  })

  it('enforces read-only overlay, semantic tokens, and zero AI chat/model selector/sparkle UI', async() => {
    const storePath = path.resolve(
      __dirname,
      '../../../src/renderer/src/store/reviewAnnotations.ts'
    )
    const panelPath = path.resolve(
      __dirname,
      '../../../src/renderer/src/components/reviewAnnotations/ReviewAnnotationPanel.vue'
    )
    const overlayPath = path.resolve(
      __dirname,
      '../../../src/renderer/src/components/reviewAnnotations/ReviewAnnotationOverlay.vue'
    )

    const [storeSrc, panelSrc, overlaySrc] = await Promise.all([
      fs.readFile(storePath, 'utf8'),
      fs.readFile(panelPath, 'utf8'),
      fs.readFile(overlayPath, 'utf8')
    ])

    expect(overlaySrc).toContain('pointer-events: none')
    expect(panelSrc).toContain('--color-accent-solid')
    expect(panelSrc).toContain('--color-info-soft')
    expect(panelSrc).toContain('--color-danger-soft')
    expect(panelSrc).toContain('--color-warning-soft')
    expect(panelSrc).toContain('--surface-chrome')
    expect(panelSrc).toContain('tabular-nums')

    for (const content of [storeSrc, panelSrc, overlaySrc]) {
      expect(content).not.toMatch(/modelSelector|model-selector|chatStream|chat-input|sendToAi|sparkle/i)
    }
  })
})
