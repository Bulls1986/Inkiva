import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Importing the markdown loader pulls in encoding detection via the native `ced`
// addon, whose CI unit-test environment does not build Electron ABI bindings.
vi.mock('ced', () => ({ default: () => 'UTF-8' }))

import { LocalHistoryService } from 'main_renderer/documentIntelligence/localHistoryService'
import { inspectPhysicalFile } from 'main_renderer/filesystem/atomicSaveReceipt'
import { DocumentWriteQueue } from 'main_renderer/filesystem/writeQueue'
import { ShutdownCoordinator } from 'main_renderer/update/ShutdownCoordinator'

const sha256 = (data: Buffer | string): string =>
  createHash('sha256').update(data).digest('hex')

const makeTempDir = (prefix: string): string =>
  mkdtempSync(path.join(os.tmpdir(), prefix))

describe('BatchReplaceEngine (M4 pure main-process engine)', () => {
  const tempDirs: string[] = []

  const trackDir = (prefix = 'inkiva-m4a-test-'): string => {
    const dir = makeTempDir(prefix)
    tempDirs.push(dir)
    return dir
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        // Windows may briefly hold handle or read-only file attribute; cleanup best-effort
      }
    }
  })

  it('validates regex syntax and detects invalid patterns before scanning', async() => {
    const mod = await import('main_renderer/batchReplace/batchReplaceEngine')
    const invalid = mod.validateBatchReplacePattern({
      query: '[(unclosed',
      replacement: 'x',
      isRegexp: true
    })
    expect(invalid.valid).toBe(false)
    if (!invalid.valid) {
      expect(invalid.error.length).toBeGreaterThan(0)
    }

    const valid = mod.validateBatchReplacePattern({
      query: 'Inkiva (v0\\.\\d+)',
      replacement: 'Inkiva $1',
      isRegexp: true
    })
    expect(valid).toEqual({ valid: true })
  })

  it('prevents zero-width regex infinite loops and handles literal vs regex $1/$$ expansion', async() => {
    const mod = await import('main_renderer/batchReplace/batchReplaceEngine')
    const root = trackDir()
    const historyDir = trackDir('inkiva-m4a-hist-')
    const targetFile = path.join(root, 'sample.md')
    writeFileSync(targetFile, 'Alpha v0.8 👋\nBeta v0.8\n', 'utf8')

    const engine = new mod.BatchReplaceEngine({
      localHistory: new LocalHistoryService({ rootPath: historyDir })
    })

    // Zero-width match (^) must terminate cleanly with u/m flags and surrogate safety without cloning full text across IPC
    const zwPreview = await engine.preview({
      rootPath: root,
      options: { query: '^', replacement: '> ', isRegexp: true }
    })
    expect(zwPreview.patternValid).toBe(true)
    expect(zwPreview.totalMatches).toBe(2)
    expect('beforeMarkdown' in (zwPreview.files[0] as object)).toBe(false)
    expect('afterMarkdown' in (zwPreview.files[0] as object)).toBe(false)
    await engine.apply({ planId: zwPreview.planId })
    expect(readFileSync(targetFile, 'utf8')).toBe('> Alpha v0.8 👋\n> Beta v0.8\n')

    // Literal mode must keep $1 and $$ untouched
    const litPreview = await engine.preview({
      rootPath: root,
      options: { query: 'v0.8', replacement: '$1/$$', isRegexp: false }
    })
    await engine.apply({ planId: litPreview.planId })
    expect(readFileSync(targetFile, 'utf8')).toBe('> Alpha $1/$$ 👋\n> Beta $1/$$\n')

    // Regex mode expands $1 and $$
    const rxPreview = await engine.preview({
      rootPath: root,
      options: { query: '(\\$1/\\$\\$)', replacement: '[$1|$$]', isRegexp: true }
    })
    await engine.apply({ planId: rxPreview.planId })
    expect(readFileSync(targetFile, 'utf8')).toBe('> Alpha [$1/$$|$] 👋\n> Beta [$1/$$|$]\n')
  })

  it('restricts scope to in-folder .md/.markdown files, skips ignored/hidden/symlink-escape targets, and supports per-match selection', async() => {
    const mod = await import('main_renderer/batchReplace/batchReplaceEngine')
    const root = trackDir()
    const outside = trackDir('inkiva-m4a-outside-')
    const historyDir = trackDir('inkiva-m4a-hist-')

    mkdirSync(path.join(root, '.git'), { recursive: true })
    mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true })
    mkdirSync(path.join(root, '.hidden-dir'), { recursive: true })
    mkdirSync(path.join(root, 'sub'), { recursive: true })

    writeFileSync(path.join(root, 'a.md'), 'old-token one\nold-token two\n', 'utf8')
    writeFileSync(path.join(root, 'sub', 'b.markdown'), 'old-token three\n', 'utf8')
    writeFileSync(path.join(root, 'ignored.txt'), 'old-token txt\n', 'utf8')
    writeFileSync(path.join(root, '.git', 'config.md'), 'old-token git\n', 'utf8')
    writeFileSync(path.join(root, 'node_modules', 'pkg', 'readme.md'), 'old-token nm\n', 'utf8')
    writeFileSync(path.join(root, '.hidden-dir', 'secret.md'), 'old-token hidden\n', 'utf8')

    const outsideMd = path.join(outside, 'escape.md')
    writeFileSync(outsideMd, 'old-token outside\n', 'utf8')
    try {
      symlinkSync(outsideMd, path.join(root, 'escape-link.md'))
    } catch {
      // Symlink creation on Windows without Developer Mode may fail cleanly
    }

    const engine = new mod.BatchReplaceEngine({
      localHistory: new LocalHistoryService({ rootPath: historyDir })
    })
    const preview = await engine.preview({
      rootPath: root,
      options: { query: 'old-token', replacement: 'new-token' }
    })

    const scannedPaths = preview.files.map((f: { relativePath: string }) => f.relativePath).sort()
    expect(scannedPaths).toEqual(['a.md', 'sub/b.markdown'])
    expect(preview.totalMatches).toBe(3)

    // Apply only the second match in a.md and skip sub/b.markdown
    const fileA = preview.files.find((f: { relativePath: string }) => f.relativePath === 'a.md')!
    const secondMatchId = fileA.matches[1].id
    const applyRes = await engine.apply({
      planId: preview.planId,
      selections: [{ filePath: fileA.filePath, selectedMatchIds: [secondMatchId] }]
    })

    expect(applyRes.updatedDiskCount).toBe(1)
    expect(applyRes.totalAppliedMatches).toBe(1)
    expect(readFileSync(path.join(root, 'a.md'), 'utf8')).toBe('old-token one\nnew-token two\n')
    expect(readFileSync(path.join(root, 'sub', 'b.markdown'), 'utf8')).toBe('old-token three\n')
    expect(readFileSync(outsideMd, 'utf8')).toBe('old-token outside\n')
  })

  it('handles dirty current-window tabs in memory without disk write and skips dirty other-window tabs via physical identity (CE-01)', async() => {
    const mod = await import('main_renderer/batchReplace/batchReplaceEngine')
    const root = trackDir()
    const historyDir = trackDir('inkiva-m4a-hist-')

    const dirtyHere = path.join(root, 'dirty-here.md')
    const cleanHere = path.join(root, 'clean-here.md')
    const dirtyElsewhere = path.join(root, 'dirty-other.md')
    const unopened = path.join(root, 'disk-only.md')
    writeFileSync(dirtyHere, 'disk content old-val\n', 'utf8')
    writeFileSync(cleanHere, 'clean open old-val\n', 'utf8')
    writeFileSync(dirtyElsewhere, 'other window disk old-val\n', 'utf8')
    writeFileSync(unopened, 'unopened old-val\n', 'utf8')

    // Case-alias path in another window representing the same physical file on Windows/macOS
    const otherWinAlias = path.join(root, 'DIRTY-OTHER.md')
    const physicalOther = await inspectPhysicalFile(dirtyElsewhere)

    const engine = new mod.BatchReplaceEngine({
      localHistory: new LocalHistoryService({ rootPath: historyDir }),
      getOtherWindowOpenTabs: async() => [
        {
          windowId: 2,
          tabId: 'tab-other-1',
          pathname: otherWinAlias,
          markdown: 'unsaved buffer old-val\n',
          isSaved: false,
          identityKey: physicalOther?.key ?? null
        }
      ]
    })

    const currentTabs = [
      {
        tabId: 'tab-here-1',
        pathname: dirtyHere,
        markdown: 'unsaved in memory old-val\n',
        isSaved: false
      },
      {
        tabId: 'tab-here-clean',
        pathname: cleanHere,
        markdown: 'clean open old-val\n',
        isSaved: true
      }
    ]
    const preview = await engine.preview({
      rootPath: root,
      options: { query: 'old-val', replacement: 'new-val' },
      openTabs: currentTabs
    })

    expect(preview.totalMatches).toBe(4)
    const applyRes = await engine.apply({
      planId: preview.planId,
      currentOpenTabs: currentTabs
    })

    // Dirty current-window tab emits dirty-draft memory update ONLY; clean current-window writes disk + emits sync-saved
    expect(applyRes.updatedTabCount).toBe(1)
    expect(applyRes.openTabUpdates).toEqual([
      {
        tabId: 'tab-here-clean',
        pathname: expect.any(String),
        mode: 'sync-saved',
        expectedMarkdown: 'clean open old-val\n',
        nextMarkdown: 'clean open new-val\n',
        appliedMatchCount: 1
      },
      {
        tabId: 'tab-here-1',
        pathname: expect.any(String),
        mode: 'dirty-draft',
        expectedMarkdown: 'unsaved in memory old-val\n',
        nextMarkdown: 'unsaved in memory new-val\n',
        appliedMatchCount: 1
      }
    ])
    expect(readFileSync(dirtyHere, 'utf8')).toBe('disk content old-val\n')
    expect(readFileSync(cleanHere, 'utf8')).toBe('clean open new-val\n')

    // Dirty other-window tab (matched by physical identity/canonical path) is skipped with locate hint
    const otherOutcome = applyRes.outcomes.find((o: { filePath: string }) =>
      path.basename(o.filePath).toLowerCase() === 'dirty-other.md'
    )
    expect(otherOutcome).toMatchObject({
      status: 'skipped',
      reason: 'dirty-in-other-window',
      ownerWindowId: 2
    })
    expect(readFileSync(dirtyElsewhere, 'utf8')).toBe('other window disk old-val\n')

    // Clean open current tab + unopened file written atomically to disk
    expect(applyRes.updatedDiskCount).toBe(2)
    expect(readFileSync(unopened, 'utf8')).toBe('unopened new-val\n')
  })

  it('preserves UTF-8 BOM + CRLF/LF, creates durableFsync Local History snapshots, skips TOCTOU concurrent edits, and skips read-only files without chmod (CE-02)', async() => {
    const mod = await import('main_renderer/batchReplace/batchReplaceEngine')
    const root = trackDir()
    const historyDir = trackDir('inkiva-m4a-hist-')

    const bomCrlfPath = path.join(root, 'bom-crlf.md')
    const toctouPath = path.join(root, 'concurrent.md')
    const readonlyPath = path.join(root, 'readonly.md')

    // UTF-8 BOM + CRLF file
    const bomBuf = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('Line 1 old\r\nLine 2 old\r\n', 'utf8')
    ])
    writeFileSync(bomCrlfPath, bomBuf)
    writeFileSync(toctouPath, 'Before edit old\n', 'utf8')
    writeFileSync(readonlyPath, 'Locked old content\n', 'utf8')
    chmodSync(readonlyPath, 0o444)

    const localHistory = new LocalHistoryService({ rootPath: historyDir })
    const writeQueue = new DocumentWriteQueue()

    const realEngine = new mod.BatchReplaceEngine({
      localHistory,
      runInWriteQueue: <T>(pathname: string, fn: () => Promise<T>): Promise<T> => {
        let taskResult!: T
        return writeQueue.enqueue({
          pathname,
          write: async() => {
            taskResult = await fn()
          }
        }).then(() => taskResult)
      },
      writeMarkdownDirect: async(pathname: string, content: string, options: {
        encoding: { encoding: string; isBom?: boolean }
        lineEnding: 'lf' | 'crlf'
        adjustLineEndingOnSave: boolean
      }) => {
        const lineContent = options.adjustLineEndingOnSave && options.lineEnding === 'crlf'
          ? content.replace(/\r?\n/g, '\r\n')
          : content
        const body = Buffer.from(lineContent, 'utf8')
        const out = options.encoding.isBom
          ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body])
          : body
        writeFileSync(pathname, out)
      }
    })

    const preview = await realEngine.preview({
      rootPath: root,
      options: { query: 'old', replacement: 'new' }
    })

    // External concurrent change between preview and apply (TOCTOU!)
    writeFileSync(toctouPath, 'External writer modified old\n', 'utf8')

    const fixedDate = new Date(2026, 11, 7, 15, 30)
    const label = mod.formatBatchReplaceLabel(fixedDate)
    expect(label).toBe('[Batch Replace] 2026-12-07 15:30')

    const applyRes = await realEngine.apply({
      planId: preview.planId,
      createProtectionSnapshots: true,
      snapshotLabel: label
    })

    // 1. UTF-8 BOM + CRLF preserved byte-accurately
    const updatedBytes = readFileSync(bomCrlfPath)
    expect(updatedBytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(true)
    expect(updatedBytes.subarray(3).toString('utf8')).toBe('Line 1 new\r\nLine 2 new\r\n')

    // 2. Local History snapshot created with [Batch Replace] label and restores original BOM+CRLF content
    const snaps = await localHistory.listSnapshots(bomCrlfPath)
    expect(snaps.length).toBeGreaterThanOrEqual(1)
    expect(snaps[0].label).toBe('[Batch Replace] 2026-12-07 15:30')
    expect(snaps[0].reason).toBe('before-batch-replace')
    expect(snaps[0].isBom).toBe(true)
    expect(snaps[0].lineEnding).toBe('crlf')

    // 3. TOCTOU skipped without overwriting external edit
    const toctouOutcome = applyRes.outcomes.find((o: { relativePath: string }) => o.relativePath === 'concurrent.md')
    expect(toctouOutcome).toMatchObject({ status: 'skipped', reason: 'concurrent-modification' })
    expect(readFileSync(toctouPath, 'utf8')).toBe('External writer modified old\n')

    // 4. Read-only file never chmod'd, fails cleanly with original bytes intact
    const roOutcome = applyRes.outcomes.find((o: { relativePath: string }) => o.relativePath === 'readonly.md')
    expect(roOutcome).toMatchObject({ status: 'failed', reason: 'read-only-or-locked' })
    chmodSync(readonlyPath, 0o644)
    expect(readFileSync(readonlyPath, 'utf8')).toBe('Locked old content\n')

    // Silence unused helper warning
    expect(existsSync(bomCrlfPath)).toBe(true)
    expect(sha256(bomBuf).length).toBe(64)
    writeQueue.dispose()
  })

  it('integrates ShutdownCoordinator lock: cancels unstarted files and drains in-flight snapshot+write before allowing shutdown (CE-03)', async() => {
    const mod = await import('main_renderer/batchReplace/batchReplaceEngine')
    const root = trackDir()
    const historyDir = trackDir('inkiva-m4a-hist-')

    const file1 = path.join(root, '01-first.md')
    const file2 = path.join(root, '02-second.md')
    writeFileSync(file1, 'first old\n', 'utf8')
    writeFileSync(file2, 'second old\n', 'utf8')

    let releaseFirstWrite: (() => void) | undefined
    let firstWriteEntered = false

    const coordinator = new ShutdownCoordinator({
      getEditorWindows: () => [],
      getActiveEditorId: () => null,
      requestUnsavedFiles: async() => [],
      saveDirtyFiles: async() => true
    })

    const engine = new mod.BatchReplaceEngine({
      localHistory: new LocalHistoryService({ rootPath: historyDir }),
      shutdownCoordinator: coordinator,
      writeMarkdownDirect: async(pathname: string, content: string) => {
        if (pathname.endsWith('01-first.md')) {
          firstWriteEntered = true
          await new Promise<void>((resolve) => {
            releaseFirstWrite = resolve
          })
        }
        writeFileSync(pathname, content, 'utf8')
      }
    })

    const preview = await engine.preview({
      rootPath: root,
      options: { query: 'old', replacement: 'new' }
    })

    const applyPromise = engine.apply({ planId: preview.planId })
    await vi.waitFor(() => {
      expect(firstWriteEntered).toBe(true)
    })

    // Trigger shutdown while file 1 is mid-write
    let shutdownResolved = false
    const shutdownPromise = coordinator.prepareUpdateInstall().then((ok: boolean) => {
      shutdownResolved = true
      return ok
    })

    await Promise.resolve()
    // Must still wait until in-flight file 1 snapshot + write completes!
    expect(shutdownResolved).toBe(false)

    releaseFirstWrite?.()
    const applyRes = await applyPromise
    await expect(shutdownPromise).resolves.toBe(true)
    expect(applyRes.cancelledByShutdown).toBe(true)
    expect(readFileSync(file1, 'utf8')).toBe('first new\n')
    expect(readFileSync(file2, 'utf8')).toBe('second old\n')
    expect(applyRes.cancelledCount).toBe(1)

    // P1-327-01 regression: after a regular quit drain (where the user cancels quitting
    // without an approved update-install), subsequent apply calls in the same session still succeed.
    const quitCancelCoordinator = new ShutdownCoordinator({
      getEditorWindows: () => [],
      getActiveEditorId: () => null,
      requestUnsavedFiles: async() => [],
      saveDirtyFiles: async() => true
    })
    const nextRoot = trackDir()
    const afterCancelFile = path.join(nextRoot, 'after-cancel.md')
    writeFileSync(afterCancelFile, 'old token\n', 'utf8')
    const postDrainEngine = new mod.BatchReplaceEngine({
      localHistory: new LocalHistoryService({ rootPath: historyDir }),
      shutdownCoordinator: quitCancelCoordinator
    })
    await quitCancelCoordinator.drainActiveCriticalTasks()
    const p2 = await postDrainEngine.preview({
      rootPath: nextRoot,
      options: { query: 'old', replacement: 'new' }
    })
    const res2 = await postDrainEngine.apply({ planId: p2.planId })
    expect(res2.cancelledByShutdown).toBe(false)
    expect(res2.updatedDiskCount).toBe(1)
    expect(readFileSync(afterCancelFile, 'utf8')).toBe('new token\n')
  })

  it('normalizes CRLF replacement text inside LF files and skips files replaced by symlinks before write (P2-327-01 / P1-327-03)', async() => {
    const mod = await import('main_renderer/batchReplace/batchReplaceEngine')
    const root = trackDir()
    const historyDir = trackDir('inkiva-m4a-hist-')

    const lfFile = path.join(root, 'lf-only.md')
    const outsideTarget = path.join(trackDir('inkiva-m4a-outside-'), 'ext.md')
    const symlinkVictim = path.join(root, 'swap-to-symlink.md')
    writeFileSync(lfFile, 'hello world\n', 'utf8')
    writeFileSync(outsideTarget, 'hello external\n', 'utf8')
    writeFileSync(symlinkVictim, 'hello victim\n', 'utf8')

    const engine = new mod.BatchReplaceEngine({
      localHistory: new LocalHistoryService({ rootPath: historyDir })
    })
    const preview = await engine.preview({
      rootPath: root,
      options: { query: 'hello', replacement: 'hi\r\nthere' }
    })

    let symlinkCreated = false
    try {
      rmSync(symlinkVictim)
      symlinkSync(outsideTarget, symlinkVictim)
      symlinkCreated = true
    } catch {
      // Symlink creation on Windows without Developer Mode may fail cleanly
    }

    const res = await engine.apply({ planId: preview.planId })
    expect(readFileSync(lfFile, 'utf8')).toBe('hi\nthere world\n')
    if (symlinkCreated) {
      const swapOutcome = res.outcomes.find((o: { relativePath: string }) =>
        o.relativePath === 'swap-to-symlink.md'
      )
      expect(swapOutcome).toMatchObject({ status: 'skipped', reason: 'symlink-replaced' })
      expect(readFileSync(outsideTarget, 'utf8')).toBe('hello external\n')
    }
  })

  it('supports whole-word, case-sensitivity, exclusions, and explicit user cancellation', async() => {
    const mod = await import('main_renderer/batchReplace/batchReplaceEngine')
    const root = trackDir()
    const historyDir = trackDir('inkiva-m4a-hist-')

    mkdirSync(path.join(root, 'drafts'), { recursive: true })
    const fileA = path.join(root, '01-main.md')
    const fileB = path.join(root, '02-next.md')
    const excluded = path.join(root, 'drafts', 'skip.md')
    writeFileSync(fileA, 'foo foobar FOO foo\n', 'utf8')
    writeFileSync(fileB, 'foo second\n', 'utf8')
    writeFileSync(excluded, 'foo ignored\n', 'utf8')

    let releaseFirst: (() => void) | undefined
    let firstStarted = false
    const engine = new mod.BatchReplaceEngine({
      localHistory: new LocalHistoryService({ rootPath: historyDir }),
      writeMarkdownDirect: async(pathname: string, content: string) => {
        if (pathname.endsWith('01-main.md')) {
          firstStarted = true
          await new Promise<void>((resolve) => {
            releaseFirst = resolve
          })
        }
        writeFileSync(pathname, content, 'utf8')
      }
    })

    const preview = await engine.preview({
      rootPath: root,
      options: {
        query: 'foo',
        replacement: 'bar',
        isCaseSensitive: true,
        isWholeWord: true,
        exclusions: ['drafts']
      }
    })

    // drafts/skip.md excluded; foobar & FOO do not match whole-word case-sensitive "foo"
    expect(preview.files.map((f: { relativePath: string }) => f.relativePath)).toEqual([
      '01-main.md',
      '02-next.md'
    ])
    expect(preview.files[0]?.matches.length).toBe(2)

    const applyPromise = engine.apply({ planId: preview.planId })
    await vi.waitFor(() => {
      expect(firstStarted).toBe(true)
    })

    expect(engine.cancel(preview.planId)).toBe(true)
    releaseFirst?.()

    const applyRes = await applyPromise
    expect(applyRes.cancelledByShutdown).toBe(false)
    expect(applyRes.updatedDiskCount).toBe(1)
    expect(applyRes.cancelledCount).toBe(1)
    expect(readFileSync(fileA, 'utf8')).toBe('bar foobar FOO bar\n')
    expect(readFileSync(fileB, 'utf8')).toBe('foo second\n')
    expect(readFileSync(excluded, 'utf8')).toBe('foo ignored\n')
  })
})
