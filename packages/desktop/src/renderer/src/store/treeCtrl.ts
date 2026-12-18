import { toRaw } from 'vue'
import { getUniqueId } from '../util'
import { PATH_SEPARATOR } from '../config'
import { isHiddenTreeItem } from '../components/sideBar/hiddenFiles'

// Helper module (NOT a Pinia store): file-tree mutation helpers.

const naturalCompare = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

interface TreeFolder {
  id?: string
  pathname: string
  name: string
  isCollapsed?: boolean
  isDirectory: true
  isFile: false
  isMarkdown: false
  folders: TreeFolder[]
  files: TreeFile[]
}

interface TreeFile {
  id?: string
  pathname: string
  name: string
  birthTime?: number | Date
  mtimeMs?: number
  isDirectory: false
  isFile: true
  isMarkdown: boolean
}

type AddFileInput = Omit<TreeFile, 'id'>

const safeTime = (v: number | undefined): number => (v !== undefined && isFinite(v) ? v : 0)

const makeFileComparator = (sortBy: string, sortOrder: string) =>
  (a: TreeFile, b: TreeFile): number => {
    let result: number
    if (sortBy === 'created') {
      const aTime = a.birthTime instanceof Date ? a.birthTime.getTime() : safeTime(Number(a.birthTime))
      const bTime = b.birthTime instanceof Date ? b.birthTime.getTime() : safeTime(Number(b.birthTime))
      result = aTime - bTime
    } else if (sortBy === 'modified') {
      result = safeTime(a.mtimeMs) - safeTime(b.mtimeMs)
    } else {
      result = naturalCompare(a.name, b.name)
    }
    const ordered = sortOrder === 'desc' ? -result : result
    if (ordered !== 0) return ordered
    // Stable tie-breaker: natural name, then full pathname
    const byName = naturalCompare(a.name, b.name)
    return byName !== 0 ? byName : a.pathname.localeCompare(b.pathname)
  }

/**
 * Return all sub-directories relative to the root directory.
 */
const getSubdirectoriesFromRoot = (rootPath: string, pathname: string): string[] => {
  if (!window.path.isAbsolute(pathname)) {
    throw new Error('Invalid path!')
  }
  const relativePath = window.path.relative(rootPath, pathname)
  return relativePath ? relativePath.split(PATH_SEPARATOR) : []
}

const compareFoldersByName = (a: TreeFolder, b: TreeFolder): number =>
  naturalCompare(a.name, b.name)

const binaryInsertIndex = <T>(
  items: readonly T[],
  target: T,
  compare: (a: T, b: T) => number
): number => {
  let lo = 0
  let hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (compare(items[mid]!, target) <= 0) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  return lo
}

const insertSorted = <T>(
  items: T[],
  target: T,
  compare: (a: T, b: T) => number
): T => {
  const idx = binaryInsertIndex(items, target, compare)
  if (idx === items.length) {
    items.push(target)
  } else {
    items.splice(idx, 0, target)
  }
  return items[idx]!
}

interface FolderLookupCache {
  foldersByName: Map<string, TreeFolder>
  filesByName: Map<string, TreeFile>
}

const folderCacheMap = new WeakMap<object, FolderLookupCache>()

const getFolderCache = (folder: TreeFolder): FolderLookupCache => {
  const raw = toRaw(folder)
  let cache = folderCacheMap.get(raw)
  if (
    !cache ||
    cache.foldersByName.size !== folder.folders.length ||
    cache.filesByName.size !== folder.files.length
  ) {
    const foldersByName = new Map<string, TreeFolder>()
    for (const child of folder.folders) {
      foldersByName.set(child.name, child)
    }
    const filesByName = new Map<string, TreeFile>()
    for (const file of folder.files) {
      filesByName.set(file.name, file)
    }
    cache = { foldersByName, filesByName }
    folderCacheMap.set(raw, cache)
  }
  return cache
}

interface ActiveBatchState {
  dirtyFolderLists: Set<TreeFolder>
  dirtyFileLists: Set<TreeFolder>
}

const activeBatches = new WeakMap<object, ActiveBatchState>()

const flushPendingBatchSorts = (
  batch: ActiveBatchState,
  sortBy: string,
  sortOrder: string
): void => {
  for (const folder of batch.dirtyFolderLists) {
    folder.folders.sort(compareFoldersByName)
  }
  batch.dirtyFolderLists.clear()
  if (batch.dirtyFileLists.size > 0) {
    const comparator = makeFileComparator(sortBy, sortOrder)
    for (const folder of batch.dirtyFileLists) {
      folder.files.sort(comparator)
    }
    batch.dirtyFileLists.clear()
  }
}

/**
 * Begin deferring sort-on-insert for bulk cold-start / burst mutations on `tree`.
 */
export const beginTreeBatch = (tree: TreeFolder): void => {
  const raw = toRaw(tree)
  if (!activeBatches.has(raw)) {
    activeBatches.set(raw, {
      dirtyFolderLists: new Set(),
      dirtyFileLists: new Set()
    })
  }
}

/**
 * Flush and end a previously started batch on `tree`, sorting each touched folder once (O(F log F)).
 */
export const endTreeBatch = (
  tree: TreeFolder,
  sortBy: string = 'title',
  sortOrder: string = 'asc'
): void => {
  const raw = toRaw(tree)
  const batch = activeBatches.get(raw)
  if (!batch) return
  activeBatches.delete(raw)
  flushPendingBatchSorts(batch, sortBy, sortOrder)
}

const ensureSubdirectoryChain = (
  tree: TreeFolder,
  subDirectories: readonly string[],
  batch?: ActiveBatchState
): TreeFolder => {
  let currentPath = tree.pathname
  let currentFolder: TreeFolder = tree
  for (const directoryName of subDirectories) {
    const cache = getFolderCache(currentFolder)
    let childFolder = cache.foldersByName.get(directoryName)
    if (!childFolder) {
      const rawChild: TreeFolder = {
        id: getUniqueId(),
        pathname: `${currentPath}${PATH_SEPARATOR}${directoryName}`,
        name: directoryName,
        isCollapsed: true,
        isDirectory: true,
        isFile: false,
        isMarkdown: false,
        folders: [],
        files: []
      }
      if (batch) {
        currentFolder.folders.push(rawChild)
        childFolder = currentFolder.folders[currentFolder.folders.length - 1]!
        batch.dirtyFolderLists.add(currentFolder)
      } else {
        childFolder = insertSorted(currentFolder.folders, rawChild, compareFoldersByName)
      }
      cache.foldersByName.set(directoryName, childFolder)
    }

    currentPath = `${currentPath}${PATH_SEPARATOR}${directoryName}`
    currentFolder = childFolder
  }
  return currentFolder
}

const traverseExistingFolder = (
  tree: TreeFolder,
  subDirectories: readonly string[]
): TreeFolder | null => {
  let currentFolder: TreeFolder = tree
  for (const directoryName of subDirectories) {
    const childFolder = getFolderCache(currentFolder).foldersByName.get(directoryName)
    if (!childFolder) return null
    currentFolder = childFolder
  }
  return currentFolder
}

/**
 * Add a new file to the tree list.
 */
export const addFile = (tree: TreeFolder, file: AddFileInput, sortBy: string = 'title', sortOrder: string = 'asc'): void => {
  const { pathname, name } = file
  const dirname = window.path.dirname(pathname)
  const subDirectories = getSubdirectoriesFromRoot(tree.pathname, dirname)
  const batch = activeBatches.get(toRaw(tree))
  const currentFolder = ensureSubdirectoryChain(tree, subDirectories, batch)
  const cache = getFolderCache(currentFolder)

  // Add file to related directory.
  if (!cache.filesByName.has(name)) {
    const fileCopy: TreeFile = {
      id: getUniqueId(),
      birthTime: file.birthTime,
      mtimeMs: file.mtimeMs,
      isDirectory: file.isDirectory,
      isFile: file.isFile,
      isMarkdown: file.isMarkdown,
      name: file.name,
      pathname: file.pathname
    }

    let inserted: TreeFile
    if (batch) {
      currentFolder.files.push(fileCopy)
      inserted = currentFolder.files[currentFolder.files.length - 1]!
      batch.dirtyFileLists.add(currentFolder)
    } else {
      inserted = insertSorted(currentFolder.files, fileCopy, makeFileComparator(sortBy, sortOrder))
    }
    cache.filesByName.set(name, inserted)
  }
}

/**
 * Add a new directory to the tree list.
 */
export const addDirectory = (tree: TreeFolder, dir: { pathname: string }): void => {
  const subDirectories = getSubdirectoriesFromRoot(tree.pathname, dir.pathname)
  const batch = activeBatches.get(toRaw(tree))
  ensureSubdirectoryChain(tree, subDirectories, batch)
}

/**
 * Bulk-add files and directories during cold-start scan: O(1) Map dedup + append + single O(F log F) sort per folder.
 */
export const addTreeEntriesBatch = (
  tree: TreeFolder,
  entries: ReadonlyArray<{ type: 'add' | 'addDir'; change: AddFileInput | { pathname: string } }>,
  sortBy: string = 'title',
  sortOrder: string = 'asc'
): void => {
  if (entries.length === 0) return
  beginTreeBatch(tree)
  try {
    for (const entry of entries) {
      if (entry.type === 'add') {
        addFile(tree, entry.change as AddFileInput, sortBy, sortOrder)
      } else if (entry.type === 'addDir') {
        addDirectory(tree, entry.change)
      }
    }
  } finally {
    endTreeBatch(tree, sortBy, sortOrder)
  }
}

/**
 * Update a file's mtimeMs and re-insert it at the correct sorted position.
 * Called when a file-change event arrives so modified-time sort stays live.
 */
export const updateFileMtime = (
  tree: TreeFolder,
  file: { pathname: string; mtimeMs: number },
  sortBy: string,
  sortOrder: string
): void => {
  const activeBatch = activeBatches.get(toRaw(tree))
  if (activeBatch) {
    flushPendingBatchSorts(activeBatch, sortBy, sortOrder)
  }

  const dirname = window.path.dirname(file.pathname)
  const subDirectories = getSubdirectoriesFromRoot(tree.pathname, dirname)
  const currentFolder = traverseExistingFolder(tree, subDirectories)
  if (!currentFolder) return

  const fileName = window.path.basename(file.pathname)
  const cachedEntry = getFolderCache(currentFolder).filesByName.get(fileName)
  if (cachedEntry && cachedEntry.pathname === file.pathname) {
    cachedEntry.mtimeMs = file.mtimeMs
    if (sortBy !== 'modified') return
  }

  const index = currentFolder.files.findIndex((f) => f.pathname === file.pathname)
  if (index === -1) return

  const entry = currentFolder.files[index]!
  entry.mtimeMs = file.mtimeMs

  // Re-insert only if sorting by modified time — avoids unnecessary churn otherwise.
  if (sortBy === 'modified') {
    currentFolder.files.splice(index, 1)
    insertSorted(currentFolder.files, entry, makeFileComparator(sortBy, sortOrder))
  }
}

/**
 * Re-sort an already-populated tree in place when the sort preference changes.
 */
export const resortTree = (tree: TreeFolder, sortBy: string, sortOrder: string): void => {
  tree.files.sort(makeFileComparator(sortBy, sortOrder))
  tree.folders.sort(compareFoldersByName)
  for (const folder of tree.folders) {
    resortTree(folder, sortBy, sortOrder)
  }
}

/**
 * Remove the given file from the tree list.
 */
export const unlinkFile = (tree: TreeFolder, file: { pathname: string }): void => {
  const { pathname } = file
  const dirname = window.path.dirname(pathname)
  const subDirectories = getSubdirectoriesFromRoot(tree.pathname, dirname)
  const currentFolder = traverseExistingFolder(tree, subDirectories)
  if (!currentFolder) return

  const index = currentFolder.files.findIndex((f) => f.pathname === pathname)
  if (index !== -1) {
    const [removed] = currentFolder.files.splice(index, 1)
    if (removed) {
      getFolderCache(currentFolder).filesByName.delete(removed.name)
    }
  }
}

/**
 * Remove the given directory from the tree list.
 */
export const unlinkDirectory = (tree: TreeFolder, dir: { pathname: string }): void => {
  const { pathname } = dir
  const subDirectories = getSubdirectoriesFromRoot(tree.pathname, pathname)

  subDirectories.pop()
  const parentFolder = traverseExistingFolder(tree, subDirectories)
  if (!parentFolder) return

  const index = parentFolder.folders.findIndex((f) => f.pathname === pathname)
  if (index !== -1) {
    const [removed] = parentFolder.folders.splice(index, 1)
    if (removed) {
      getFolderCache(parentFolder).foldersByName.delete(removed.name)
      folderCacheMap.delete(toRaw(removed))
    }
  }
}

/**
 * Remove hidden dot-files and dot-directories from the tree in place while
 * keeping non-hidden folders and their expanded state intact.
 */
export const pruneHiddenNodes = (tree: TreeFolder, rootPathname: string = tree.pathname): void => {
  const cache = getFolderCache(tree)
  tree.files = tree.files.filter((file) => {
    const hidden = isHiddenTreeItem(file.pathname, rootPathname)
    if (hidden) cache.filesByName.delete(file.name)
    return !hidden
  })
  const keptFolders: TreeFolder[] = []
  for (const folder of tree.folders) {
    if (isHiddenTreeItem(folder.pathname, rootPathname)) {
      cache.foldersByName.delete(folder.name)
      folderCacheMap.delete(toRaw(folder))
      continue
    }
    pruneHiddenNodes(folder, rootPathname)
    keptFolders.push(folder)
  }
  tree.folders = keptFolders
}
