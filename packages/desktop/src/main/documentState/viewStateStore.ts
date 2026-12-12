import path from 'node:path'
import { app } from 'electron'
import type {
  ViewStateLoadContext,
  ViewStateRecord,
  ViewStateSaveInput
} from '../../shared/types/viewState'
import { fileIdentity } from './collapseStateStore'
import {
  createAtomicUserDataSidecarStore,
  type SidecarMetadataStore
} from './sidecarMetadataStore'

export const VIEW_STATE_STORE_NAMESPACE = 'view-state-v1'
export const VIEW_STATE_MAX_ENTRIES = 500

export interface ViewStateStoreDeps {
  store: SidecarMetadataStore<ViewStateRecord>
  identity: (pathname: string) => Promise<string | null>
  now?: () => number
}

const isValidViewStateRecord = (value: unknown): value is ViewStateRecord => {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.scrollTop === 'number' &&
    Number.isFinite(candidate.scrollTop) &&
    candidate.scrollTop >= 0 &&
    typeof candidate.line === 'number' &&
    Number.isFinite(candidate.line) &&
    candidate.line >= 1 &&
    typeof candidate.column === 'number' &&
    Number.isFinite(candidate.column) &&
    candidate.column >= 1 &&
    typeof candidate.contentSha256 === 'string' &&
    typeof candidate.updatedAt === 'number' &&
    (candidate.anchorHeadingSlug === undefined || typeof candidate.anchorHeadingSlug === 'string')
  )
}

const resetToTop = (entry: ViewStateRecord): ViewStateRecord => ({
  scrollTop: 0,
  line: 1,
  column: 1,
  contentSha256: entry.contentSha256,
  updatedAt: entry.updatedAt
})

export function createViewStateStore(deps: ViewStateStoreDeps) {
  const now = deps.now ?? (() => Date.now())

  return {
    async load(
      pathname: string,
      context?: ViewStateLoadContext
    ): Promise<ViewStateRecord | null> {
      if (!pathname) return null
      const identity = await deps.identity(pathname)
      if (!identity) return null

      const entry = await deps.store.get(identity)
      if (!entry) return null

      if (
        context?.currentContentSha256 &&
        entry.contentSha256 !== context.currentContentSha256
      ) {
        return resetToTop(entry)
      }

      if (
        typeof context?.maxLine === 'number' &&
        (entry.line < 1 || entry.line > Math.max(1, context.maxLine))
      ) {
        return resetToTop(entry)
      }

      if (
        typeof context?.maxScrollTop === 'number' &&
        context.maxScrollTop >= 0 &&
        entry.scrollTop > context.maxScrollTop
      ) {
        return resetToTop(entry)
      }

      return entry
    },

    async save(
      pathname: string,
      input: ViewStateSaveInput
    ): Promise<ViewStateRecord | null> {
      if (!pathname) return null
      const identity = await deps.identity(pathname)
      if (!identity) return null

      const record: ViewStateRecord = {
        scrollTop: Math.max(0, Number.isFinite(input.scrollTop) ? input.scrollTop : 0),
        ...(input.anchorHeadingSlug ? { anchorHeadingSlug: input.anchorHeadingSlug } : {}),
        line: Math.max(1, Number.isFinite(input.line) ? Math.trunc(input.line) : 1),
        column: Math.max(1, Number.isFinite(input.column) ? Math.trunc(input.column) : 1),
        contentSha256: input.contentSha256 ?? '',
        updatedAt: now()
      }

      await deps.store.set(identity, record)
      return record
    },

    async rekey(previousKey: string, nextKey: string): Promise<boolean> {
      return deps.store.rekey(previousKey, nextKey)
    }
  }
}

export type ViewStateStore = ReturnType<typeof createViewStateStore>

let defaultStore: ViewStateStore | null = null

export function getViewStateStore(): ViewStateStore {
  if (!defaultStore) {
    const filePath = path.join(app.getPath('userData'), `${VIEW_STATE_STORE_NAMESPACE}.json`)
    const sidecarStore = createAtomicUserDataSidecarStore<ViewStateRecord>({
      filePath,
      version: 1,
      maxEntries: VIEW_STATE_MAX_ENTRIES,
      validateEntry: isValidViewStateRecord
    })
    defaultStore = createViewStateStore({
      store: sidecarStore,
      identity: (pathname) => fileIdentity(pathname)
    })
  }
  return defaultStore
}
