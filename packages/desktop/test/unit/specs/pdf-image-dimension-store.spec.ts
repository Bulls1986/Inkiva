import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PdfImageDimensionStore,
  DEFAULT_QUIT_BUDGET_MS,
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
      expect((await fs.stat(keyPath)).mode & 0o200).toBe(0o200)
      expect(process.platform !== 'win32' ? ((await fs.stat(keyPath)).mode & 0o777) : 0o600).toBe(0o600)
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

  it('merges editor+pdf evidence for the same slot/fingerprint and resolves after non-snapshot reopen (C-03)', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dimstore-merge-'))
    const storePath = path.join(dir, 'pdf-image-dimensions.json')
    const keyPath = path.join(dir, 'pdf-image-dimensions.key')
    try {
      const store = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 50 })
      store.record({
        docIdentity: '1:70:1',
        snapshotHash: 'snap-1',
        entry: {
          origin: 'editor',
          syntaxKind: 'markdown',
          rawSrc: 'a.png',
          sourceIdentity: 'src-a',
          blockContainerKind: 'paragraph',
          prevContext: 'Prev A',
          nextContext: 'Next A',
          naturalWidth: 320,
          naturalHeight: 240
        }
      })
      store.record({
        docIdentity: '1:70:1',
        snapshotHash: 'snap-1',
        entry: {
          origin: 'pdf',
          syntaxKind: 'markdown',
          rawSrc: 'a.png',
          sourceIdentity: 'src-a',
          blockContainerKind: 'paragraph',
          prevContext: 'Prev A',
          nextContext: 'Next A',
          naturalWidth: 480,
          naturalHeight: 360
        }
      })
      expect(store.stats().totalEntries).toBe(1)
      await store.flush(1500)
      store.dispose()

      const reopened = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 50 })
      const resolved = await reopened.resolveForDocument({
        docIdentity: '1:70:1',
        snapshotHash: 'snap-2',
        refs: [{
          syntaxKind: 'markdown',
          rawSrc: 'a.png',
          sourceIdentity: 'src-a',
          blockContainerKind: 'paragraph',
          prevContext: 'Prev A',
          nextContext: 'Next A'
        }]
      })
      expect(resolved[0]?.naturalWidth).toBe(480)
      reopened.dispose()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  const realReadFile = fs.readFile.bind(fs)
  beforeEach(() => {
    vi.spyOn(fs, 'readFile').mockImplementation((async(...args: Parameters<typeof realReadFile>) => {
      const first = args[0] as string
      if (first.endsWith('.key')) return Buffer.from('x'.repeat(32))
      return realReadFile(...args)
    }) as unknown as typeof fs.readFile)
  })

  it('async disk load never overwrites in-memory writes made during load (C-10a)', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dimstore-race-'))
    const storePath = path.join(dir, 'pdf-image-dimensions.json')
    const keyPath = path.join(dir, 'pdf-image-dimensions.key')
    try {
      const initial = JSON.stringify({ version: 1, documents: {} })
      await fs.writeFile(storePath, initial, 'utf8')

      const store = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 1000 })
      let pendingDiskLoad: ((value?: unknown) => void) | null = null
      const readFileSpy = vi.spyOn(fs, 'readFile')
      readFileSpy.mockImplementationOnce((async() => {
        await new Promise((resolve) => { pendingDiskLoad = resolve })
        return initial
      }) as unknown as typeof fs.readFile)

      const lookup = store.resolveForDocument({
        docIdentity: '1:90:1',
        snapshotHash: 'snap-1',
        refs: []
      }).catch(() => null)
      await new Promise((resolve) => setTimeout(resolve, 0))
      store.record({
        docIdentity: '1:90:1',
        snapshotHash: 'snap-1',
        entry: {
          origin: 'editor',
          syntaxKind: 'markdown',
          rawSrc: 'live.png',
          sourceIdentity: 'live-src',
          blockContainerKind: 'paragraph',
          prevContext: 'Live before',
          nextContext: 'Live after',
          naturalWidth: 256,
          naturalHeight: 128
        }
      })
      pendingDiskLoad!()
      await lookup
      const resolved = await store.resolveForDocument({
        docIdentity: '1:90:1',
        snapshotHash: 'snap-1',
        refs: [{
          syntaxKind: 'markdown',
          rawSrc: 'live.png',
          sourceIdentity: 'live-src',
          blockContainerKind: 'paragraph',
          prevContext: 'Live before',
          nextContext: 'Live after'
        }]
      })
      expect(resolved[0]?.naturalWidth).toBe(256)
      readFileSpy.mockRestore()
      store.dispose()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('restores dirty and retries after a failed atomic store write (C-10b)', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dimstore-fail-'))
    const storePath = path.join(dir, 'pdf-image-dimensions.json')
    const keyPath = path.join(dir, 'pdf-image-dimensions.key')
    let failures = 0
    try {
      let writes = 0
      const store = new PdfImageDimensionStore({
        storePath,
        keyPath,
        debounceMs: 20,
        writeFileAtomic: async(p, data) => {
          if (p === keyPath) {
            await fs.writeFile(p, 'x'.repeat(32), 'utf8')
            return
          }
          writes += 1
          if (writes === 1) {
            failures += 1
            throw new Error('EIO: simulated store write failure')
          }
          await fs.writeFile(p, data, 'utf8')
        }
      })
      store.record({
        docIdentity: '1:95:1',
        snapshotHash: 'snap-1',
        entry: {
          origin: 'editor',
          syntaxKind: 'markdown',
          rawSrc: 'fail.png',
          sourceIdentity: 'fail-src',
          blockContainerKind: 'paragraph',
          prevContext: 'Before fail',
          nextContext: 'After fail',
          naturalWidth: 111,
          naturalHeight: 222
        }
      })
      const failedFlush = await store.flush(1000)
      // PR-A-Q7: a flush whose persistence task fails (write error) must
      // report failure, not silently succeed like a timeout-free completion.
      expect(failedFlush).toBe(false)
      expect(failures).toBe(1)
      const retry = await store.flush(1500)
      expect(retry).toBe(true)
      expect(store.stats().totalEntries).toBe(1)
      store.dispose()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('flush waits for the in-flight write and returns when done (C-10c)', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dimstore-flush-'))
    const storePath = path.join(dir, 'pdf-image-dimensions.json')
    const keyPath = path.join(dir, 'pdf-image-dimensions.key')
    try {
      const store = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 10 })
      store.record({
        docIdentity: '1:96:1',
        snapshotHash: 'snap-1',
        entry: {
          origin: 'editor',
          syntaxKind: 'markdown',
          rawSrc: 'flush.png',
          sourceIdentity: 'flush-src',
          blockContainerKind: 'paragraph',
          prevContext: 'Before',
          nextContext: 'After',
          naturalWidth: 700,
          naturalHeight: 300
        }
      })
      const pending = store.flush(500)
      expect(await pending).toBe(true)
      expect(await fs.readFile(storePath, 'utf8')).toContain('"naturalWidth":700')
      store.dispose()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('keeps true duplicate-context references ambiguous after non-snapshot reopen (F-04/F-07)', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dimstore-dup-'))
    const storePath = path.join(dir, 'pdf-image-dimensions.json')
    const keyPath = path.join(dir, 'pdf-image-dimensions.key')
    try {
      const store = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 50 })
      const base = {
        docIdentity: '1:80:1',
        snapshotHash: 'snap-1',
        entry: {
          origin: 'pdf' as const,
          syntaxKind: 'markdown' as const,
          rawSrc: 'dup.png',
          sourceIdentity: 'src-dup',
          blockContainerKind: 'paragraph',
          prevContext: 'Same before',
          nextContext: 'Same after',
          naturalWidth: 300,
          naturalHeight: 200
        }
      }
      store.record(base)
      store.record(JSON.parse(JSON.stringify(base)))
      await store.flush(1500)
      store.dispose()
      const reopened = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 50 })
      const resolved = await reopened.resolveForDocument({
        docIdentity: '1:80:1',
        snapshotHash: 'snap-2',
        refs: [{
          syntaxKind: 'markdown',
          rawSrc: 'dup.png',
          sourceIdentity: 'src-dup',
          blockContainerKind: 'paragraph',
          prevContext: 'Same before',
          nextContext: 'Same after'
        }]
      })
      expect(resolved[0]).toBeNull()
      reopened.dispose()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('rejects records whose current explicit sourceIdentity changed (symlink retarget) even with same rawSrc (C-03/F-05)', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dimstore-link-'))
    const storePath = path.join(dir, 'pdf-image-dimensions.json')
    const keyPath = path.join(dir, 'pdf-image-dimensions.key')
    try {
      const store = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 50 })
      store.record({
        docIdentity: '1:97:1',
        snapshotHash: 'snap-1',
        entry: {
          origin: 'pdf',
          syntaxKind: 'markdown',
          rawSrc: './link.png',
          sourceIdentity: 'target-a.png',
          blockContainerKind: 'paragraph',
          prevContext: 'Before link',
          nextContext: 'After link',
          naturalWidth: 640,
          naturalHeight: 480
        }
      })
      await store.flush(1500)
      store.dispose()
      const reopened = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 50 })
      const resolved = await reopened.resolveForDocument({
        docIdentity: '1:97:1',
        snapshotHash: 'snap-1',
        refs: [{
          syntaxKind: 'markdown',
          rawSrc: './link.png',
          sourceIdentity: 'target-b.png',
          blockContainerKind: 'paragraph',
          prevContext: 'Before link',
          nextContext: 'After link'
        }]
      })
      expect(resolved[0]).toBeNull()
      reopened.dispose()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('locks the quit budget constant at 1500ms (QA regression gap)', () => {
    expect(DEFAULT_QUIT_BUDGET_MS).toBe(1500)
  })
  it('recovers stored dimensions when current reference is unreadable (no sourceIdentity) via rawSrcDigest fallback (C-03)', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dimstore-fallback-'))
    const storePath = path.join(dir, 'pdf-image-dimensions.json')
    const keyPath = path.join(dir, 'pdf-image-dimensions.key')
    try {
      const store = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 50 })
      store.record({
        docIdentity: '1:98:1',
        snapshotHash: 'snap-1',
        entry: {
          origin: 'pdf',
          syntaxKind: 'markdown',
          rawSrc: './missing-now.png',
          sourceIdentity: '1:42:999',
          blockContainerKind: 'paragraph',
          prevContext: 'Before missing',
          nextContext: 'After missing',
          naturalWidth: 640,
          naturalHeight: 480
        }
      })
      await store.flush(1500)
      store.dispose()

      const reopened = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 50 })
      const resolved = await reopened.resolveForDocument({
        docIdentity: '1:98:1',
        snapshotHash: 'snap-1',
        refs: [{
          syntaxKind: 'markdown',
          rawSrc: './missing-now.png',
          blockContainerKind: 'paragraph',
          prevContext: 'Before missing',
          nextContext: 'After missing'
        }]
      })
      expect(resolved[0]?.naturalWidth).toBe(640)
      expect(resolved[0]?.naturalHeight).toBe(480)
      reopened.dispose()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('keeps pdf evidence when editor later reports the same slot or fingerprint (C-03)', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dimstore-pdfprio-'))
    const storePath = path.join(dir, 'pdf-image-dimensions.json')
    const keyPath = path.join(dir, 'pdf-image-dimensions.key')
    try {
      const store = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 50 })
      store.record({
        docIdentity: '1:99:1',
        snapshotHash: 'snap-1',
        entry: {
          origin: 'pdf',
          occurrenceKey: 'slot-0',
          syntaxKind: 'markdown',
          rawSrc: 'chart.png',
          sourceIdentity: 'src-chart',
          blockContainerKind: 'paragraph',
          prevContext: 'P',
          nextContext: 'N',
          naturalWidth: 800,
          naturalHeight: 600,
          lastBoxWidth: 400,
          lastBoxHeight: 300
        }
      })
      store.record({
        docIdentity: '1:99:1',
        snapshotHash: 'snap-1',
        entry: {
          origin: 'editor',
          occurrenceKey: 'slot-0',
          syntaxKind: 'markdown',
          rawSrc: 'chart.png',
          sourceIdentity: 'src-chart',
          blockContainerKind: 'paragraph',
          prevContext: 'P',
          nextContext: 'N',
          naturalWidth: 800,
          naturalHeight: 600
        }
      })
      expect(store.stats().totalEntries).toBe(1)
      const resolved = await store.resolveForDocument({
        docIdentity: '1:99:1',
        snapshotHash: 'snap-2',
        refs: [{
          syntaxKind: 'markdown',
          rawSrc: 'chart.png',
          sourceIdentity: 'src-chart',
          blockContainerKind: 'paragraph',
          prevContext: 'P',
          nextContext: 'N'
        }]
      })
      expect(resolved[0]?.origin).toBe('pdf')
      expect(resolved[0]?.lastBoxWidth).toBe(400)
      store.dispose()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('flushes subsequent dirty records and waits for an in-flight write without losing concurrent mutations (C-10)', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dimstore-inflight-'))
    const storePath = path.join(dir, 'pdf-image-dimensions.json')
    const keyPath = path.join(dir, 'pdf-image-dimensions.key')
    try {
      let releaseFirstWrite = () => {}
      let firstWriteStarted = () => {}
      const firstWriteGate = new Promise<void>((resolve) => { releaseFirstWrite = resolve })
      const firstStartedPromise = new Promise<void>((resolve) => { firstWriteStarted = resolve })
      let storeWriteCount = 0

      const store = new PdfImageDimensionStore({
        storePath,
        keyPath,
        debounceMs: 10,
        writeFileAtomic: async(fileP, data) => {
          if (fileP === keyPath) {
            await fs.writeFile(fileP, data, 'utf8')
            return
          }
          storeWriteCount += 1
          if (storeWriteCount === 1) {
            firstWriteStarted()
            await firstWriteGate
          }
          await fs.writeFile(fileP, data, 'utf8')
        }
      })

      store.record({
        docIdentity: '1:101:1',
        snapshotHash: 'snap-1',
        entry: {
          origin: 'editor',
          syntaxKind: 'markdown',
          rawSrc: 'first.png',
          sourceIdentity: 'src-first',
          blockContainerKind: 'paragraph',
          prevContext: 'P1',
          nextContext: 'N1',
          naturalWidth: 101,
          naturalHeight: 101
        }
      })

      await firstStartedPromise

      store.record({
        docIdentity: '1:101:1',
        snapshotHash: 'snap-1',
        entry: {
          origin: 'editor',
          syntaxKind: 'markdown',
          rawSrc: 'second.png',
          sourceIdentity: 'src-second',
          blockContainerKind: 'paragraph',
          prevContext: 'P2',
          nextContext: 'N2',
          naturalWidth: 202,
          naturalHeight: 202
        }
      })

      let flushDone = false
      const flushPromise = store.flush(1500).then((ok) => {
        flushDone = true
        return ok
      })
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(flushDone).toBe(false)

      releaseFirstWrite()
      expect(await flushPromise).toBe(true)
      expect(await fs.readFile(storePath, 'utf8')).toContain('"naturalWidth":202')

      store.record({
        docIdentity: '1:101:1',
        snapshotHash: 'snap-1',
        entry: {
          origin: 'editor',
          syntaxKind: 'markdown',
          rawSrc: 'third.png',
          sourceIdentity: 'src-third',
          blockContainerKind: 'paragraph',
          prevContext: 'P3',
          nextContext: 'N3',
          naturalWidth: 303,
          naturalHeight: 303
        }
      })
      expect(await store.flush(1500)).toBe(true)
      expect(await fs.readFile(storePath, 'utf8')).toContain('"naturalWidth":303')
      store.dispose()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('persists new records written after a prior flush completes (P1 regression: record -> flush -> record -> flush)', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dimstore-seqflush-'))
    const storePath = path.join(dir, 'pdf-image-dimensions.json')
    const keyPath = path.join(dir, 'pdf-image-dimensions.key')
    try {
      let storeWriteCount = 0
      const store = new PdfImageDimensionStore({
        storePath,
        keyPath,
        debounceMs: 60000,
        writeFileAtomic: async(fileP, data) => {
          if (fileP === storePath) storeWriteCount += 1
          await fs.writeFile(fileP, data, 'utf8')
        }
      })

      store.record({
        docIdentity: '1:201:1',
        snapshotHash: 'snap-a',
        entry: {
          origin: 'editor',
          syntaxKind: 'markdown',
          rawSrc: 'a.png',
          sourceIdentity: 'src-a',
          blockContainerKind: 'paragraph',
          prevContext: 'PA',
          nextContext: 'NA',
          naturalWidth: 111,
          naturalHeight: 111
        }
      })
      expect(await store.flush(3000)).toBe(true)
      expect(storeWriteCount).toBe(1)

      store.record({
        docIdentity: '1:201:1',
        snapshotHash: 'snap-b',
        entry: {
          origin: 'editor',
          syntaxKind: 'markdown',
          rawSrc: 'b.png',
          sourceIdentity: 'src-b',
          blockContainerKind: 'paragraph',
          prevContext: 'PB',
          nextContext: 'NB',
          naturalWidth: 222,
          naturalHeight: 222
        }
      })
      expect(await store.flush(3000)).toBe(true)
      expect(storeWriteCount).toBe(2)
      store.dispose()

      const reopened = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 60000 })
      const resolved = await reopened.resolveForDocument({
        docIdentity: '1:201:1',
        snapshotHash: 'snap-b',
        refs: [
          { syntaxKind: 'markdown', rawSrc: 'a.png', sourceIdentity: 'src-a', blockContainerKind: 'paragraph', prevContext: 'PA', nextContext: 'NA' },
          { syntaxKind: 'markdown', rawSrc: 'b.png', sourceIdentity: 'src-b', blockContainerKind: 'paragraph', prevContext: 'PB', nextContext: 'NB' }
        ]
      })
      expect(resolved[0]?.naturalWidth).toBe(111)
      expect(resolved[1]?.naturalWidth).toBe(222)
      reopened.dispose()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('skips key generation when rekeying an empty dimension store (RC-1)', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-dimstore-empty-rekey-'))
    const storePath = path.join(dir, 'pdf-image-dimensions.json')
    const keyPath = path.join(dir, 'pdf-image-dimensions.key')
    try {
      const store = new PdfImageDimensionStore({ storePath, keyPath, debounceMs: 50 })
      expect(await store.rekey('1:1:1', '1:2:2')).toBe(false)
      expect((store as unknown as { keyBytes: Buffer | null }).keyBytes).toBeNull()
      store.dispose()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})
