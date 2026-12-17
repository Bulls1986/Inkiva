import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { SaveStarredViewRequest, SaveStarredViewResult, StarredDynamicView } from '@shared/types/workspaceIndex'
import {
  createAtomicUserDataSidecarStore,
  type SidecarMetadataEntry,
  type SidecarMetadataStore
} from '../documentState/sidecarMetadataStore'

const STARRED_VIEWS_NAMESPACE = 'workspace-index-starred-views-v1'
const RECORD_VERSION = 1

export interface WorkspaceStarredViewsRecord extends SidecarMetadataEntry {
  version: number
  workspaceKey: string
  views: StarredDynamicView[]
}

const isStarredDynamicView = (value: unknown): value is StarredDynamicView => {
  if (!value || typeof value !== 'object') return false
  const rec = value as Record<string, unknown>
  return (
    typeof rec.id === 'string' &&
    typeof rec.name === 'string' &&
    typeof rec.query === 'string' &&
    typeof rec.createdAt === 'number' &&
    typeof rec.updatedAt === 'number'
  )
}

const isWorkspaceStarredViewsRecord = (value: unknown): value is WorkspaceStarredViewsRecord => {
  if (!value || typeof value !== 'object') return false
  const rec = value as Record<string, unknown>
  return (
    typeof rec.updatedAt === 'number' &&
    typeof rec.version === 'number' &&
    typeof rec.workspaceKey === 'string' &&
    Array.isArray(rec.views) &&
    rec.views.every(isStarredDynamicView)
  )
}

const normalizeWorkspaceKey = (workspaceRoot: string | null | undefined): string | null => {
  if (!workspaceRoot || typeof workspaceRoot !== 'string' || !workspaceRoot.trim()) return null
  const resolved = path.resolve(workspaceRoot)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export class StarredViewsStore {
  private readonly store: SidecarMetadataStore<WorkspaceStarredViewsRecord>
  private readonly now: () => number

  constructor(options: {
    store: SidecarMetadataStore<WorkspaceStarredViewsRecord>
    now?: () => number
  }) {
    this.store = options.store
    this.now = options.now ?? Date.now
  }

  async listViews(workspaceRoot: string | null | undefined): Promise<StarredDynamicView[]> {
    const key = normalizeWorkspaceKey(workspaceRoot)
    if (!key) return []
    const record = await this.store.get(key)
    return record ? record.views.map((v) => ({ ...v })) : []
  }

  async saveView(
    workspaceRoot: string | null | undefined,
    input: SaveStarredViewRequest['view']
  ): Promise<SaveStarredViewResult> {
    const key = normalizeWorkspaceKey(workspaceRoot)
    const name = input.name.trim()
    if (!key || !name) {
      return { views: await this.listViews(workspaceRoot) }
    }

    const timestamp = this.now()
    let updatedViews: StarredDynamicView[] = []

    await this.store.mutate((documents) => {
      const existing = documents.get(key)
      const currentViews = existing ? existing.views.map((v) => ({ ...v })) : []
      const targetId = input.id?.trim() || `view-${randomUUID()}`
      const existingIdx = currentViews.findIndex((v) => v.id === targetId)
      const existingEntry = existingIdx >= 0 ? currentViews[existingIdx] : undefined
      const nextView: StarredDynamicView = {
        id: targetId,
        name,
        query: input.query.trim(),
        ...(input.sortField ? { sortField: input.sortField } : {}),
        ...(input.sortOrder ? { sortOrder: input.sortOrder } : {}),
        ...(input.kanbanGroupField ? { kanbanGroupField: input.kanbanGroupField } : {}),
        createdAt: existingEntry ? existingEntry.createdAt : timestamp,
        updatedAt: timestamp
      }
      if (existingIdx >= 0) {
        currentViews[existingIdx] = nextView
      } else {
        currentViews.push(nextView)
      }
      updatedViews = currentViews
      documents.set(key, {
        version: RECORD_VERSION,
        workspaceKey: key,
        views: currentViews,
        updatedAt: timestamp
      })
      return true
    })

    return { views: updatedViews }
  }

  async deleteView(workspaceRoot: string | null | undefined, viewId: string): Promise<boolean> {
    const key = normalizeWorkspaceKey(workspaceRoot)
    const trimmedId = viewId.trim()
    if (!key || !trimmedId) return false

    let deleted = false
    const timestamp = this.now()

    await this.store.mutate((documents) => {
      const existing = documents.get(key)
      if (!existing) return false
      const filtered = existing.views.filter((v) => v.id !== trimmedId)
      if (filtered.length === existing.views.length) {
        return false
      }
      deleted = true
      documents.set(key, {
        ...existing,
        views: filtered,
        updatedAt: timestamp
      })
      return true
    })

    return deleted
  }
}

let defaultStarredViewsStore: StarredViewsStore | null = null

export function getStarredViewsStore(): StarredViewsStore {
  if (!defaultStarredViewsStore) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { app: { getPath: (name: string) => string } }
    const sidecar = createAtomicUserDataSidecarStore<WorkspaceStarredViewsRecord>({
      filePath: path.join(electron.app.getPath('userData'), `${STARRED_VIEWS_NAMESPACE}.json`),
      version: RECORD_VERSION,
      validateEntry: isWorkspaceStarredViewsRecord
    })
    defaultStarredViewsStore = new StarredViewsStore({ store: sidecar })
  }
  return defaultStarredViewsStore
}
