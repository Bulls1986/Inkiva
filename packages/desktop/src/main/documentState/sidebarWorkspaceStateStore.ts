import fs, { promises as fsPromises } from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import type {
  SidebarWorkspaceStateEntry,
  SidebarWorkspaceStateSaveInput
} from '@shared/types/sidebarState'
import {
  createAtomicUserDataSidecarStore,
  type SidecarMetadataStore
} from './sidecarMetadataStore'

export const SIDEBAR_STATE_STORE_NAMESPACE = 'sidebar-workspace-state-v1'
export const SIDEBAR_STATE_MAX_ENTRIES = 200

export interface SidebarWorkspaceStateStoreDeps {
  store: SidecarMetadataStore<SidebarWorkspaceStateEntry>
  now?: () => number
}

const stripTrailingSeparators = (targetPath: string): string => {
  const parsed = path.parse(targetPath)
  if (targetPath === parsed.root) return targetPath
  return targetPath.replace(/[\\/]+$/, '')
}

const normalizeKeyForPlatform = (resolvedPath: string): string => {
  const cleaned = stripTrailingSeparators(resolvedPath)
  return process.platform === 'win32' ? cleaned.toLowerCase() : cleaned
}

export async function normalizeWorkspaceRoot(workspaceRoot: string): Promise<string | null> {
  if (!workspaceRoot || typeof workspaceRoot !== 'string') return null
  const resolved = path.resolve(workspaceRoot)
  try {
    const real = await fsPromises.realpath(resolved)
    return normalizeKeyForPlatform(real)
  } catch {
    return normalizeKeyForPlatform(resolved)
  }
}

export function normalizeWorkspaceRootSync(workspaceRoot: string): string | null {
  if (!workspaceRoot || typeof workspaceRoot !== 'string') return null
  const resolved = path.resolve(workspaceRoot)
  try {
    const real = fs.realpathSync(resolved)
    return normalizeKeyForPlatform(real)
  } catch {
    return normalizeKeyForPlatform(resolved)
  }
}

const resolveWithExistingAncestorRealpathSync = (absPath: string): string => {
  let current = absPath
  const trailingParts: string[] = []
  while (true) {
    try {
      const real = fs.realpathSync(current)
      return trailingParts.length > 0
        ? path.join(real, ...trailingParts.reverse())
        : real
    } catch {
      const parent = path.dirname(current)
      if (parent === current) {
        return absPath
      }
      trailingParts.push(path.basename(current))
      current = parent
    }
  }
}

const toRelativeWorkspacePath = (normalizedRoot: string, candidatePath: string): string | null => {
  if (!candidatePath || typeof candidatePath !== 'string' || candidatePath.includes('\0')) {
    return null
  }
  const absCandidate = path.isAbsolute(candidatePath)
    ? path.resolve(candidatePath)
    : path.resolve(normalizedRoot, candidatePath)
  const resolvedCandidate = resolveWithExistingAncestorRealpathSync(absCandidate)
  const rel = path.relative(
    normalizedRoot,
    process.platform === 'win32' ? resolvedCandidate.toLowerCase() : resolvedCandidate
  )
  // On Windows, preserve original case for relative path by computing against original root case
  const rawRel = path.relative(normalizedRoot, resolvedCandidate)
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) {
    return null
  }
  const posix = rawRel.split(path.sep).join('/')
  if (!posix || posix === '.' || posix.startsWith('../') || posix === '..') {
    return null
  }
  return posix
}

const normalizeRelativeList = (
  normalizedRoot: string,
  items: readonly string[] | undefined
): string[] => {
  if (!Array.isArray(items)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of items) {
    const rel = toRelativeWorkspacePath(normalizedRoot, item)
    if (!rel || seen.has(rel)) continue
    seen.add(rel)
    result.push(rel)
  }
  return result
}

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

export const isValidSidebarWorkspaceStateEntry = (
  value: unknown
): value is SidebarWorkspaceStateEntry => {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  return (
    isStringArray(candidate.favorites) &&
    isStringArray(candidate.collapsedFolders) &&
    (candidate.expandedFolders === undefined || isStringArray(candidate.expandedFolders)) &&
    typeof candidate.updatedAt === 'number'
  )
}

const cloneSidebarEntry = (entry: SidebarWorkspaceStateEntry): SidebarWorkspaceStateEntry => ({
  favorites: [...entry.favorites],
  collapsedFolders: [...entry.collapsedFolders],
  expandedFolders: [...(entry.expandedFolders ?? [])],
  updatedAt: entry.updatedAt
})

const pathExistsAs = async(absPath: string, kind: 'file' | 'directory'): Promise<boolean> => {
  try {
    const stats = await fsPromises.stat(absPath)
    return kind === 'file' ? stats.isFile() : stats.isDirectory()
  } catch {
    return false
  }
}

export function createSidebarWorkspaceStateStore(deps: SidebarWorkspaceStateStoreDeps) {
  const now = deps.now ?? (() => Date.now())

  return {
    async load(workspaceRoot: string): Promise<SidebarWorkspaceStateEntry | null> {
      const rootKey = await normalizeWorkspaceRoot(workspaceRoot)
      if (!rootKey) return null

      const entry = await deps.store.get(rootKey)
      if (!entry) return null

      const normalizedFavs = normalizeRelativeList(rootKey, entry.favorites)
      const normalizedCollapsed = normalizeRelativeList(rootKey, entry.collapsedFolders)
      const normalizedExpanded = normalizeRelativeList(rootKey, entry.expandedFolders)

      const [keptFavorites, keptCollapsed, keptExpanded] = await Promise.all([
        Promise.all(
          normalizedFavs.map(async(rel) =>
            (await pathExistsAs(path.resolve(rootKey, rel), 'file')) ? rel : null
          )
        ),
        Promise.all(
          normalizedCollapsed.map(async(rel) =>
            (await pathExistsAs(path.resolve(rootKey, rel), 'directory')) ? rel : null
          )
        ),
        Promise.all(
          normalizedExpanded.map(async(rel) =>
            (await pathExistsAs(path.resolve(rootKey, rel), 'directory')) ? rel : null
          )
        )
      ])

      const favorites = keptFavorites.filter((v): v is string => v !== null)
      const collapsedFolders = keptCollapsed.filter((v): v is string => v !== null)
      const expandedFolders = keptExpanded.filter((v): v is string => v !== null)

      const pruned =
        favorites.length !== entry.favorites.length ||
        collapsedFolders.length !== entry.collapsedFolders.length ||
        expandedFolders.length !== (entry.expandedFolders?.length ?? 0)

      const nextEntry: SidebarWorkspaceStateEntry = {
        favorites,
        collapsedFolders,
        expandedFolders,
        updatedAt: pruned ? now() : entry.updatedAt
      }

      if (pruned) {
        await deps.store.set(rootKey, nextEntry)
      }

      return nextEntry
    },

    async save(
      workspaceRoot: string,
      input: SidebarWorkspaceStateSaveInput
    ): Promise<SidebarWorkspaceStateEntry | null> {
      const rootKey = await normalizeWorkspaceRoot(workspaceRoot)
      if (!rootKey) return null

      const entry: SidebarWorkspaceStateEntry = {
        favorites: normalizeRelativeList(rootKey, input.favorites),
        collapsedFolders: normalizeRelativeList(rootKey, input.collapsedFolders),
        expandedFolders: normalizeRelativeList(rootKey, input.expandedFolders),
        updatedAt: now()
      }

      await deps.store.set(rootKey, entry)
      return entry
    },

    saveSync(workspaceRoot: string, input: SidebarWorkspaceStateSaveInput): boolean {
      const rootKey = normalizeWorkspaceRootSync(workspaceRoot)
      if (!rootKey) return false

      const entry: SidebarWorkspaceStateEntry = {
        favorites: normalizeRelativeList(rootKey, input.favorites),
        collapsedFolders: normalizeRelativeList(rootKey, input.collapsedFolders),
        expandedFolders: normalizeRelativeList(rootKey, input.expandedFolders),
        updatedAt: now()
      }

      return deps.store.saveSync(rootKey, entry)
    },

    async clear(workspaceRoot: string): Promise<boolean> {
      const rootKey = await normalizeWorkspaceRoot(workspaceRoot)
      if (!rootKey) return false
      return deps.store.delete(rootKey)
    }
  }
}

export type SidebarWorkspaceStateStore = ReturnType<typeof createSidebarWorkspaceStateStore>

let defaultStore: SidebarWorkspaceStateStore | null = null

export function getSidebarWorkspaceStateStore(): SidebarWorkspaceStateStore {
  if (!defaultStore) {
    const filePath = path.join(app.getPath('userData'), `${SIDEBAR_STATE_STORE_NAMESPACE}.json`)
    const sidecar = createAtomicUserDataSidecarStore<SidebarWorkspaceStateEntry>({
      filePath,
      version: 1,
      maxEntries: SIDEBAR_STATE_MAX_ENTRIES,
      validateEntry: isValidSidebarWorkspaceStateEntry,
      cloneEntry: cloneSidebarEntry
    })
    defaultStore = createSidebarWorkspaceStateStore({ store: sidecar })
  }
  return defaultStore
}
