import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  WorkspaceMemorySnapshotInput,
  WorkspaceViewMode
} from '@shared/types/workspaceExt'
import {
  createAtomicUserDataSidecarStore,
  type SidecarMetadataEntry,
  type SidecarMetadataStore
} from '../documentState/sidecarMetadataStore'

export const WORKSPACE_SWITCH_STORE_FILENAME = 'workspace-switch-memory-v1.json'
export const WORKSPACE_SWITCH_DEFAULT_MAX_ENTRIES = 30

export interface WorkspaceSwitchRecord extends SidecarMetadataEntry {
  realPath: string
  title: string
  pinned: boolean
  openTabs: string[]
  activeTabPath: string | null
  filterQuery: string
  viewMode: WorkspaceViewMode
  cursorLine: number | null
  sidebarCollapsed: boolean
}

const VALID_VIEW_MODES = new Set<WorkspaceViewMode>([
  'tree',
  'table',
  'kanban',
  'timeline',
  'gantt',
  'canvas'
])

const isValidSwitchRecord = (value: unknown): value is WorkspaceSwitchRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const rec = value as Record<string, unknown>
  return (
    typeof rec.realPath === 'string' &&
    rec.realPath.length > 0 &&
    typeof rec.updatedAt === 'number' &&
    Number.isFinite(rec.updatedAt) &&
    Array.isArray(rec.openTabs)
  )
}

const cloneSwitchRecord = (entry: WorkspaceSwitchRecord): WorkspaceSwitchRecord => ({
  ...entry,
  openTabs: [...entry.openTabs]
})

async function canonicalizeWorkspaceDir(workspaceRoot: string | null | undefined): Promise<string | null> {
  if (!workspaceRoot || typeof workspaceRoot !== 'string' || workspaceRoot.includes('\0')) {
    return null
  }
  try {
    const real = await fs.realpath(workspaceRoot)
    const stat = await fs.stat(real)
    if (!stat.isDirectory()) return null
    return process.platform === 'win32' ? real.toLowerCase() : real
  } catch {
    return null
  }
}

export interface WorkspaceSwitchStoreDeps {
  store: SidecarMetadataStore<WorkspaceSwitchRecord>
  maxEntries?: number
  now?: () => number
}

export const createWorkspaceSwitchStore = (deps: WorkspaceSwitchStoreDeps) => {
  const maxEntries = Math.max(1, deps.maxEntries ?? WORKSPACE_SWITCH_DEFAULT_MAX_ENTRIES)
  const now = deps.now ?? Date.now

  return {
    async recordSnapshot(
      workspaceRoot: string | null | undefined,
      input: WorkspaceMemorySnapshotInput = {}
    ): Promise<WorkspaceSwitchRecord | null> {
      const key = await canonicalizeWorkspaceDir(workspaceRoot)
      if (!key) return null

      let saved: WorkspaceSwitchRecord | null = null
      await deps.store.mutate((documents) => {
        const existing = documents.get(key)
        const nextViewMode: WorkspaceViewMode =
          input.viewMode && VALID_VIEW_MODES.has(input.viewMode)
            ? input.viewMode
            : existing?.viewMode ?? 'tree'

        const record: WorkspaceSwitchRecord = {
          realPath: key,
          title:
            typeof input.title === 'string' && input.title.trim()
              ? input.title.trim()
              : existing?.title ?? path.basename(key),
          pinned: typeof input.pinned === 'boolean' ? input.pinned : existing?.pinned ?? false,
          openTabs: Array.isArray(input.openTabs)
            ? input.openTabs.filter((t): t is string => typeof t === 'string')
            : existing?.openTabs ?? [],
          activeTabPath:
            input.activeTabPath !== undefined
              ? input.activeTabPath
              : existing?.activeTabPath ?? null,
          filterQuery:
            typeof input.filterQuery === 'string'
              ? input.filterQuery
              : existing?.filterQuery ?? '',
          viewMode: nextViewMode,
          cursorLine:
            input.cursorLine !== undefined ? input.cursorLine : existing?.cursorLine ?? null,
          sidebarCollapsed:
            typeof input.sidebarCollapsed === 'boolean'
              ? input.sidebarCollapsed
              : existing?.sidebarCollapsed ?? false,
          updatedAt: now()
        }

        documents.delete(key)
        documents.set(key, record)

        // Evict oldest unpinned entries first when exceeding maxEntries
        while (documents.size > maxEntries) {
          let victimKey: string | null = null
          let oldestUpdated = Number.POSITIVE_INFINITY
          for (const [k, v] of documents.entries()) {
            if (!v.pinned && v.updatedAt < oldestUpdated) {
              oldestUpdated = v.updatedAt
              victimKey = k
            }
          }
          if (!victimKey) {
            // All remaining entries are pinned: evict oldest entry except the just-saved key
            for (const [k, v] of documents.entries()) {
              if (k !== key && v.updatedAt < oldestUpdated) {
                oldestUpdated = v.updatedAt
                victimKey = k
              }
            }
          }
          if (!victimKey) break
          documents.delete(victimKey)
        }

        saved = cloneSwitchRecord(record)
        return true
      })

      return saved
    },

    async loadSnapshot(
      workspaceRoot: string | null | undefined
    ): Promise<WorkspaceSwitchRecord | null> {
      const key = await canonicalizeWorkspaceDir(workspaceRoot)
      if (!key) return null
      return await deps.store.get(key)
    },

    async listWorkspaces(): Promise<WorkspaceSwitchRecord[]> {
      const out: WorkspaceSwitchRecord[] = []
      await deps.store.mutate((documents) => {
        for (const entry of documents.values()) {
          out.push(cloneSwitchRecord(entry))
        }
        return false
      })
      // Pinned entries first, then newest updatedAt descending
      out.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
        return b.updatedAt - a.updatedAt
      })
      return out
    },

    async removeWorkspace(workspaceRoot: string | null | undefined): Promise<boolean> {
      const key = await canonicalizeWorkspaceDir(workspaceRoot)
      if (!key) return false
      return await deps.store.delete(key)
    }
  }
}

export type WorkspaceSwitchStore = ReturnType<typeof createWorkspaceSwitchStore>

let defaultStore: WorkspaceSwitchStore | null = null

export const getWorkspaceSwitchStore = (): WorkspaceSwitchStore => {
  if (!defaultStore) {
    // Lazy require avoids loading Electron binary inside Vitest unit tests
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { app: { getPath: (name: string) => string } }
    const filePath = path.join(electron.app.getPath('userData'), 'sidecar', WORKSPACE_SWITCH_STORE_FILENAME)
    const store = createAtomicUserDataSidecarStore<WorkspaceSwitchRecord>({
      filePath,
      version: 1,
      maxEntries: WORKSPACE_SWITCH_DEFAULT_MAX_ENTRIES,
      validateEntry: isValidSwitchRecord,
      cloneEntry: cloneSwitchRecord
    })
    defaultStore = createWorkspaceSwitchStore({ store })
  }
  return defaultStore
}
