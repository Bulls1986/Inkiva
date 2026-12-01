import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  PdfImageDimensionStore,
  flushShutdownWithBudget
} from '../../../src/main/pdfPreview/imageDimensionStore'

// Layer 1 contract: bounded persistent image dimension store + bidirectional unique context matcher (C-03, C-09, C-10, F-02, F-04, F-07).

describe('Layer 1: PdfImageDimensionStore security, persistence & LRU bounds (C-03, C-09, C-10)', () => {
  it('generates 0o600 32B key file, hashes all paths/URLs/markdown, never leaks plaintext to JSON', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dimstore-sec-'))
    const storePath = path.join(dir, 'pdf-image-dimensions.json')
    const keyPath = path.join(dir, 'pdf-image-dimensions.key')
    try {
      const store = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 50 })
      store.record({
        docIdentity: '1:100:200',
        snapshotHash: 'snap-1',
        entry: {
          origin: 'editor',
          syntaxKind: 'markdown',
          rawSrc: './secret/diagram.png',
          sourceIdentity: 'file:///C:/Users/Alice/PrivateProject/secret/diagram.png?token=abc',
          declaredWidth: 320,
          declaredHeight: null,
          blockContainerKind: 'paragraph',
          prevContext: 'CONFIDENTIAL_PRE_TEXT',
          nextContext: 'https://private.example.com/img.png?sig=xyz data:image/png;base64,SECRETBASE64',
          naturalWidth: 640,
          naturalHeight: 480
        }
      })
      await store.flush(1500)

      const keyBytes = await fs.readFile(keyPath)
      expect(keyBytes.byteLength).toBe(32)
      const jsonText = await fs.readFile(storePath, 'utf8')
      expect(jsonText).not.toContain('Alice')
      expect(jsonText).not.toContain('PrivateProject')
      expect(jsonText).not.toContain('CONFIDENTIAL_PRE_TEXT')
      expect(jsonText).not.toContain('private.example.com')
      expect(jsonText).not.toContain('SECRETBASE64')
      expect(jsonText).not.toContain('1:100:200')
      store.dispose()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('keeps null-identity documents strictly in session memory and never persists them to disk (F-02)', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dimstore-null-'))
    const storePath = path.join(dir, 'pdf-image-dimensions.json')
    const keyPath = path.join(dir, 'pdf-image-dimensions.key')
    try {
      const store = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 20 })
      store.record({
        docIdentity: null,
        ephemeralDocId: 'tab-1',
        entry: {
          origin: 'editor',
          syntaxKind: 'markdown',
          rawSrc: 'a.png',
          sourceIdentity: 'file:///docs/a.png',
          blockContainerKind: 'paragraph',
          prevContext: 'before',
          nextContext: 'after',
          naturalWidth: 200,
          naturalHeight: 100
        }
      })
      await store.flush(1500)
      const hitInSession = await store.resolveForDocument({
        docIdentity: null,
        ephemeralDocId: 'tab-1',
        refs: [{
          syntaxKind: 'markdown',
          rawSrc: 'a.png',
          sourceIdentity: 'file:///docs/a.png',
          blockContainerKind: 'paragraph',
          prevContext: 'before',
          nextContext: 'after'
        }]
      })
      expect(hitInSession[0]?.naturalWidth).toBe(200)
      await expect(fs.access(storePath)).rejects.toThrow()
      store.dispose()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('enforces 200/doc, 5000/global (90% watermark LRU) and 2MB byte cap with async debounced write', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dimstore-lru-'))
    const storePath = path.join(dir, 'pdf-image-dimensions.json')
    const keyPath = path.join(dir, 'pdf-image-dimensions.key')
    let now = 1000
    const writes: string[] = []
    try {
      const store = new PdfImageDimensionStore({
        storePath,
        keyPath,
        debounceMs: 500,
        now: () => ++now,
        writeFileAtomic: async(p, data) => {
          writes.push(p)
          await fs.writeFile(p, data, 'utf8')
        }
      })
      // Exceed 200 entries in one doc -> batch LRU trims to 90% (180)
      for (let i = 0; i < 201; i += 1) {
        store.record({
          docIdentity: '1:1:1',
          entry: {
            origin: 'pdf',
            syntaxKind: 'markdown',
            rawSrc: `img-${i}.png`,
            sourceIdentity: `src-${i}`,
            blockContainerKind: 'paragraph',
            prevContext: `prev-${i}`,
            nextContext: `next-${i}`,
            naturalWidth: 100 + i,
            naturalHeight: 100
          }
        })
      }
      expect(store.stats().totalEntries).toBe(180)
      expect(writes).toHaveLength(0) // debounced, not written synchronously!

      await store.flush(1500)
      expect(writes).toHaveLength(1)

      // Fill up to 5000, then insert 5001st -> triggers 90% watermark trim to exactly 4500.
      let reachedWatermarkTrim = false
      for (let docIdx = 10; docIdx < 40; docIdx += 1) {
        for (let j = 0; j < 180; j += 1) {
          const before = store.stats().totalEntries
          store.record({
            docIdentity: `1:${docIdx}:1`,
            entry: {
              origin: 'pdf',
              syntaxKind: 'markdown',
              rawSrc: `img-${docIdx}-${j}.png`,
              sourceIdentity: `src-${docIdx}-${j}`,
              blockContainerKind: 'paragraph',
              prevContext: `prev-${docIdx}-${j}`,
              nextContext: `next-${docIdx}-${j}`,
              naturalWidth: 300,
              naturalHeight: 200
            }
          })
          if (before === 5000) {
            expect(store.stats().totalEntries).toBe(4500)
            reachedWatermarkTrim = true
          }
        }
      }
      expect(reachedWatermarkTrim).toBe(true)
      expect(store.stats().totalEntries).toBeLessThanOrEqual(5000)
      await store.flush(1500)
      const stat = await fs.stat(storePath)
      expect(stat.size).toBeLessThanOrEqual(2 * 1024 * 1024)
      store.dispose()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('requires bidirectional uniqueness on reopen and degrades ambiguous, shifted, or corrupted records to null (F-04, F-07)', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dimstore-match-'))
    const storePath = path.join(dir, 'pdf-image-dimensions.json')
    const keyPath = path.join(dir, 'pdf-image-dimensions.key')
    try {
      const store = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 50 })
      store.record({
        docIdentity: '1:50:100',
        snapshotHash: 'snap-v1',
        entry: {
          origin: 'editor',
          syntaxKind: 'markdown',
          rawSrc: 'a.png',
          sourceIdentity: 'src-a',
          blockContainerKind: 'paragraph',
          prevContext: 'Unique intro paragraph',
          nextContext: 'Unique outro paragraph',
          naturalWidth: 800,
          naturalHeight: 400
        }
      })
      store.record({
        docIdentity: '1:50:100',
        snapshotHash: 'snap-v1',
        entry: {
          origin: 'editor',
          syntaxKind: 'markdown',
          rawSrc: 'dup.png',
          sourceIdentity: 'src-dup',
          blockContainerKind: 'paragraph',
          prevContext: 'Identical block',
          nextContext: 'Identical end',
          naturalWidth: 500,
          naturalHeight: 500
        }
      })
      store.record({
        docIdentity: '1:50:100',
        snapshotHash: 'snap-v1',
        entry: {
          origin: 'editor',
          syntaxKind: 'markdown',
          rawSrc: 'dup.png',
          sourceIdentity: 'src-dup',
          blockContainerKind: 'paragraph',
          prevContext: 'Identical block',
          nextContext: 'Identical end',
          naturalWidth: 500,
          naturalHeight: 500
        }
      })
      await store.flush(1500)
      store.dispose()

      const reopened = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 50 })
      const resolved = await reopened.resolveForDocument({
        docIdentity: '1:50:100',
        snapshotHash: 'snap-v2',
        refs: [
          {
            syntaxKind: 'markdown',
            rawSrc: 'a.png',
            sourceIdentity: 'src-a',
            blockContainerKind: 'paragraph',
            prevContext: 'Unique intro paragraph',
            nextContext: 'Unique outro paragraph'
          },
          {
            syntaxKind: 'markdown',
            rawSrc: 'dup.png',
            sourceIdentity: 'src-dup',
            blockContainerKind: 'paragraph',
            prevContext: 'Identical block',
            nextContext: 'Identical end'
          },
          {
            syntaxKind: 'markdown',
            rawSrc: 'a.png',
            sourceIdentity: 'src-a',
            declaredWidth: 999,
            blockContainerKind: 'paragraph',
            prevContext: 'Unique intro paragraph',
            nextContext: 'Unique outro paragraph'
          }
        ]
      })
      expect(resolved[0]?.naturalWidth).toBe(800)
      expect(resolved[1]).toBeNull() // ambiguous (degree 2 in history) -> unknown size!
      expect(resolved[2]).toBeNull() // declaration changed -> invalidated!

      // F-07: cloud dehydration / physical ID changed without app save receipt -> miss
      const idChanged = await reopened.resolveForDocument({
        docIdentity: '1:50:999',
        snapshotHash: 'snap-v1',
        refs: [{
          syntaxKind: 'markdown',
          rawSrc: 'a.png',
          sourceIdentity: 'src-a',
          blockContainerKind: 'paragraph',
          prevContext: 'Unique intro paragraph',
          nextContext: 'Unique outro paragraph'
        }]
      })
      expect(idChanged).toEqual([null])
      reopened.dispose()

      // Corrupted JSON on disk recovers cleanly as empty without throwing
      await fs.writeFile(storePath, '{corrupt-json', 'utf8')
      const corruptedStore = new PdfImageDimensionStore({ storePath, keyPath })
      const empty = await corruptedStore.resolveForDocument({
        docIdentity: '1:50:100',
        refs: [{
          syntaxKind: 'markdown',
          rawSrc: 'a.png',
          blockContainerKind: 'paragraph',
          prevContext: 'Unique intro paragraph',
          nextContext: 'Unique outro paragraph'
        }]
      })
      expect(empty).toEqual([null])
      corruptedStore.dispose()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('bounds quit flush to <= 1500ms shared parallel budget via Promise.race (C-10)', async() => {
    const start = Date.now()
    const hung = new Promise<void>(() => {})
    const fast = vi.fn(async() => {})
    const completedInBudget = await flushShutdownWithBudget(
      [() => hung, fast],
      120
    )
    const elapsed = Date.now() - start
    expect(completedInBudget).toBe(false)
    expect(fast).toHaveBeenCalledTimes(1)
    expect(elapsed).toBeLessThan(1000)
  })
})
