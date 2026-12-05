import { describe, expect, it, vi } from 'vitest'

import {
  buildDiffDisplayEntries,
  computeLineDiff
} from '@/services/diff/lineDiffEngine'
import { DiffWorkerClient } from '@/services/diff/diffWorkerClient'

describe('M2 Slice 2: fast-diff line pre-hashing engine and Web Worker client', () => {
  it('computes line diffs, inline word highlights, and copyable removed hunks', () => {
    const oldText = [
      '# Title',
      'keep one',
      '下载旧版安装包并解压。',
      'keep two',
      'removed tail'
    ].join('\n')
    const newText = [
      '# Title',
      'keep one',
      '下载 Inkiva v0.8.0 安装包，支持自动更新。',
      'keep two'
    ].join('\n')

    const result = computeLineDiff(oldText, newText)

    expect(result.removedLines).toBe(2)
    expect(result.addedLines).toBe(1)
    expect(result.hunks).toHaveLength(2)
    expect(result.hunks[0]?.removedText).toBe('下载旧版安装包并解压。')
    expect(result.hunks[0]?.addedText).toBe('下载 Inkiva v0.8.0 安装包，支持自动更新。')
    expect(result.hunks[1]?.removedText).toBe('removed tail')

    const delRow = result.rows.find((r) => r.type === 'del' && r.oldLineNumber === 3)
    const addRow = result.rows.find((r) => r.type === 'add' && r.newLineNumber === 3)
    expect(delRow?.inlineParts?.some((p) => p.changed)).toBe(true)
    expect(addRow?.inlineParts?.some((p) => p.changed)).toBe(true)
  })

  it('collapses long unchanged context runs in changes-only mode and expands on request', () => {
    const lines = Array.from({ length: 30 }, (_, idx) => `line ${idx + 1}`)
    const modified = [...lines]
    modified[20] = 'line 21 updated'

    const result = computeLineDiff(lines.join('\n'), modified.join('\n'))
    const collapsed = buildDiffDisplayEntries(result, {
      onlyChanged: true,
      contextLines: 2
    })

    const collapsedNode = collapsed.find((entry) => entry.kind === 'collapsed')
    expect(collapsedNode).toBeTruthy()
    expect(collapsedNode?.kind === 'collapsed' ? collapsedNode.hiddenCount : 0).toBe(18)

    if (collapsedNode?.kind !== 'collapsed') throw new Error('expected collapsed range')
    const allCollapsedIds = new Set(
      collapsed
        .filter((entry): entry is Extract<typeof entry, { kind: 'collapsed' }> => entry.kind === 'collapsed')
        .map((entry) => entry.id)
    )
    const expanded = buildDiffDisplayEntries(result, {
      onlyChanged: true,
      contextLines: 2,
      expandedCollapsedIds: allCollapsedIds
    })
    expect(expanded.some((entry) => entry.kind === 'collapsed')).toBe(false)
    expect(expanded.length).toBe(31)
  })

  it('handles 50K-line documents quickly via line pre-hashing without losing accuracy', () => {
    const lines = Array.from({ length: 50_000 }, (_, idx) => `Paragraph row ${idx} benchmark content`)
    const updated = [...lines]
    updated[12_345] = 'Paragraph row 12345 modified by user'
    updated.splice(40_000, 0, 'Inserted extra line')

    const start = performance.now()
    const result = computeLineDiff(lines.join('\n'), updated.join('\n'))
    const elapsedMs = performance.now() - start

    expect(result.addedLines).toBe(2)
    expect(result.removedLines).toBe(1)
    expect(elapsedMs).toBeLessThan(1_000)
  })

  it('offloads diff computation to the Web Worker and ignores superseded stale responses', async() => {
    const listeners = new Map<string, (event: { data: { requestId: number; result?: unknown } }) => void>()
    const posted: Array<{ requestId: number; oldText: string; newText: string }> = []
    const terminate = vi.fn()

    const client = new DiffWorkerClient(() => ({
      postMessage: (msg) => {
        posted.push(msg as { requestId: number; oldText: string; newText: string })
      },
      terminate,
      addEventListener: (event, listener) => {
        listeners.set(event, listener as (event: { data: { requestId: number; result?: unknown } }) => void)
      },
      removeEventListener: vi.fn()
    }))

    const first = client.compute('a', 'b')
    const second = client.compute('x', 'y')

    expect(posted).toHaveLength(2)
    expect(posted[1]?.requestId).toBeGreaterThan(posted[0]!.requestId)

    const onMessage = listeners.get('message')
    onMessage?.({
      data: {
        requestId: posted[0]!.requestId,
        result: computeLineDiff('a', 'b')
      }
    })
    onMessage?.({
      data: {
        requestId: posted[1]!.requestId,
        result: computeLineDiff('x', 'y')
      }
    })

    await expect(first).resolves.toBeNull()
    const latest = await second
    expect(latest?.addedLines).toBe(1)
    expect(latest?.removedLines).toBe(1)

    client.dispose()
    expect(terminate).toHaveBeenCalledTimes(1)
  })
})
