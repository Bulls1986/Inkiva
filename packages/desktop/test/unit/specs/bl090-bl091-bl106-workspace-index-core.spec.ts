import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  WORKSPACE_INDEX_CHANNELS,
  toPlainDeleteStarredViewRequest,
  toPlainSaveStarredViewRequest,
  toPlainWorkspaceFrontmatterUpdateRequest,
  toPlainWorkspaceIndexScanRequest
} from '@shared/types/workspaceIndex'
import type { IpcInvokeChannels } from '@shared/types/ipc'
import { extractWorkspaceDocumentMetadata } from '@shared/workspaceIndex/documentParser'
import {
  buildWorkspaceKanbanColumns,
  buildWorkspaceTableRows,
  extractWorkspaceRelations,
  filterWorkspaceIndexEntries,
  parseUniversalFilterQuery
} from '@shared/workspaceIndex/queryAndViews'
import {
  scanWorkspaceIndex,
  updateWorkspaceFileFrontmatter
} from '../../../src/main/workspaceIndex/workspaceIndexService'
import { StarredViewsStore } from '../../../src/main/workspaceIndex/starredViewsStore'
import { createAtomicUserDataSidecarStore } from '../../../src/main/documentState/sidecarMetadataStore'
import { documentEncryptionSessions } from '../../../src/main/encryption/encryptionSessionStore'
import { encryptDocumentEnvelope } from '../../../src/main/encryption/documentEncryption'

describe('Wave 9C Engine 3 Core (BL-090 / BL-091 / BL-106)', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    vi.restoreAllMocks()
    documentEncryptionSessions.clearAll()
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('BL-090 + BL-106: parses metadata/outlinks cleanly, builds table & kanban models, and extracts backlinks/outlinks/shared tags', () => {
    const mdA = [
      '---',
      'title: Alpha Spec',
      'status: in-progress',
      'priority: P0',
      'tags: [architecture, engine-3]',
      '---',
      '',
      '# Alpha Overview',
      '',
      'See [Beta Design](./docs/beta.md#goals) and #release-blocker.',
      '',
      '- [ ] Finish core index',
      '- [x] Write contract types',
      '',
      '```ts',
      'const x = 1',
      '```',
      '',
      '![Diagram](./assets/arch.png)'
    ].join('\n')

    const mdB = [
      '---',
      'title: Beta Design',
      'status: draft',
      'priority: P1',
      'tags:',
      '  - architecture',
      '  - ux',
      '---',
      '',
      '# Goals',
      '',
      'Back to [Alpha](../alpha.md).'
    ].join('\n')

    const mdC = [
      '---',
      'title: Gamma Notes',
      'status: draft',
      'tags: [ux]',
      '---',
      '',
      'Independent note.'
    ].join('\n')

    const entryA = extractWorkspaceDocumentMetadata('alpha.md', mdA, { sizeBytes: 400, mtimeMs: 3000 })
    const entryB = extractWorkspaceDocumentMetadata('docs/beta.md', mdB, { sizeBytes: 250, mtimeMs: 2000 })
    const entryC = extractWorkspaceDocumentMetadata('gamma.md', mdC, { sizeBytes: 120, mtimeMs: 1000 })

    expect(entryA.title).toBe('Alpha Spec')
    expect(entryA.frontmatter.status).toBe('in-progress')
    expect(entryA.tags).toEqual(expect.arrayContaining(['architecture', 'engine-3', 'release-blocker']))
    expect(entryA.todoTotal).toBe(2)
    expect(entryA.todoOpen).toBe(1)
    expect(entryA.hasCodeBlocks).toBe(true)
    expect(entryA.hasImages).toBe(true)
    expect(entryA.outlinks).toContain('docs/beta.md')
    expect(entryB.outlinks).toContain('alpha.md')

    // Table rows sorted by priority ascending
    const rows = buildWorkspaceTableRows([entryC, entryB, entryA], {
      sortField: 'priority',
      sortOrder: 'asc'
    })
    expect(rows.map((r) => r.relativePath)).toEqual(['alpha.md', 'docs/beta.md', 'gamma.md'])

    // Kanban columns grouped by status
    const columns = buildWorkspaceKanbanColumns([entryA, entryB, entryC], 'status', [
      'draft',
      'in-progress'
    ])
    expect(columns.find((c) => c.key === 'draft')?.items.map((i) => i.relativePath)).toEqual([
      'docs/beta.md',
      'gamma.md'
    ])
    expect(columns.find((c) => c.key === 'in-progress')?.items.map((i) => i.relativePath)).toEqual([
      'alpha.md'
    ])

    // BL-106 backlinks / outlinks / shared-tag relations
    const relB = extractWorkspaceRelations([entryA, entryB, entryC], 'docs/beta.md')
    expect(relB.backlinks.map((b) => b.relativePath)).toEqual(['alpha.md'])
    expect(relB.outlinks.map((o) => o.relativePath)).toEqual(['alpha.md'])
    expect(relB.sharedTagDocs.map((s) => s.relativePath)).toEqual(
      expect.arrayContaining(['alpha.md', 'gamma.md'])
    )
    expect(relB.aiContextSummary).toContain('Backlinks')
  })

  it('BL-091: evaluates composite universal filter queries (@todo/@code/@images/#tag/status/modified/heading/keywords) and persists starred views atomically', async() => {
    const nowMs = Date.UTC(2026, 11, 17, 12, 0, 0)
    const threeDaysAgo = nowMs - 3 * 24 * 60 * 60 * 1000
    const twentyDaysAgo = nowMs - 20 * 24 * 60 * 60 * 1000

    const e1 = extractWorkspaceDocumentMetadata(
      'specs/engine3.md',
      '---\ntitle: Engine 3\nstatus: draft\ntags: [core]\n---\n# Architecture Plan\n- [ ] Task one\n```js\n1+1\n```\n![p](./a.png)',
      { sizeBytes: 100, mtimeMs: threeDaysAgo }
    )
    const e2 = extractWorkspaceDocumentMetadata(
      'specs/old.md',
      '---\ntitle: Legacy\nstatus: published\ntags: [core]\n---\n# Archive\n- [x] Done',
      { sizeBytes: 100, mtimeMs: twentyDaysAgo }
    )

    const parsed = parseUniversalFilterQuery(
      '@todo @code @images #core status:draft modified:7d heading:"Architecture" Plan',
      nowMs
    )
    expect(parsed.requireTodo).toBe(true)
    expect(parsed.requireCode).toBe(true)
    expect(parsed.requireImages).toBe(true)
    expect(parsed.tags).toEqual(['core'])
    expect(parsed.frontmatterFilters).toEqual([{ key: 'status', value: 'draft' }])
    expect(parsed.modifiedWithinMs).toBe(7 * 24 * 60 * 60 * 1000)
    expect(parsed.headingQueries).toEqual(['Architecture'])
    expect(parsed.keywords).toEqual(['Plan'])

    const matched = filterWorkspaceIndexEntries(
      [e1, e2],
      '@todo @code @images #core status:draft modified:7d heading:Architecture Plan',
      nowMs
    )
    expect(matched.map((e) => e.relativePath)).toEqual(['specs/engine3.md'])

    // Sidecar persistence using createAtomicUserDataSidecarStore
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-starred-'))
    tempDirs.push(tmpDir)
    const sidecarFile = path.join(tmpDir, 'starred-views.json')
    const store = new StarredViewsStore({
      store: createAtomicUserDataSidecarStore({ filePath: sidecarFile })
    })

    const saved = await store.saveView(tmpDir, {
      id: 'view-1',
      name: 'Active Drafts',
      query: '@todo status:draft modified:7d',
      sortField: 'mtimeMs',
      sortOrder: 'desc'
    })
    expect(saved.views).toHaveLength(1)
    expect(fs.existsSync(sidecarFile)).toBe(true)

    const listed = await store.listViews(tmpDir)
    expect(listed.map((v) => v.name)).toEqual(['Active Drafts'])

    const removed = await store.deleteView(tmpDir, 'view-1')
    expect(removed).toBe(true)
    expect(await store.listViews(tmpDir)).toHaveLength(0)
  })

  it('BL-090 scan & atomic frontmatter update: skips encrypted docs (BL-075), enforces body byte-fidelity (BL-018), blocks read-only (BL-058) & path escape', async() => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-widx-'))
    tempDirs.push(tmpRoot)
    const wsDir = path.join(tmpRoot, 'ws')
    const outsideDir = path.join(tmpRoot, 'outside')
    fs.mkdirSync(path.join(wsDir, 'sub'), { recursive: true })
    fs.mkdirSync(path.join(wsDir, 'node_modules', 'pkg'), { recursive: true })
    fs.mkdirSync(path.join(wsDir, '.hidden'), { recursive: true })
    fs.mkdirSync(outsideDir, { recursive: true })

    const bodyVerbatim = '\n# Heading\n\nBody line 1   with exact spacing.\r\nCustom footer.\n'
    const normalDocPath = path.join(wsDir, 'sub', 'note.md')
    const normalOriginal = ['---', 'status: draft', 'owner: team', '---'].join('\n') + bodyVerbatim
    fs.writeFileSync(normalDocPath, normalOriginal, 'utf8')

    // Encrypted document on disk (BL-075) + session path mark
    const encryptedDocPath = path.join(wsDir, 'secret-disk.md')
    const { envelope } = await encryptDocumentEnvelope('# Top Secret', 'pw-12345')
    fs.writeFileSync(encryptedDocPath, envelope, 'utf8')
    const sessionEncPath = path.join(wsDir, 'secret-session.md')
    fs.writeFileSync(sessionEncPath, '# Unlocked Session Doc', 'utf8')
    documentEncryptionSessions.markEncryptedPath(sessionEncPath)

    // Ignored dirs & outside symlink
    fs.writeFileSync(path.join(wsDir, 'node_modules', 'pkg', 'readme.md'), '# Ignore me', 'utf8')
    fs.writeFileSync(path.join(wsDir, '.hidden', 'secret.md'), '# Ignore hidden', 'utf8')
    const outsideDoc = path.join(outsideDir, 'outside.md')
    fs.writeFileSync(outsideDoc, '---\nstatus: outside\n---\nOutside body', 'utf8')
    fs.symlinkSync(outsideDoc, path.join(wsDir, 'escape.md'))

    const snapshot = await scanWorkspaceIndex({ workspaceRoot: wsDir, batchSize: 1 })
    expect(snapshot.skippedEncryptedCount).toBe(2)
    expect(snapshot.entries.map((e) => e.relativePath)).toEqual(['sub/note.md'])

    // Atomic frontmatter update preserves body bytes strictly (BL-018)
    const updateRes = await updateWorkspaceFileFrontmatter({
      workspaceRoot: wsDir,
      relativePath: 'sub/note.md',
      key: 'status',
      value: 'published'
    })
    expect(updateRes.ok).toBe(true)
    expect(updateRes.changed).toBe(true)
    const updatedText = fs.readFileSync(normalDocPath, 'utf8')
    expect(updatedText).toContain('status: published')
    expect(updatedText.endsWith(bodyVerbatim)).toBe(true)

    // Read-only guard (BL-058)
    const roRes = await updateWorkspaceFileFrontmatter({
      workspaceRoot: wsDir,
      relativePath: 'sub/note.md',
      key: 'status',
      value: 'archived',
      readOnly: true
    })
    expect(roRes.ok).toBe(false)
    expect(roRes.reason).toBe('read-only')

    // Encrypted document write blocked (BL-075)
    const encDiskWrite = await updateWorkspaceFileFrontmatter({
      workspaceRoot: wsDir,
      relativePath: 'secret-disk.md',
      key: 'status',
      value: 'leaked'
    })
    expect(encDiskWrite.ok).toBe(false)
    expect(encDiskWrite.reason).toBe('encrypted-blocked')

    const encSessWrite = await updateWorkspaceFileFrontmatter({
      workspaceRoot: wsDir,
      relativePath: 'secret-session.md',
      key: 'status',
      value: 'leaked'
    })
    expect(encSessWrite.ok).toBe(false)
    expect(encSessWrite.reason).toBe('encrypted-blocked')

    // Traversal & symlink escape blocked
    const travRes = await updateWorkspaceFileFrontmatter({
      workspaceRoot: wsDir,
      relativePath: '../outside/outside.md',
      key: 'status',
      value: 'pwned'
    })
    expect(travRes.ok).toBe(false)
    expect(travRes.reason).toBe('path-escape')

    const symRes = await updateWorkspaceFileFrontmatter({
      workspaceRoot: wsDir,
      relativePath: 'escape.md',
      key: 'status',
      value: 'pwned'
    })
    expect(symRes.ok).toBe(false)
    expect(symRes.reason).toBe('path-escape')
  })

  it('closes IPC contracts, structuredClone sanitizers, and enforces trusted window workspaceRoot in IPC handlers', async() => {
    expect(WORKSPACE_INDEX_CHANNELS.scanWorkspace).toBe('mt::workspace-index::scan')
    expect(WORKSPACE_INDEX_CHANNELS.updateFrontmatter).toBe('mt::workspace-index::update-frontmatter')
    expect(WORKSPACE_INDEX_CHANNELS.listStarredViews).toBe('mt::workspace-index::list-starred-views')
    expect(WORKSPACE_INDEX_CHANNELS.saveStarredView).toBe('mt::workspace-index::save-starred-view')
    expect(WORKSPACE_INDEX_CHANNELS.deleteStarredView).toBe('mt::workspace-index::delete-starred-view')

    type ScanArgs = IpcInvokeChannels['mt::workspace-index::scan']['args']
    type UpdateArgs = IpcInvokeChannels['mt::workspace-index::update-frontmatter']['args']
    type SaveViewArgs = IpcInvokeChannels['mt::workspace-index::save-starred-view']['args']
    type DelViewArgs = IpcInvokeChannels['mt::workspace-index::delete-starred-view']['args']

    const scanArgs: ScanArgs = [toPlainWorkspaceIndexScanRequest({ workspaceRoot: '/ws', maxFiles: 500 })]
    const updateArgs: UpdateArgs = [
      toPlainWorkspaceFrontmatterUpdateRequest({
        workspaceRoot: '/ws',
        relativePath: 'a.md',
        key: 'status',
        value: 'done'
      })
    ]
    const saveArgs: SaveViewArgs = [
      toPlainSaveStarredViewRequest({
        workspaceRoot: '/ws',
        view: { name: 'Todos', query: '@todo' }
      })
    ]
    const delArgs: DelViewArgs = [
      toPlainDeleteStarredViewRequest({ workspaceRoot: '/ws', viewId: 'v-1' })
    ]

    expect(() => structuredClone(scanArgs)).not.toThrow()
    expect(() => structuredClone(updateArgs)).not.toThrow()
    expect(() => structuredClone(saveArgs)).not.toThrow()
    expect(() => structuredClone(delArgs)).not.toThrow()

    vi.resetModules()
    const handlers = new Map<string, (event: unknown, req: unknown) => Promise<unknown>>()
    const scanMock = vi.fn().mockResolvedValue({
      workspaceRoot: '/trusted-ws',
      scannedAt: 1,
      totalFiles: 0,
      skippedEncryptedCount: 0,
      truncated: false,
      entries: []
    })
    const updateMock = vi.fn().mockResolvedValue({ ok: true, relativePath: 'a.md', changed: true })
    const resolveRootMock = vi.fn().mockReturnValue('/trusted-ws')

    vi.doMock('electron', () => ({
      ipcMain: {
        handle: (channel: string, listener: (event: unknown, req: unknown) => Promise<unknown>) => {
          handlers.set(channel, listener)
        }
      },
      app: { getPath: () => os.tmpdir() }
    }))
    vi.doMock('../../../src/main/ipc/workspaceRead', () => ({
      resolveWindowWorkspaceRoot: resolveRootMock
    }))
    vi.doMock('../../../src/main/workspaceIndex/workspaceIndexService', () => ({
      scanWorkspaceIndex: scanMock,
      updateWorkspaceFileFrontmatter: updateMock
    }))
    vi.doMock('../../../src/main/workspaceIndex/starredViewsStore', () => ({
      getStarredViewsStore: () => ({
        listViews: vi.fn().mockResolvedValue([]),
        saveView: vi.fn().mockResolvedValue({ views: [] }),
        deleteView: vi.fn().mockResolvedValue(true)
      })
    }))

    try {
      const { registerWorkspaceIndexHandlers } = await import('../../../src/main/ipc/workspaceIndex')
      registerWorkspaceIndexHandlers()

      const scanHandler = handlers.get(WORKSPACE_INDEX_CHANNELS.scanWorkspace)
      const updateHandler = handlers.get(WORKSPACE_INDEX_CHANNELS.updateFrontmatter)
      await scanHandler?.({ sender: { id: 1 } }, { workspaceRoot: '/etc/evil' })
      await updateHandler?.(
        { sender: { id: 1 } },
        { workspaceRoot: '/etc/evil', relativePath: 'a.md', key: 'status', value: 'ok' }
      )
      expect(scanMock).toHaveBeenCalledWith(expect.objectContaining({ workspaceRoot: '/trusted-ws' }))
      expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({ workspaceRoot: '/trusted-ws' }))
    } finally {
      vi.doUnmock('electron')
      vi.doUnmock('../../../src/main/ipc/workspaceRead')
      vi.doUnmock('../../../src/main/workspaceIndex/workspaceIndexService')
      vi.doUnmock('../../../src/main/workspaceIndex/starredViewsStore')
      vi.resetModules()
    }
  })
})
