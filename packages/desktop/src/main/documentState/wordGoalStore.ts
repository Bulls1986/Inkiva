import path from 'node:path'
import { app } from 'electron'
import type { WordGoalRecord, WordGoalSaveInput } from '@shared/types/wordGoal'
import {
  normalizeWordGoalTarget,
  normalizeWordGoalUnit
} from '@shared/wordGoal/wordGoalEngine'
import { fileIdentity } from './collapseStateStore'
import {
  createAtomicUserDataSidecarStore,
  type SidecarMetadataStore
} from './sidecarMetadataStore'

export const WORD_GOAL_STORE_NAMESPACE = 'word-goal-v1'
export const WORD_GOAL_MAX_ENTRIES = 500

export interface WordGoalStoreDeps {
  store: SidecarMetadataStore<WordGoalRecord>
  identity: (pathname: string) => Promise<string | null>
  now?: () => number
}

const isValidWordGoalRecord = (value: unknown): value is WordGoalRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const candidate = value as Record<string, unknown>
  if (typeof candidate.target !== 'number' || !Number.isFinite(candidate.target) || candidate.target < 1) {
    return false
  }
  if (candidate.unit !== 'words' && candidate.unit !== 'chars') return false
  if (typeof candidate.updatedAt !== 'number' || !Number.isFinite(candidate.updatedAt)) return false
  return true
}

const cloneWordGoalRecord = (entry: WordGoalRecord): WordGoalRecord => ({
  target: entry.target,
  unit: entry.unit,
  updatedAt: entry.updatedAt
})

export const createWordGoalStore = (deps: WordGoalStoreDeps) => {
  const now = deps.now ?? Date.now

  return {
    async load(pathname: string | null): Promise<WordGoalRecord | null> {
      if (!pathname) return null
      const id = await deps.identity(pathname)
      if (!id) return null
      return deps.store.get(id)
    },

    async save(pathname: string | null, input: WordGoalSaveInput): Promise<WordGoalRecord | null> {
      if (!pathname) return null
      const target = normalizeWordGoalTarget(input.target)
      if (target === null) return null
      const id = await deps.identity(pathname)
      if (!id) return null

      const record: WordGoalRecord = {
        target,
        unit: normalizeWordGoalUnit(input.unit),
        updatedAt: now()
      }
      await deps.store.set(id, record)
      return record
    },

    async clear(pathname: string | null): Promise<boolean> {
      if (!pathname) return false
      const id = await deps.identity(pathname)
      if (!id) return false
      return deps.store.delete(id)
    }
  }
}

export type WordGoalStore = ReturnType<typeof createWordGoalStore>

let defaultStore: WordGoalStore | null = null

export const getWordGoalStore = (): WordGoalStore => {
  if (!defaultStore) {
    const filePath = path.join(app.getPath('userData'), `${WORD_GOAL_STORE_NAMESPACE}.json`)
    const sidecar = createAtomicUserDataSidecarStore<WordGoalRecord>({
      filePath,
      version: 1,
      maxEntries: WORD_GOAL_MAX_ENTRIES,
      validateEntry: isValidWordGoalRecord,
      cloneEntry: cloneWordGoalRecord
    })
    defaultStore = createWordGoalStore({
      store: sidecar,
      identity: fileIdentity
    })
  }
  return defaultStore
}
