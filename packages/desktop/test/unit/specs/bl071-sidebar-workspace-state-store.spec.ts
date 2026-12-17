import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { SidebarWorkspaceStateEntry } from '@shared/types/sidebarState'

const tempDirs: string[] = []

const makeTempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl071-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('BL-071 sidebarWorkspaceStateStore', () => {
  it('persists favorites and folder collapse/expand state keyed by normalized workspaceRoot with zero .md pollution', async() => {
    const {
      createSidebarWorkspaceStateStore,
      isValidSidebarWorkspaceStateEntry
    } = await import(
      'main_renderer/documentState/sidebarWorkspaceStateStore'
    )
    const { createAtomicUserDataSidecarStore } = await import(
      'main_renderer/documentState/sidecarMetadataStore'
    )

    const userDataDir = makeTempDir()
    const workspaceDir = makeTempDir()
    const docsDir = path.join(workspaceDir, 'docs')
    const archiveDir = path.join(workspaceDir, 'archive')
    fs.mkdirSync(docsDir, { recursive: true })
    fs.mkdirSync(archiveDir, { recursive: true })
    const noteA = path.join(docsDir, 'intro.md')
    const noteB = path.join(workspaceDir, 'README.md')
    fs.writeFileSync(noteA, '# Intro\n')
    fs.writeFileSync(noteB, '# Readme\n')

    const sidecarPath = path.join(userDataDir, 'sidebar-workspace-state-v1.json')
    const sidecar = createAtomicUserDataSidecarStore<SidebarWorkspaceStateEntry>({
      filePath: sidecarPath,
      version: 1,
      maxEntries: 200,
      validateEntry: isValidSidebarWorkspaceStateEntry
    })
    const store = createSidebarWorkspaceStateStore({ store: sidecar })

    // Save using mixed path style (trailing slash on root, absolute child paths)
    await store.save(`${workspaceDir}${path.sep}`, {
      favorites: [noteA, noteB],
      collapsedFolders: [archiveDir],
      expandedFolders: [docsDir]
    })

    // Zero .md / .obsidian pollution in the workspace itself
    expect(fs.readdirSync(workspaceDir).sort()).toEqual(['README.md', 'archive', 'docs'])
    expect(fs.readFileSync(noteA, 'utf8')).toBe('# Intro\n')

    // Stored JSON on disk keeps relative POSIX paths only
    const rawSidecar = JSON.parse(fs.readFileSync(sidecarPath, 'utf8')) as {
      documents: Record<string, { favorites: string[]; collapsedFolders: string[]; expandedFolders: string[] }>
    }
    const keys = Object.keys(rawSidecar.documents)
    expect(keys).toHaveLength(1)
    expect(rawSidecar.documents[keys[0]]?.favorites).toEqual(['docs/intro.md', 'README.md'])
    expect(rawSidecar.documents[keys[0]]?.collapsedFolders).toEqual(['archive'])
    expect(rawSidecar.documents[keys[0]]?.expandedFolders).toEqual(['docs'])

    // Fresh store instance reloads using non-normalized root path
    const reloadedSidecar = createAtomicUserDataSidecarStore<SidebarWorkspaceStateEntry>({
      filePath: sidecarPath,
      version: 1,
      maxEntries: 200,
      validateEntry: isValidSidebarWorkspaceStateEntry
    })
    const reloadedStore = createSidebarWorkspaceStateStore({ store: reloadedSidecar })
    const loaded = await reloadedStore.load(workspaceDir)

    expect(loaded).not.toBeNull()
    expect(loaded?.favorites).toEqual(['docs/intro.md', 'README.md'])
    expect(loaded?.collapsedFolders).toEqual(['archive'])
    expect(loaded?.expandedFolders).toEqual(['docs'])
  })

  it('prunes deleted or escaped paths automatically on load and persists the cleaned entry', async() => {
    const {
      createSidebarWorkspaceStateStore,
      isValidSidebarWorkspaceStateEntry
    } = await import(
      'main_renderer/documentState/sidebarWorkspaceStateStore'
    )
    const { createAtomicUserDataSidecarStore } = await import(
      'main_renderer/documentState/sidecarMetadataStore'
    )

    const userDataDir = makeTempDir()
    const workspaceDir = makeTempDir()
    const outsideDir = makeTempDir()
    const aliveDir = path.join(workspaceDir, 'alive')
    const deletedDir = path.join(workspaceDir, 'deleted-dir')
    fs.mkdirSync(aliveDir, { recursive: true })
    fs.mkdirSync(deletedDir, { recursive: true })

    const aliveFile = path.join(aliveDir, 'keep.md')
    const deletedFile = path.join(workspaceDir, 'gone.md')
    const outsideFile = path.join(outsideDir, 'secret.md')
    fs.writeFileSync(aliveFile, '# Keep')
    fs.writeFileSync(deletedFile, '# Gone')
    fs.writeFileSync(outsideFile, '# Secret')

    const sidecarPath = path.join(userDataDir, 'sidebar-workspace-state-v1.json')
    const sidecar = createAtomicUserDataSidecarStore<SidebarWorkspaceStateEntry>({
      filePath: sidecarPath,
      version: 1,
      maxEntries: 200,
      validateEntry: isValidSidebarWorkspaceStateEntry
    })
    const store = createSidebarWorkspaceStateStore({ store: sidecar })

    await store.save(workspaceDir, {
      favorites: [aliveFile, deletedFile, outsideFile, '../outside.md'],
      collapsedFolders: [deletedDir],
      expandedFolders: [aliveDir, outsideDir]
    })

    // Delete file and folder before reopening workspace
    fs.unlinkSync(deletedFile)
    fs.rmdirSync(deletedDir)

    const loaded = await store.load(workspaceDir)
    expect(loaded).not.toBeNull()
    expect(loaded?.favorites).toEqual(['alive/keep.md'])
    expect(loaded?.collapsedFolders).toEqual([])
    expect(loaded?.expandedFolders).toEqual(['alive'])

    // Verify pruned state was persisted cleanly
    const persisted = await sidecar.get(fs.realpathSync(workspaceDir))
    expect(persisted?.favorites).toEqual(['alive/keep.md'])
    expect(persisted?.collapsedFolders).toEqual([])
  })

  it('isolates state across multiple workspaces and supports saveSync', async() => {
    const {
      createSidebarWorkspaceStateStore,
      isValidSidebarWorkspaceStateEntry
    } = await import(
      'main_renderer/documentState/sidebarWorkspaceStateStore'
    )
    const { createAtomicUserDataSidecarStore } = await import(
      'main_renderer/documentState/sidecarMetadataStore'
    )

    const userDataDir = makeTempDir()
    const wsA = makeTempDir()
    const wsB = makeTempDir()
    const fileA = path.join(wsA, 'a.md')
    const fileB = path.join(wsB, 'b.md')
    fs.writeFileSync(fileA, '# A')
    fs.writeFileSync(fileB, '# B')

    const sidecarPath = path.join(userDataDir, 'sidebar-workspace-state-v1.json')
    const sidecar = createAtomicUserDataSidecarStore<SidebarWorkspaceStateEntry>({
      filePath: sidecarPath,
      version: 1,
      maxEntries: 200,
      validateEntry: isValidSidebarWorkspaceStateEntry
    })
    const store = createSidebarWorkspaceStateStore({ store: sidecar })

    await store.save(wsA, {
      favorites: [fileA],
      collapsedFolders: [],
      expandedFolders: []
    })
    const synced = store.saveSync(wsB, {
      favorites: [fileB],
      collapsedFolders: [],
      expandedFolders: []
    })
    expect(synced).toBe(true)

    const loadedA = await store.load(wsA)
    const loadedB = await store.load(wsB)
    expect(loadedA?.favorites).toEqual(['a.md'])
    expect(loadedB?.favorites).toEqual(['b.md'])
  })
})
