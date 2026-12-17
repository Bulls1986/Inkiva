import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { SidebarWorkspaceStateSaveInput } from '@shared/types/sidebarState'

const SAVE_DEBOUNCE_MS = 300

const normalizePath = (targetPath: string): string => {
  if (!targetPath) return ''
  const normalized = window.path?.normalize ? window.path.normalize(targetPath) : targetPath
  if (normalized.length <= 1 || /^[A-Za-z]:[\\/]?$/.test(normalized)) {
    return normalized
  }
  return normalized.replace(/[\\/]+$/, '')
}

const joinFromRelative = (root: string, relPosix: string): string => {
  const segments = relPosix.split('/').filter(Boolean)
  if (segments.length === 0) return root
  if (window.path?.join) {
    return window.path.join(root, ...segments)
  }
  return `${root}/${segments.join('/')}`.replace(/\/+/g, '/')
}

const isDescendantOrSame = (candidate: string, target: string, isDirectory: boolean): boolean => {
  if (candidate === target) return true
  if (!isDirectory) return false
  return candidate.startsWith(`${target}/`) || candidate.startsWith(`${target}\\`)
}

const rewritePathPrefix = (
  candidate: string,
  oldPrefix: string,
  newPrefix: string,
  isDirectory: boolean
): string => {
  if (candidate === oldPrefix) return newPrefix
  if (!isDirectory) return candidate
  if (candidate.startsWith(`${oldPrefix}/`) || candidate.startsWith(`${oldPrefix}\\`)) {
    return `${newPrefix}${candidate.slice(oldPrefix.length)}`
  }
  return candidate
}

export const useSidebarStateStore = defineStore('sidebarState', () => {
  const workspaceRoot = ref<string | null>(null)
  const favorites = ref<string[]>([])
  const collapsedFolders = ref<Set<string>>(new Set())
  const expandedFolders = ref<Set<string>>(new Set())
  const favoritesSectionCollapsed = ref(false)
  const hydrating = ref(false)

  let hydrationSerial = 0
  let pendingSaveTimer: ReturnType<typeof setTimeout> | null = null
  let hasDirtyChanges = false

  const favoriteSet = computed(() => new Set(favorites.value))

  const clearPendingTimer = () => {
    if (pendingSaveTimer !== null) {
      clearTimeout(pendingSaveTimer)
      pendingSaveTimer = null
    }
  }

  const buildPayload = (): SidebarWorkspaceStateSaveInput => ({
    favorites: [...favorites.value],
    collapsedFolders: Array.from(collapsedFolders.value),
    expandedFolders: Array.from(expandedFolders.value)
  })

  const flushPendingSaveSync = () => {
    clearPendingTimer()
    if (!hasDirtyChanges || !workspaceRoot.value) {
      hasDirtyChanges = false
      return
    }
    window.sidebarState?.saveSync?.(workspaceRoot.value, buildPayload())
    hasDirtyChanges = false
  }

  const scheduleSave = () => {
    if (!workspaceRoot.value) return
    const targetRoot = workspaceRoot.value
    hasDirtyChanges = true
    clearPendingTimer()
    pendingSaveTimer = setTimeout(() => {
      pendingSaveTimer = null
      if (workspaceRoot.value !== targetRoot) return
      hasDirtyChanges = false
      window.sidebarState?.save?.(targetRoot, buildPayload()).catch(() => undefined)
    }, SAVE_DEBOUNCE_MS)
  }

  const hydrateWorkspace = async(nextRoot: string | null): Promise<void> => {
    const normalizedNext = nextRoot ? normalizePath(nextRoot) : null
    hydrationSerial += 1
    const serial = hydrationSerial

    if (hasDirtyChanges && workspaceRoot.value && workspaceRoot.value !== normalizedNext) {
      flushPendingSaveSync()
    } else {
      clearPendingTimer()
      hasDirtyChanges = false
    }

    workspaceRoot.value = normalizedNext
    favorites.value = []
    collapsedFolders.value = new Set()
    expandedFolders.value = new Set()

    if (!normalizedNext || !window.sidebarState?.load) {
      hydrating.value = false
      return
    }

    hydrating.value = true
    try {
      const loaded = await window.sidebarState.load(normalizedNext)
      if (serial !== hydrationSerial || !loaded) return

      favorites.value = Array.from(
        new Set(
          loaded.favorites
            .map((rel) => normalizePath(joinFromRelative(normalizedNext, rel)))
            .filter(Boolean)
        )
      )
      collapsedFolders.value = new Set(
        loaded.collapsedFolders
          .map((rel) => normalizePath(joinFromRelative(normalizedNext, rel)))
          .filter(Boolean)
      )
      expandedFolders.value = new Set(
        loaded.expandedFolders
          .map((rel) => normalizePath(joinFromRelative(normalizedNext, rel)))
          .filter(Boolean)
      )
    } catch {
      if (serial === hydrationSerial) {
        favorites.value = []
        collapsedFolders.value = new Set()
        expandedFolders.value = new Set()
      }
    } finally {
      if (serial === hydrationSerial) {
        hydrating.value = false
      }
    }
  }

  const isFavorite = (pathname: string): boolean => {
    const normalized = normalizePath(pathname)
    return normalized ? favoriteSet.value.has(normalized) : false
  }

  const setFavorite = (pathname: string, starred: boolean): boolean => {
    const normalized = normalizePath(pathname)
    if (!normalized) return false
    const exists = favoriteSet.value.has(normalized)
    if (starred && !exists) {
      favorites.value = [...favorites.value, normalized]
      scheduleSave()
      return true
    }
    if (!starred && exists) {
      favorites.value = favorites.value.filter((item) => item !== normalized)
      scheduleSave()
      return false
    }
    return exists
  }

  const toggleFavorite = (pathname: string): boolean => {
    return setFavorite(pathname, !isFavorite(pathname))
  }

  const toggleFavoritesSection = () => {
    favoritesSectionCollapsed.value = !favoritesSectionCollapsed.value
  }

  const setFolderCollapsed = (pathname: string, collapsed: boolean) => {
    const normalized = normalizePath(pathname)
    if (!normalized) return
    const nextCollapsed = new Set(collapsedFolders.value)
    const nextExpanded = new Set(expandedFolders.value)
    if (collapsed) {
      nextCollapsed.add(normalized)
      nextExpanded.delete(normalized)
    } else {
      nextExpanded.add(normalized)
      nextCollapsed.delete(normalized)
    }
    collapsedFolders.value = nextCollapsed
    expandedFolders.value = nextExpanded
    scheduleSave()
  }

  const handlePathRemoved = (pathname: string, isDirectory = false) => {
    const normalized = normalizePath(pathname)
    if (!normalized) return

    let changed = false
    const nextFavorites = favorites.value.filter((item) => {
      const drop = isDescendantOrSame(item, normalized, isDirectory)
      if (drop) changed = true
      return !drop
    })
    if (changed) {
      favorites.value = nextFavorites
    }

    if (isDirectory) {
      const nextCollapsed = new Set<string>()
      const nextExpanded = new Set<string>()
      let foldChanged = false
      for (const item of collapsedFolders.value) {
        if (isDescendantOrSame(item, normalized, true)) {
          foldChanged = true
        } else {
          nextCollapsed.add(item)
        }
      }
      for (const item of expandedFolders.value) {
        if (isDescendantOrSame(item, normalized, true)) {
          foldChanged = true
        } else {
          nextExpanded.add(item)
        }
      }
      if (foldChanged) {
        collapsedFolders.value = nextCollapsed
        expandedFolders.value = nextExpanded
        changed = true
      }
    }

    if (changed) {
      scheduleSave()
    }
  }

  const handlePathRenamed = (oldPath: string, newPath: string, isDirectory = false) => {
    const normalizedOld = normalizePath(oldPath)
    const normalizedNew = normalizePath(newPath)
    if (!normalizedOld || !normalizedNew || normalizedOld === normalizedNew) return

    let changed = false
    const nextFavorites: string[] = []
    const seen = new Set<string>()
    for (const item of favorites.value) {
      const mapped = rewritePathPrefix(item, normalizedOld, normalizedNew, isDirectory)
      if (mapped !== item) changed = true
      if (!seen.has(mapped)) {
        seen.add(mapped)
        nextFavorites.push(mapped)
      }
    }
    if (changed) {
      favorites.value = nextFavorites
    }

    if (isDirectory) {
      const nextCollapsed = new Set<string>()
      const nextExpanded = new Set<string>()
      let foldChanged = false
      for (const item of collapsedFolders.value) {
        const mapped = rewritePathPrefix(item, normalizedOld, normalizedNew, true)
        if (mapped !== item) foldChanged = true
        nextCollapsed.add(mapped)
      }
      for (const item of expandedFolders.value) {
        const mapped = rewritePathPrefix(item, normalizedOld, normalizedNew, true)
        if (mapped !== item) foldChanged = true
        nextExpanded.add(mapped)
      }
      if (foldChanged) {
        collapsedFolders.value = nextCollapsed
        expandedFolders.value = nextExpanded
        changed = true
      }
    }

    if (changed) {
      scheduleSave()
    }
  }

  return {
    workspaceRoot,
    favorites,
    collapsedFolders,
    expandedFolders,
    favoritesSectionCollapsed,
    hydrating,
    hydrateWorkspace,
    isFavorite,
    setFavorite,
    toggleFavorite,
    toggleFavoritesSection,
    setFolderCollapsed,
    handlePathRemoved,
    handlePathRenamed,
    flushPendingSaveSync
  }
})
