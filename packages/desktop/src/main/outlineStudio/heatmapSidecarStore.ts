import path from 'node:path'
import { formatUtcDateKey } from '@shared/outlineStudio/heatmapAndGoals'
import {
  createAtomicUserDataSidecarStore,
  type SidecarMetadataEntry,
  type SidecarMetadataStore
} from '../documentState/sidecarMetadataStore'

const HEATMAP_STORE_NAMESPACE = 'outline-studio-heatmap-v1'
const RECORD_VERSION = 1
const MAX_STORED_DAYS = 120

export interface WritingHeatmapRecord extends SidecarMetadataEntry {
  version: number
  workspaceKey: string
  dailyWords: Record<string, number>
}

const isWritingHeatmapRecord = (value: unknown): value is WritingHeatmapRecord => {
  if (!value || typeof value !== 'object') return false
  const rec = value as Record<string, unknown>
  return (
    typeof rec.updatedAt === 'number' &&
    typeof rec.version === 'number' &&
    typeof rec.workspaceKey === 'string' &&
    Boolean(rec.dailyWords) &&
    typeof rec.dailyWords === 'object' &&
    !Array.isArray(rec.dailyWords)
  )
}

const normalizeWorkspaceKey = (workspaceRoot: string | null | undefined): string | null => {
  if (!workspaceRoot || typeof workspaceRoot !== 'string' || !workspaceRoot.trim()) return null
  const resolved = path.resolve(workspaceRoot)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export class WritingHeatmapSidecarStore {
  private readonly store: SidecarMetadataStore<WritingHeatmapRecord>
  private readonly now: () => number

  constructor(options: { store: SidecarMetadataStore<WritingHeatmapRecord>; now?: () => number }) {
    this.store = options.store
    this.now = options.now ?? Date.now
  }

  async getCounts(workspaceRoot: string | null | undefined): Promise<Record<string, number>> {
    const key = normalizeWorkspaceKey(workspaceRoot)
    if (!key) return {}
    const entry = await this.store.get(key)
    return entry ? { ...entry.dailyWords } : {}
  }

  async recordDelta(
    workspaceRoot: string | null | undefined,
    input: { date?: string; addedWords: number }
  ): Promise<Record<string, number>> {
    const key = normalizeWorkspaceKey(workspaceRoot)
    const delta = Math.max(0, Math.round(input.addedWords || 0))
    if (!key) return {}
    if (delta === 0) return await this.getCounts(workspaceRoot)

    const nowMs = this.now()
    const dateKey =
      typeof input.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.date.trim())
        ? input.date.trim()
        : formatUtcDateKey(nowMs)

    let nextCounts: Record<string, number> = {}
    await this.store.mutate((documents) => {
      const existing = documents.get(key)
      const dailyWords = existing ? { ...existing.dailyWords } : {}
      dailyWords[dateKey] = Math.max(0, Math.round((dailyWords[dateKey] ?? 0) + delta))

      const sortedKeys = Object.keys(dailyWords).sort()
      if (sortedKeys.length > MAX_STORED_DAYS) {
        for (const oldKey of sortedKeys.slice(0, sortedKeys.length - MAX_STORED_DAYS)) {
          delete dailyWords[oldKey]
        }
      }

      nextCounts = dailyWords
      documents.set(key, {
        version: RECORD_VERSION,
        workspaceKey: key,
        dailyWords,
        updatedAt: nowMs
      })
      return true
    })

    return nextCounts
  }
}

let defaultHeatmapStore: WritingHeatmapSidecarStore | null = null

export function getWritingHeatmapStore(): WritingHeatmapSidecarStore {
  if (!defaultHeatmapStore) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { app: { getPath: (name: string) => string } }
    const sidecar = createAtomicUserDataSidecarStore<WritingHeatmapRecord>({
      filePath: path.join(electron.app.getPath('userData'), `${HEATMAP_STORE_NAMESPACE}.json`),
      version: RECORD_VERSION,
      validateEntry: isWritingHeatmapRecord
    })
    defaultHeatmapStore = new WritingHeatmapSidecarStore({ store: sidecar })
  }
  return defaultHeatmapStore
}
