import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import iconv from 'iconv-lite'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Match other desktop unit specs so non-UTF-8 GBK round-trip assertions run
// identically on headless Linux CI without a compiled native `ced.node`.
vi.mock('ced', () => ({ default: vi.fn(() => 'GB') }))

import { DocumentIntelligenceService } from 'main_renderer/documentIntelligence/documentIntelligenceService'
import {
  LocalHistoryService,
  LocalHistoryRollbackUnavailableError,
  LocalHistorySnapshotNotFoundError,
  StaleLocalHistoryRestoreError
} from 'main_renderer/documentIntelligence/localHistoryService'
import { LocalHistoryStore } from 'main_renderer/documentIntelligence/localHistoryStore'

const isPOSIX = process.platform !== 'win32'

const temporaryDirectories: string[] = []

const canonicalTestPath = (filePath: string): string => {
  const resolved = path.resolve(filePath)
  return process.platform === 'win32' || process.platform === 'darwin'
    ? resolved.toLowerCase()
    : resolved
}

const createTemporaryDirectory = (): string => {
  const directory = mkdtempSync(path.join(tmpdir(), 'inkiva-document-history-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    try {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        try {
          chmodSync(path.join(directory, entry.name), entry.isDirectory() ? 0o755 : 0o644)
        } catch {
          // best effort
        }
      }
      chmodSync(directory, 0o755)
    } catch {
      // best effort
    }
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('LocalHistoryStore', () => {
  it('stores complete Markdown snapshots outside the document directory', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'notes', 'draft.md')
    const historyRootPath = path.join(root, 'history')
    const createId = vi.fn().mockReturnValueOnce('snapshot-one').mockReturnValueOnce('snapshot-two')
    const store = new LocalHistoryStore({
      rootPath: historyRootPath,
      createId,
      now: () => 2_000
    })

    const first = await store.save({
      filePath,
      content: '---\ntitle: Draft\n---\n\nBody\n',
      createdAt: 1_000,
      reason: 'before-save',
      encoding: 'utf-8',
      lineEnding: 'lf'
    })
    await store.save({ filePath, content: 'new body', createdAt: 1_100, reason: 'manual' })

    expect(first).toMatchObject({
      id: 'snapshot-one',
      filePath: canonicalTestPath(filePath),
      reason: 'before-save',
      size: Buffer.byteLength('---\ntitle: Draft\n---\n\nBody\n', 'utf8'),
      encoding: 'utf-8',
      lineEnding: 'lf'
    })
    expect(
      (await store.list(filePath)).map((entry) => ({
        id: entry.id,
        size: entry.size,
        reason: entry.reason
      }))
    ).toEqual([
      { id: 'snapshot-two', size: Buffer.byteLength('new body'), reason: 'manual' },
      {
        id: 'snapshot-one',
        size: Buffer.byteLength('---\ntitle: Draft\n---\n\nBody\n'),
        reason: 'before-save'
      }
    ])
    await expect(store.read(filePath, 'snapshot-one')).resolves.toMatchObject({
      content: '---\ntitle: Draft\n---\n\nBody\n',
      encoding: 'utf-8',
      lineEnding: 'lf'
    })
    await expect(store.read(filePath, 'missing')).resolves.toBeNull()
    await expect(store.read(filePath, '../not-a-snapshot')).rejects.toThrow(
      'Invalid Local History snapshot id'
    )
  })

  it('migrates retained snapshots to the new document identity', async() => {
    const root = createTemporaryDirectory()
    const oldPath = path.join(root, 'notes', 'draft.md')
    const newPath = path.join(root, 'archive', 'draft.md')
    const store = new LocalHistoryStore({
      rootPath: path.join(root, 'history'),
      createId: vi.fn().mockReturnValueOnce('before-move')
    })

    await store.save({
      filePath: oldPath,
      content: 'dirty draft before move',
      reason: 'before-save'
    })

    await (store as unknown as { movePath: (fromPath: string, toPath: string) => Promise<void> })
      .movePath(oldPath, newPath)

    expect(await store.list(oldPath)).toEqual([])
    await expect(store.list(newPath)).resolves.toMatchObject([
      {
        id: 'before-move',
        filePath: canonicalTestPath(newPath),
        reason: 'before-save'
      }
    ])
    await expect(store.read(newPath, 'before-move')).resolves.toMatchObject({
      content: 'dirty draft before move',
      filePath: canonicalTestPath(newPath)
    })
  })

  it('migrates descendant history whose child name begins with two dots', async() => {
    const root = createTemporaryDirectory()
    const oldDirectory = path.join(root, 'notes')
    const newDirectory = path.join(root, 'archive', 'notes')
    const oldPath = path.join(oldDirectory, '..drafts', 'draft.md')
    const newPath = path.join(newDirectory, '..drafts', 'draft.md')
    const store = new LocalHistoryStore({
      rootPath: path.join(root, 'history'),
      createId: () => 'dot-child'
    })

    await store.save({ filePath: oldPath, content: 'draft' })
    await store.movePath(oldDirectory, newDirectory, 'directory')

    expect(await store.list(oldPath)).toEqual([])
    await expect(store.list(newPath)).resolves.toMatchObject([
      { id: 'dot-child', filePath: canonicalTestPath(newPath) }
    ])
  })

  it('applies per-file and age retention without touching the source file', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'draft.md')
    let now = 1_000
    let nextId = 0
    const store = new LocalHistoryStore({
      rootPath: path.join(root, 'history'),
      maxSnapshotsPerFile: 3,
      maxAgeMs: 100,
      maxTotalBytes: 1_000,
      now: () => now,
      createId: () => `snapshot-${++nextId}`
    })

    await store.save({ filePath, content: 'one', createdAt: 950 })
    await store.save({ filePath, content: 'two', createdAt: 990 })
    await store.save({ filePath, content: 'three', createdAt: 995 })
    expect((await store.list(filePath)).map((entry) => entry.id)).toEqual([
      'snapshot-3',
      'snapshot-2',
      'snapshot-1'
    ])

    now = 1_080
    await expect(store.prune()).resolves.toMatchObject({ deleted: 1, reclaimedBytes: 3 })
    expect((await store.list(filePath)).map((entry) => entry.id)).toEqual([
      'snapshot-3',
      'snapshot-2'
    ])

    await store.save({ filePath, content: 'four', createdAt: 1_070 })
    await store.save({ filePath, content: 'five', createdAt: 1_075 })
    expect((await store.list(filePath)).map((entry) => entry.id)).toEqual([
      'snapshot-5',
      'snapshot-4',
      'snapshot-3'
    ])
    expect(await store.delete(filePath, 'snapshot-3')).toBe(true)
    expect(await store.delete(filePath, 'snapshot-3')).toBe(false)
  })

  it('prunes unparseable corrupt json snapshot files while preserving valid snapshots (P2-5)', async() => {
    const root = createTemporaryDirectory()
    const historyRoot = path.join(root, 'history')
    const filePath = path.join(root, 'note.md')
    const store = new LocalHistoryStore({
      rootPath: historyRoot,
      createId: () => 'valid-1'
    })

    await store.save({ filePath, content: '# Valid' })
    const subDirs = readdirSync(historyRoot)
    const corruptPath = path.join(historyRoot, subDirs[0]!, 'corrupt.json')
    writeFileSync(corruptPath, '{not-json', 'utf8')

    const result = await store.prune()
    expect(result.deleted).toBe(1)
    expect(result.reclaimedBytes).toBeGreaterThan(0)
    expect(existsSync(corruptPath)).toBe(false)
    expect((await store.list(filePath)).map((entry) => entry.id)).toEqual(['valid-1'])
  })
})

describe('LocalHistoryService', () => {
  it('rejects restore when total-byte retention prunes the before-restore rollback snapshot', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'draft.md')
    let current = 'current'
    const writeFile = vi.fn(async(_filePath: string, content: string | Uint8Array) => {
      current = typeof content === 'string' ? content : Buffer.from(content).toString('utf8')
    })
    const ids = ['snapshot-restore', 'snapshot-before-restore']
    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      maxTotalBytes: 3,
      createId: () => ids.shift() ?? 'snapshot-extra',
      files: {
        readFile: async() => current,
        writeFile
      }
    })
    const entry = await service.createSnapshot({ filePath, content: 'old' })

    await expect(
      service.restoreSnapshot({
        filePath,
        id: entry.id,
        expectedCurrentContent: 'current'
      })
    ).rejects.toBeInstanceOf(LocalHistoryRollbackUnavailableError)
    expect(current).toBe('current')
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('rejects restore when age retention prunes the before-restore rollback snapshot', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'draft.md')
    let current = 'current'
    let now = 1_000
    const writeFile = vi.fn(async(_filePath: string, content: string | Uint8Array) => {
      current = typeof content === 'string' ? content : Buffer.from(content).toString('utf8')
    })
    const ids = ['snapshot-restore', 'snapshot-before-restore']
    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      maxAgeMs: 0,
      now: () => now++,
      createId: () => ids.shift() ?? 'snapshot-extra',
      files: {
        readFile: async() => current,
        writeFile
      }
    })
    const entry = await service.createSnapshot({ filePath, content: 'old', createdAt: 1_000 })

    await expect(
      service.restoreSnapshot({
        filePath,
        id: entry.id,
        expectedCurrentContent: 'current'
      })
    ).rejects.toBeInstanceOf(LocalHistoryRollbackUnavailableError)
    expect(current).toBe('current')
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('restores UTF-8 BOM and CRLF snapshot bytes instead of normalizing them away', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'draft.md')
    let current = 'current'
    let written: string | Buffer | null = null
    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      createId: vi.fn().mockReturnValueOnce('snapshot-restore').mockReturnValueOnce('rollback'),
      files: {
        readFile: async() => current,
        writeFile: async(_filePath, content) => {
          written = content
          current = typeof content === 'string' ? content : Buffer.from(content).toString('utf8')
        }
      }
    })
    const entry = await service.createSnapshot({
      filePath,
      content: 'first\nsecond\n',
      encoding: 'utf8',
      isBom: true,
      lineEnding: 'crlf'
    })

    await service.restoreSnapshot({
      filePath,
      id: entry.id,
      expectedCurrentContent: 'current'
    })

    expect(Buffer.isBuffer(written)).toBe(true)
    if (!Buffer.isBuffer(written)) throw new Error('restore did not write bytes')
    expect(written).toEqual(Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('first\r\nsecond\r\n', 'utf8')]))
  })

  it('restores through an injected file adapter and rejects stale previews', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'draft.md')
    let current = 'current'
    const writeFile = vi.fn(async(_filePath: string, content: string | Buffer) => {
      current = typeof content === 'string' ? content : content.toString('utf8')
    })
    const ids = ['snapshot-restore', 'snapshot-before-restore']
    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      createId: () => ids.shift() ?? 'snapshot-extra',
      files: {
        readFile: async() => current,
        writeFile
      }
    })
    const entry = await service.createSnapshot({ filePath, content: 'old' })

    await expect(
      service.restoreSnapshot({
        filePath,
        id: entry.id,
        expectedCurrentContent: 'current'
      })
    ).resolves.toMatchObject({ content: 'old' })
    expect(current).toBe('old')
    expect(writeFile).toHaveBeenCalledTimes(1)
    const snapshotsAfterRestore = await service.listSnapshots(filePath)
    const rollback = snapshotsAfterRestore.find((snapshot) => snapshot.id === 'snapshot-before-restore')
    expect(rollback).toMatchObject({ reason: 'before-restore', size: 'current'.length })
    await expect(service.getSnapshot(filePath, 'snapshot-before-restore')).resolves.toMatchObject({
      content: 'current'
    })

    current = 'newer'
    await expect(
      service.restoreSnapshot({
        filePath,
        id: entry.id,
        expectedCurrentContent: 'current'
      })
    ).rejects.toBeInstanceOf(StaleLocalHistoryRestoreError)
    expect(writeFile).toHaveBeenCalledTimes(1)
    await expect(service.restoreSnapshot({ filePath, id: 'missing' })).rejects.toBeInstanceOf(
      LocalHistorySnapshotNotFoundError
    )
  })

  it('preserves UTF-8 BOM and CRLF metadata on before-restore rollback snapshots without duplicating BOM (P1-5)', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'bom-crlf.md')
    let current = '\uFEFFline 1\r\nline 2\r\n'
    let written: string | Buffer | null = null
    const ids = ['snapshot-target', 'snapshot-rollback']
    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      createId: () => ids.shift() ?? 'snapshot-extra',
      files: {
        readFile: async() => current,
        writeFile: async(_filePath, content) => {
          written = content
          current = typeof content === 'string' ? content : content.toString('utf8')
        }
      }
    })
    const target = await service.createSnapshot({ filePath, content: 'target\n', lineEnding: 'lf' })

    await service.restoreSnapshot({
      filePath,
      id: target.id,
      expectedCurrentContent: current
    })

    const rollback = await service.getSnapshot(filePath, 'snapshot-rollback')
    expect(rollback).toMatchObject({
      encoding: 'utf8',
      isBom: true,
      lineEnding: 'crlf',
      content: 'line 1\r\nline 2\r\n'
    })

    await service.restoreSnapshot({ filePath, id: 'snapshot-rollback' })
    expect(Buffer.isBuffer(written)).toBe(true)
    expect(written).toEqual(
      Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('line 1\r\nline 2\r\n', 'utf8')])
    )
  })

  it('restores hyphenated utf-8 BOM snapshots without dropping BOM (B4)', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'utf8-hyphen-bom.md')
    let written: string | Buffer | null = null
    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      createId: vi.fn().mockReturnValueOnce('target').mockReturnValueOnce('rollback'),
      files: {
        readFile: async() => 'old',
        writeFile: async(_filePath, content) => {
          written = content
        }
      }
    })
    const target = await service.createSnapshot({
      filePath,
      content: '第一行\n第二行\n',
      encoding: 'utf-8',
      isBom: true,
      lineEnding: 'crlf'
    })

    await service.restoreSnapshot({ filePath, id: target.id })
    expect(Buffer.isBuffer(written)).toBe(true)
    expect(written).toEqual(
      Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('第一行\r\n第二行\r\n', 'utf8')])
    )
  })

  it.each([
    {
      label: 'GBK',
      originalText: '这是当前中文测试文档，包含一些常见的汉字和标点符号。\r\n第二行内容。\r\n',
      targetText: '这是历史中文测试文档，包含一些常见的汉字和标点符号。\r\n第一版。\r\n',
      encoding: 'gbk',
      expectedEncodingAliases: ['gbk', 'gb2312'],
      isBom: false,
      lineEnding: 'crlf' as const
    },
    {
      label: 'UTF-16LE BOM',
      originalText: '当前 UTF-16 LE 中文内容\r\n第二行\r\n',
      targetText: '历史 UTF-16 LE 中文内容\r\n第二行\r\n',
      encoding: 'utf16le',
      expectedEncodingAliases: ['utf16le'],
      isBom: true,
      lineEnding: 'crlf' as const
    },
    {
      label: 'UTF-16BE BOM',
      originalText: '当前 UTF-16 BE 中文内容\r\n第二行\r\n',
      targetText: '历史 UTF-16 BE 中文内容\r\n第二行\r\n',
      encoding: 'utf16be',
      expectedEncodingAliases: ['utf16be'],
      isBom: true,
      lineEnding: 'crlf' as const
    }
  ])(
    'preserves $label encoding, BOM, and lossless before-restore rollback via real disk IO (B4)',
    async({ originalText, targetText, encoding, expectedEncodingAliases, isBom, lineEnding }) => {
      const root = createTemporaryDirectory()
      const filePath = path.join(root, `doc-${encoding}.md`)
      const originalBytes = iconv.encode(originalText, encoding, { addBOM: isBom })
      const targetBytes = iconv.encode(targetText, encoding, { addBOM: isBom })
      writeFileSync(filePath, originalBytes)

      const ids = ['snap-target', 'snap-rollback']
      const service = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: () => ids.shift() ?? 'snap-extra'
      })

      await service.createSnapshot({
        filePath,
        content: targetText,
        encoding,
        isBom,
        lineEnding
      })

      await service.restoreSnapshot({
        filePath,
        id: 'snap-target',
        expectedCurrentContent: originalText
      })

      expect(readFileSync(filePath)).toEqual(targetBytes)

      const rollback = await service.getSnapshot(filePath, 'snap-rollback')
      expect(rollback).not.toBeNull()
      expect(expectedEncodingAliases).toContain(rollback?.encoding)
      expect(rollback?.isBom).toBe(isBom)
      expect(rollback?.lineEnding).toBe(lineEnding)
      expect(rollback?.content).toBe(originalText)

      // Restoring the rollback snapshot must reproduce the exact original bytes.
      await service.restoreSnapshot({ filePath, id: 'snap-rollback' })
      expect(readFileSync(filePath)).toEqual(originalBytes)
    }
  )

  it('preserves GBK encoding through default DocumentIntelligenceService wiring (B4)', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'di-gbk.md')
    const currentText = '这是文档智能服务保存前的中文内容，测试编码保留。\r\n第二行。\r\n'
    const targetText = '这是文档智能服务恢复目标中文内容，测试编码保留。\r\n第二行。\r\n'
    const currentBytes = iconv.encode(currentText, 'gbk', { addBOM: false })
    const targetBytes = iconv.encode(targetText, 'gbk', { addBOM: false })
    writeFileSync(filePath, currentBytes)

    const di = new DocumentIntelligenceService({
      historyRootPath: path.join(root, 'history'),
      history: { createId: vi.fn().mockReturnValueOnce('di-target').mockReturnValueOnce('di-rollback') }
    })

    await di.createSnapshot({
      filePath,
      content: targetText,
      encoding: 'gbk',
      isBom: false,
      lineEnding: 'crlf'
    })

    await di.restoreSnapshot({
      filePath,
      id: 'di-target',
      expectedCurrentContent: currentText
    })

    expect(readFileSync(filePath)).toEqual(targetBytes)
    const rollback = await di.getSnapshot(filePath, 'di-rollback')
    expect(['gbk', 'gb2312']).toContain(rollback?.encoding)
    expect(rollback?.content).toBe(currentText)
  })

  it('protects original file when target snapshot cannot be losslessly encoded (B4)', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'protect-target.md')
    const originalBytes = Buffer.from('original intact bytes\n', 'utf8')
    writeFileSync(filePath, originalBytes)

    const ids = ['bad-enc', 'lossy-gbk', 'bad-bom']
    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      createId: () => ids.shift() ?? 'extra'
    })

    await service.createSnapshot({
      filePath,
      content: 'hello',
      encoding: 'unsupported-encoding-xyz'
    })
    await service.createSnapshot({
      filePath,
      content: '你好 🚀',
      encoding: 'gbk',
      isBom: false
    })
    await service.createSnapshot({
      filePath,
      content: '你好',
      encoding: 'gbk',
      isBom: true
    })

    await expect(service.restoreSnapshot({ filePath, id: 'bad-enc' })).rejects.toThrow()
    expect(readFileSync(filePath)).toEqual(originalBytes)

    await expect(service.restoreSnapshot({ filePath, id: 'lossy-gbk' })).rejects.toThrow()
    expect(readFileSync(filePath)).toEqual(originalBytes)

    await expect(service.restoreSnapshot({ filePath, id: 'bad-bom' })).rejects.toThrow()
    expect(readFileSync(filePath)).toEqual(originalBytes)
  })

  it('protects original file when current disk bytes cannot be losslessly captured for rollback (B4)', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'truncated-utf16.md')
    const truncatedUtf16Le = Buffer.from([0xff, 0xfe, 0x61, 0x00, 0x62])
    writeFileSync(filePath, truncatedUtf16Le)

    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      createId: () => 'safe-target'
    })
    await service.createSnapshot({ filePath, content: 'replacement', encoding: 'utf8' })

    await expect(
      service.restoreSnapshot({ filePath, id: 'safe-target' })
    ).rejects.toBeInstanceOf(LocalHistoryRollbackUnavailableError)
    expect(readFileSync(filePath)).toEqual(truncatedUtf16Le)
  })

  it.skipIf(!isPOSIX)('refuses to overwrite a chmod-444 read-only file with EACCES and leaves original intact (B9)', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'readonly.md')
    writeFileSync(filePath, 'original read-only\n', 'utf8')
    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      createId: () => 'target-ro'
    })
    await service.createSnapshot({ filePath, content: 'new content\n', encoding: 'utf8' })

    chmodSync(filePath, 0o444)
    try {
      await expect(
        service.restoreSnapshot({ filePath, id: 'target-ro' })
      ).rejects.toMatchObject({ code: 'EACCES' })
      expect(readFileSync(filePath, 'utf8')).toBe('original read-only\n')
      expect(readdirSync(root).sort()).toEqual(['history', 'readonly.md'])
      const snapshots = await service.listSnapshots(filePath)
      expect(snapshots.some((s) => s.reason === 'before-restore')).toBe(false)
    } finally {
      chmodSync(filePath, 0o644)
    }
  })

  it('serializes restoreSnapshot through DocumentWriteQueue and rejects concurrent modification before write (B9)', async() => {
    const root = createTemporaryDirectory()
    const filePath = path.join(root, 'concurrent.md')
    writeFileSync(filePath, 'initial\n', 'utf8')

    const queueEvents: string[] = []
    let queueCalls = 0
    const runInWriteQueue = async <T>(_pathname: string, task: () => Promise<T>): Promise<T> => {
      queueCalls += 1
      queueEvents.push('enter')
      try {
        return await task()
      } finally {
        queueEvents.push('exit')
      }
    }

    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      createId: vi.fn().mockReturnValueOnce('snap-1').mockReturnValueOnce('snap-rollback'),
      runInWriteQueue
    })

    await service.createSnapshot({ filePath, content: 'restored\n', encoding: 'utf8' })

    await expect(
      service.restoreSnapshot({
        filePath,
        id: 'snap-1',
        expectedCurrentContent: 'initial\n',
        onBeforeRestoreWrite: async() => {
          // Simulate an external writer mutating the file after rollback snapshot was taken.
          writeFileSync(filePath, 'external newer edit\n', 'utf8')
        }
      })
    ).rejects.toBeInstanceOf(StaleLocalHistoryRestoreError)

    expect(queueCalls).toBe(1)
    expect(queueEvents).toEqual(['enter', 'exit'])
    expect(readFileSync(filePath, 'utf8')).toBe('external newer edit\n')
  })

  it.each([
    {
      label: 'Buffer: external BOM removed (expectedIsBom: true)',
      diskBytes: Buffer.from('hello\r\nworld\r\n', 'utf8'),
      expectedCurrentContent: 'hello\r\nworld\r\n',
      expectedIsBom: true,
      shouldFail: true
    },
    {
      label: 'Buffer: external BOM added (expectedIsBom: false)',
      diskBytes: Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('hello\r\nworld\r\n', 'utf8')]),
      expectedCurrentContent: 'hello\r\nworld\r\n',
      expectedIsBom: false,
      shouldFail: true
    },
    {
      label: 'Buffer: unedited UTF-8 BOM file matches (expectedIsBom: true)',
      diskBytes: Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('hello\r\nworld\r\n', 'utf8')]),
      expectedCurrentContent: 'hello\r\nworld\r\n',
      expectedIsBom: true,
      shouldFail: false
    }
  ])(
    'enforces expectedIsBom on real Buffer IO: $label',
    async({ diskBytes, expectedCurrentContent, expectedIsBom, shouldFail }) => {
      const root = createTemporaryDirectory()
      const filePath = path.join(root, 'bom-guard.md')
      writeFileSync(filePath, diskBytes)
      const targetBytes = Buffer.from('restored\r\n', 'utf8')

      const service = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: vi.fn().mockReturnValueOnce('snap-target').mockReturnValueOnce('snap-rollback')
      })
      await service.createSnapshot({
        filePath,
        content: 'restored\r\n',
        encoding: 'utf8',
        isBom: false,
        lineEnding: 'crlf'
      })

      if (shouldFail) {
        await expect(
          service.restoreSnapshot({
            filePath,
            id: 'snap-target',
            expectedCurrentContent,
            expectedIsBom
          } as Parameters<typeof service.restoreSnapshot>[0])
        ).rejects.toBeInstanceOf(StaleLocalHistoryRestoreError)
        expect(readFileSync(filePath)).toEqual(diskBytes)
      } else {
        await service.restoreSnapshot({
          filePath,
          id: 'snap-target',
          expectedCurrentContent,
          expectedIsBom
        } as Parameters<typeof service.restoreSnapshot>[0])
        expect(readFileSync(filePath)).toEqual(targetBytes)
      }
    }
  )

  it.each([
    {
      label: 'string: external BOM removed (expectedIsBom: true)',
      diskText: 'hello\r\nworld\r\n',
      expectedCurrentContent: 'hello\r\nworld\r\n',
      expectedIsBom: true,
      shouldFail: true
    },
    {
      label: 'string: external BOM added (expectedIsBom: false)',
      diskText: '\uFEFFhello\r\nworld\r\n',
      expectedCurrentContent: 'hello\r\nworld\r\n',
      expectedIsBom: false,
      shouldFail: true
    },
    {
      label: 'string: unedited BOM file matches (expectedIsBom: true)',
      diskText: '\uFEFFhello\r\nworld\r\n',
      expectedCurrentContent: 'hello\r\nworld\r\n',
      expectedIsBom: true,
      shouldFail: false
    }
  ])(
    'enforces expectedIsBom on string file adapter: $label',
    async({ diskText, expectedCurrentContent, expectedIsBom, shouldFail }) => {
      const root = createTemporaryDirectory()
      const filePath = path.join(root, 'bom-string.md')
      let current = diskText
      const writeFile = vi.fn(async(_p: string, content: string | Buffer) => {
        current = typeof content === 'string' ? content : content.toString('utf8')
      })

      const service = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: vi.fn().mockReturnValueOnce('snap-target').mockReturnValueOnce('snap-rollback'),
        files: {
          readFile: async() => current,
          writeFile
        }
      })
      await service.createSnapshot({
        filePath,
        content: 'restored\r\n',
        encoding: 'utf8',
        isBom: false,
        lineEnding: 'crlf'
      })

      if (shouldFail) {
        await expect(
          service.restoreSnapshot({
            filePath,
            id: 'snap-target',
            expectedCurrentContent,
            expectedIsBom
          } as Parameters<typeof service.restoreSnapshot>[0])
        ).rejects.toBeInstanceOf(StaleLocalHistoryRestoreError)
        expect(writeFile).not.toHaveBeenCalled()
        expect(current).toBe(diskText)
      } else {
        await service.restoreSnapshot({
          filePath,
          id: 'snap-target',
          expectedCurrentContent,
          expectedIsBom
        } as Parameters<typeof service.restoreSnapshot>[0])
        expect(writeFile).toHaveBeenCalledTimes(1)
        expect(current).toBe('restored\r\n')
      }
    }
  )

  it('fails closed without lossy overwrite when native ced detection is unavailable on non-UTF-8 files', async() => {
    const root = createTemporaryDirectory()
    const gbkPath = path.join(root, 'gbk-no-ced.md')
    const gbkBytes = iconv.encode('这是中文测试文档，禁止有损覆盖。\r\n', 'gbk', { addBOM: false })
    writeFileSync(gbkPath, gbkBytes)

    const throwingDetector = vi.fn(() => {
      throw new Error('Could not locate the bindings file. Tried: build/Release/ced.node')
    })
    const service = new LocalHistoryService({
      rootPath: path.join(root, 'history'),
      createId: () => 'snap-target',
      guessEncoding: throwingDetector
    })
    await service.createSnapshot({
      filePath: gbkPath,
      content: 'replacement\n',
      encoding: 'utf8',
      isBom: false,
      lineEnding: 'lf'
    })

    await expect(
      service.restoreSnapshot({ filePath: gbkPath, id: 'snap-target' })
    ).rejects.toBeInstanceOf(LocalHistoryRollbackUnavailableError)
    expect(throwingDetector).toHaveBeenCalledTimes(1)
    expect(readFileSync(gbkPath)).toEqual(gbkBytes)
  })

  it('restores UTF-8, UTF-8 BOM, UTF-16LE BOM, and UTF-16BE BOM without invoking native ced', async() => {
    const cases = [
      { name: 'utf8', bytes: Buffer.from('plain utf8\n', 'utf8') },
      { name: 'utf8-bom', bytes: Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('bom utf8\r\n', 'utf8')]) },
      { name: 'utf16le-bom', bytes: iconv.encode('中文 UTF-16LE\r\n', 'utf16le', { addBOM: true }) },
      { name: 'utf16be-bom', bytes: iconv.encode('中文 UTF-16BE\r\n', 'utf16be', { addBOM: true }) }
    ]
    const throwingDetector = vi.fn(() => {
      throw new Error('ced must not be called for BOM or strict UTF-8 buffers')
    })

    for (const item of cases) {
      const root = createTemporaryDirectory()
      const filePath = path.join(root, `${item.name}.md`)
      writeFileSync(filePath, item.bytes)
      const service = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: vi.fn().mockReturnValueOnce('snap-target').mockReturnValueOnce('snap-rollback'),
        guessEncoding: throwingDetector
      })
      await service.createSnapshot({
        filePath,
        content: 'restored\n',
        encoding: 'utf8',
        isBom: false,
        lineEnding: 'lf'
      })
      await service.restoreSnapshot({ filePath, id: 'snap-target' })
      expect(readFileSync(filePath)).toEqual(Buffer.from('restored\n', 'utf8'))
    }
    expect(throwingDetector).not.toHaveBeenCalled()
  })
})
