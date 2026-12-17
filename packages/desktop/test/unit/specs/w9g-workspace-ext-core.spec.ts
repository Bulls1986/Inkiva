import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Context } from '@inkiva/kernel'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  parseJsonCanvas,
  removeCanvasNode,
  serializeJsonCanvas,
  upsertCanvasEdge,
  upsertCanvasNode
} from '@shared/workspaceExt/jsonCanvasModel'
import {
  buildGanttTimeline,
  parseFrontmatterTaskFields,
  renderGanttSvg
} from '@shared/workspaceExt/ganttTimeline'
import {
  createWorkspaceExtPlugin,
  WORKSPACE_EXT_SERVICE_NAME,
  type WorkspaceExtService
} from '@shared/plugins/workspaceExt'
import { createAtomicUserDataSidecarStore } from '../../../src/main/documentState/sidecarMetadataStore'
import { documentEncryptionSessions } from '../../../src/main/encryption/encryptionSessionStore'
import {
  executeBatchRefactor,
  rollbackBatchRefactor
} from '../../../src/main/workspaceExt/batchRefactorService'
import {
  createWorkspaceSwitchStore,
  type WorkspaceSwitchRecord
} from '../../../src/main/workspaceExt/workspaceSwitchStore'

describe('Wave 9G Workspace Ext Core (BL-120 / BL-121 / BL-122 / BL-123)', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    vi.restoreAllMocks()
    documentEncryptionSessions.clearAll()
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('BL-120: validates JSON Canvas 1.0, blocks prototype pollution & file path escape, and mutates deterministically', () => {
    const validRaw = JSON.stringify({
      nodes: [
        { id: 'n1', type: 'text', x: 10, y: 20, width: 200, height: 100, text: '# Idea' },
        { id: 'n2', type: 'file', x: 300, y: 20, width: 240, height: 120, file: 'notes/design.md' }
      ],
      edges: [
        { id: 'e1', fromNode: 'n1', toNode: 'n2', fromSide: 'right', toSide: 'left', label: 'spec' }
      ]
    })

    const parsed = parseJsonCanvas(validRaw)
    expect(parsed.ok).toBe(true)
    expect(parsed.document?.nodes).toHaveLength(2)
    expect(parsed.document?.edges).toHaveLength(1)

    const updated = upsertCanvasEdge(
      upsertCanvasNode(parsed.document!, {
        id: 'n3',
        type: 'group',
        x: 0,
        y: 0,
        width: 600,
        height: 400,
        label: 'Wave 9'
      }),
      { id: 'e2', fromNode: 'n2', toNode: 'n3' }
    )
    expect(updated.nodes).toHaveLength(3)
    expect(updated.edges).toHaveLength(2)
    expect(removeCanvasNode(updated, 'n2').edges).toHaveLength(0)
    expect(serializeJsonCanvas(parsed.document!)).toContain('"fromNode": "n1"')

    // Reject prototype pollution keys
    const protoRaw = '{"nodes":[],"edges":[],"__proto__":{"polluted":true}}'
    const protoRes = parseJsonCanvas(protoRaw)
    expect(protoRes.ok).toBe(false)
    expect(protoRes.errorCode).toBe('PROTOTYPE_POLLUTION')

    const nestedProto = JSON.stringify({
      nodes: [{ id: 'n1', type: 'text', x: 0, y: 0, width: 100, height: 50, constructor: {} }],
      edges: []
    })
    expect(parseJsonCanvas(nestedProto).errorCode).toBe('PROTOTYPE_POLLUTION')

    // Reject file path escape / traversal / absolute path
    const escapeRaw = JSON.stringify({
      nodes: [{ id: 'bad', type: 'file', x: 0, y: 0, width: 100, height: 50, file: '../../etc/passwd' }],
      edges: []
    })
    const escapeRes = parseJsonCanvas(escapeRaw)
    expect(escapeRes.ok).toBe(false)
    expect(escapeRes.errorCode).toBe('PATH_ESCAPE')

    const absRaw = JSON.stringify({
      nodes: [{ id: 'bad2', type: 'file', x: 0, y: 0, width: 100, height: 50, file: '/Users/alice/secret.md' }],
      edges: []
    })
    expect(parseJsonCanvas(absRaw).errorCode).toBe('PATH_ESCAPE')
  })

  it('BL-121: computes Gantt timeline & conflicts from frontmatter and escapes SVG output safely', () => {
    const mdA = '---\nstart: 2026-12-01\ndue: 2026-12-05\nstatus: done\n---\n\n# Milestone A'
    const mdB = '---\nstart: 2026-12-04\ndue: 2026-12-10\ndependsOn: [task-a]\n---\n\n# Milestone B'
    const parsedA = parseFrontmatterTaskFields(mdA, 'task-a', 'Design <script>alert(1)</script>')
    const parsedB = parseFrontmatterTaskFields(mdB, 'task-b', 'Build "Engine 3"')

    expect(parsedA).not.toBeNull()
    expect(parsedB?.dependsOn).toEqual(['task-a'])

    const model = buildGanttTimeline(
      [
        parsedA!,
        parsedB!,
        { id: 'task-c', title: 'Overdue Task', start: '2026-12-01', due: '2026-12-12', status: 'in-progress' }
      ],
      { todayIso: '2026-12-15' }
    )
    expect(model.bars).toHaveLength(3)
    expect(model.conflicts.some((c) => c.taskId === 'task-b' && c.reason === 'dependency-overlap')).toBe(true)
    expect(model.bars.find((b) => b.id === 'task-c')?.overdue).toBe(true)

    const svg = renderGanttSvg(model)
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(svg).not.toContain('<script>')
  })

  it('BL-122: enforces mandatory atomic snapshot before refactor, aborts on snapshot failure, rolls back, skips BL-075/BL-058 & symlinks, preserves body', async() => {
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl122-ws-'))
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl122-out-'))
    const snapshotRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl122-snap-'))
    tempDirs.push(workspace, outsideDir, snapshotRoot)

    const noteA = path.join(workspace, 'note-a.md')
    const noteEncrypted = path.join(workspace, 'locked.md')
    const noteReadOnly = path.join(workspace, 'readonly.md')
    const outsideFile = path.join(outsideDir, 'outside.md')

    const originalNoteA = '---\ntags: [draft]\nold_owner: Alice\n---\n\nSee [[TargetDoc|Target]] and ![[diagram.png]]\n\n```md\nPreserve [[InsideFence]] untouched\n```\n'
    fs.writeFileSync(noteA, originalNoteA)
    fs.writeFileSync(noteEncrypted, '---\nold_owner: Bob\n---\n\nSecret [[Link]]')
    fs.writeFileSync(noteReadOnly, '---\nold_owner: Carol\n---\n\nRO [[Link]]')
    fs.writeFileSync(outsideFile, '---\nold_owner: Eve\n---\n\nOutside [[Link]]')
    fs.symlinkSync(outsideFile, path.join(workspace, 'sym-escape.md'))

    documentEncryptionSessions.markEncryptedPath(noteEncrypted)

    // Failure to create snapshot MUST abort with zero writes on disk
    const aborted = await executeBatchRefactor({
      workspaceRoot: workspace,
      snapshotBaseDir: snapshotRoot,
      readOnlyPaths: [noteReadOnly],
      rules: [{ kind: 'wikilink-to-markdown' }],
      createSnapshotHook: async() => {
        throw new Error('Disk full while creating snapshot')
      }
    })
    expect(aborted.ok).toBe(false)
    expect(aborted.errorCode).toBe('SNAPSHOT_FAILED')
    expect(aborted.modifiedFiles).toHaveLength(0)
    expect(fs.readFileSync(noteA, 'utf8')).toBe(originalNoteA)

    // Successful execution creates snapshot first, updates eligible files cleanly, skips locked/readonly/symlink
    const execResult = await executeBatchRefactor({
      workspaceRoot: workspace,
      snapshotBaseDir: snapshotRoot,
      readOnlyPaths: [noteReadOnly],
      rules: [
        { kind: 'frontmatter-rename-key', fromKey: 'old_owner', toKey: 'owner' },
        { kind: 'wikilink-to-markdown' }
      ]
    })
    expect(execResult.ok).toBe(true)
    expect(execResult.snapshotId).toBeTruthy()
    expect(execResult.modifiedFiles).toEqual([fs.realpathSync(noteA)])
    expect(execResult.skippedEncryption).toContain(fs.realpathSync(noteEncrypted))
    expect(execResult.skippedReadOnly).toContain(fs.realpathSync(noteReadOnly))

    const updatedA = fs.readFileSync(noteA, 'utf8')
    expect(updatedA).toContain('owner: Alice')
    expect(updatedA).not.toContain('old_owner: Alice')
    expect(updatedA).toContain('[Target](./TargetDoc.md)')
    expect(updatedA).toContain('![diagram.png](./diagram.png)')
    // Fenced code span preserved untouched
    expect(updatedA).toContain('Preserve [[InsideFence]] untouched')
    // Locked, readonly, outside symlink untouched
    expect(fs.readFileSync(noteEncrypted, 'utf8')).toContain('Secret [[Link]]')
    expect(fs.readFileSync(noteReadOnly, 'utf8')).toContain('RO [[Link]]')
    expect(fs.readFileSync(outsideFile, 'utf8')).toContain('Outside [[Link]]')

    // Atomic rollback restores byte-for-byte original file
    const rollback = await rollbackBatchRefactor({
      workspaceRoot: workspace,
      snapshotBaseDir: snapshotRoot,
      snapshotId: execResult.snapshotId!
    })
    expect(rollback.ok).toBe(true)
    expect(rollback.restoredFiles).toEqual([fs.realpathSync(noteA)])
    expect(fs.readFileSync(noteA, 'utf8')).toBe(originalNoteA)
  })

  it('BL-123 & @inkiva/kernel plugin: persists workspace memory atomically in userData with LRU & zero startup scan', async() => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl123-state-'))
    const ws1 = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-ws1-'))
    const ws2 = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-ws2-'))
    const ws3 = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-ws3-'))
    tempDirs.push(stateDir, ws1, ws2, ws3)

    let tick = 100
    const sidecar = createAtomicUserDataSidecarStore<WorkspaceSwitchRecord>({
      filePath: path.join(stateDir, 'workspace-switch-memory.json'),
      validateEntry: (v): v is WorkspaceSwitchRecord =>
        Boolean(v && typeof v === 'object' && typeof (v as { realPath?: unknown }).realPath === 'string'),
      cloneEntry: (v) => ({ ...v, openTabs: [...v.openTabs] })
    })
    const switchStore = createWorkspaceSwitchStore({
      store: sidecar,
      maxEntries: 2,
      now: () => (tick += 10)
    })

    await switchStore.recordSnapshot(ws1, {
      title: 'Project Alpha',
      pinned: true,
      openTabs: ['README.md'],
      activeTabPath: 'README.md',
      filterQuery: 'status:todo',
      viewMode: 'kanban'
    })
    await switchStore.recordSnapshot(ws2, {
      title: 'Project Beta',
      openTabs: ['notes.md'],
      filterQuery: '#tag',
      viewMode: 'gantt'
    })
    await switchStore.recordSnapshot(ws3, {
      title: 'Project Gamma',
      openTabs: ['canvas.canvas'],
      viewMode: 'canvas'
    })

    // LRU cap = 2 keeps pinned ws1 + newest ws3 (evicts unpinned ws2), pinned listed first
    const listed = await switchStore.listWorkspaces()
    expect(listed).toHaveLength(2)
    expect(listed[0].title).toBe('Project Alpha')
    expect(listed[0].pinned).toBe(true)
    expect(listed[1].title).toBe('Project Gamma')

    // Zero workspace pollution (state file exists only in stateDir, nothing written to ws1/ws3)
    expect(fs.readdirSync(ws1)).toHaveLength(0)
    expect(fs.readdirSync(ws3)).toHaveLength(0)

    const loadedAlpha = await switchStore.loadSnapshot(ws1)
    expect(loadedAlpha?.filterQuery).toBe('status:todo')
    expect(loadedAlpha?.viewMode).toBe('kanban')

    // @inkiva/kernel plugin starts disabled with zero startup scan
    const ctx = new Context()
    ctx.plugin(createWorkspaceExtPlugin())
    const pluginSvc = ctx.get(WORKSPACE_EXT_SERVICE_NAME) as WorkspaceExtService
    expect(pluginSvc.isEnabled()).toBe(false)
    expect(pluginSvc.parseCanvas('{"nodes":[],"edges":[]}').ok).toBe(true)
    ctx.dispose()
  })
})
