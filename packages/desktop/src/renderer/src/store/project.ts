import { ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { addFile, unlinkFile, addDirectory, unlinkDirectory, resortTree, updateFileMtime, pruneHiddenNodes, beginTreeBatch, endTreeBatch } from './treeCtrl'
import { isHiddenTreeItem } from '../components/sideBar/hiddenFiles'
import { usePreferencesStore } from './preferences'
import bus from '../bus'
import { create, paste, rename, type FileCreateType, type PasteOptions } from '../util/fileSystem'
import { PATH_SEPARATOR } from '../config'
import notice from '../services/notification'
import { t } from '../i18n'
import { runAssetsGuardedRename } from '../services/assetsRenameDialog'
import {
  openAssetsRenameRecoveryModal,
  shouldShowAssetsRenameRecoveryModal
} from '../services/assetsRenameRecovery'
import { documentRevisionSnapshots } from '../services/documentRevisionSnapshot'
import { getFileStateFromData } from './help'
import { useLayoutStore } from './layout'
import { useEditorStore } from './editor'
import { useRecentDocumentsStore } from './recentDocuments'
import { useSidebarStateStore } from './sidebarState'
import { useLinkRefactorStore } from './linkRefactor'
import { useNavigationHistoryStore } from './navigationHistory'
import { useViewMorphStore } from './viewMorph'
import { commitSessionManifest } from './bufferedState'
import { ProjectTreeEventBatcher } from '../util/projectTreeEventBatch'
import { isInlineFileData } from '../util/projectTreeEvents'
import type { TreeNode } from '../components/sideBar/types'
import type { FileChangeDetail } from '@shared/types/files'
import type { RenameRepairPathKind } from '@shared/types/documentIntelligence'

type ProjectTree = TreeNode
type TreeChange = FileChangeDetail

const normalizeProjectRoot = (pathname: string | null | undefined): string => {
  return pathname ? window.path.normalize(pathname) : ''
}

const createProjectRoot = (pathname: string): ProjectTree | null => {
  const normalizedPathname = normalizeProjectRoot(pathname)
  if (!normalizedPathname) return null

  let name = window.path.basename(normalizedPathname)
  if (!name) {
    // Root directory such as "/" or "C:\"
    name = normalizedPathname
  }

  return {
    pathname: normalizedPathname,
    name,
    isDirectory: true,
    isFile: false,
    isMarkdown: false,
    folders: [],
    files: []
  }
}

interface BufferedProjectState {
  rootDirectory: string
}

const createBufferedProjectState = (state: unknown): BufferedProjectState => {
  const s = (state || {}) as { rootDirectory?: string; projectTree?: { pathname?: string } }
  return {
    rootDirectory: normalizeProjectRoot(s.rootDirectory || s.projectTree?.pathname)
  }
}

interface OpenProjectOptions {
  scheduleBufferUpdate?: boolean
}

interface CreateCacheEntry {
  dirname: string
  type: 'file' | 'directory' | string
}

interface ClipboardEntry {
  type: 'copy' | 'cut' | string
  src: string
  pathKind?: RenameRepairPathKind
  dest?: string
}

interface PendingEvent {
  type: string
  change: TreeChange
}

export const useProjectStore = defineStore('project', () => {
  // Heterogeneous UI state: assigned file nodes, folder nodes, and the empty
  // "no selection" object/null across sidebar components; a single non-`any`
  // union breaks both the assignments and the field reads, so it stays a hatch.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const activeItem = ref<any>({})
  const createCache = ref<CreateCacheEntry | Record<string, never>>({})
  const newFileNameCache = ref<string>('')
  const renameCache = ref<string | null>(null)
  const renamePathKindCache = ref<RenameRepairPathKind>('file')
  const clipboard = ref<ClipboardEntry | null>(null)
  const projectTree = ref<ProjectTree | null>(null)
  const pendingTreeEvents = ref<PendingEvent[]>([])

  const preferencesStore = usePreferencesStore()
  const projectTreeEventBatcher = new ProjectTreeEventBatcher<PendingEvent>({
    onBeforeFlush: () => {
      if (projectTree.value) {
        beginTreeBatch(projectTree.value)
      }
    },
    process: (event) => {
      if (!projectTree.value) {
        pendingTreeEvents.value.push(event)
        return
      }
      _processTreeEvent(event.type, event.change)
    },
    onAfterFlush: () => {
      if (projectTree.value) {
        endTreeBatch(
          projectTree.value,
          String(preferencesStore.fileSortBy),
          String(preferencesStore.fileSortOrder)
        )
      }
    },
    onError: (error) => {
      if (window.electron?.process?.env?.NODE_ENV === 'development') {
        console.error('Failed to process a filesystem tree event:', error)
      }
    }
  })

  watch(
    [() => preferencesStore.fileSortBy, () => preferencesStore.fileSortOrder],
    ([sortBy, sortOrder]) => {
      if (projectTree.value) {
        resortTree(projectTree.value, String(sortBy), String(sortOrder))
      }
    }
  )

  watch(
    [() => preferencesStore.treeShowHiddenFiles, () => preferencesStore.preferencesHydrated],
    ([showHidden, hydrated]) => {
      if (hydrated !== false && !showHidden && projectTree.value) {
        pruneHiddenNodes(projectTree.value)
      }
    }
  )

  function OPEN_PROJECT(
    pathname: string,
    { scheduleBufferUpdate = true }: OpenProjectOptions = {}
  ): void {
    const layoutStore = useLayoutStore()
    const tree = createProjectRoot(pathname)
    if (!tree) return

    projectTree.value = tree
    useRecentDocumentsStore().RECORD_FOLDER(tree.pathname)
    useSidebarStateStore().hydrateWorkspace(tree.pathname).catch(() => undefined)
    useViewMorphStore().hydrateForWorkspace(tree.pathname).catch(() => undefined)

    const layout = {
      // Keep the current panel when a project is opened. On first launch the
      // layout store starts with the default TOC, so opening the project must
      // not immediately replace it with the files panel.
      rightColumn: layoutStore.rightColumn,
      showSideBar: true,
      showTabBar: true
    }
    layoutStore.SET_LAYOUT(layout, { scheduleBufferUpdate })
    layoutStore.DISPATCH_LAYOUT_MENU_ITEMS()

    // Replay events that arrived before projectTree was initialized through
    // the same bounded path as live watcher events.
    const pendingEvents = pendingTreeEvents.value
    pendingTreeEvents.value = []
    for (const event of pendingEvents) projectTreeEventBatcher.enqueue(event)

    if (scheduleBufferUpdate) {
      void commitSessionManifest()
    }
  }

  function CREATE_BUFFERED_STATE(): BufferedProjectState {
    return createBufferedProjectState({
      projectTree: projectTree.value
    })
  }

  function RESTORE_BUFFERED_STATE(state: unknown): void {
    const { rootDirectory } = createBufferedProjectState(state)
    if (rootDirectory) {
      if (projectTree.value?.pathname === rootDirectory) return
      OPEN_PROJECT(rootDirectory, { scheduleBufferUpdate: false })
    } else {
      projectTreeEventBatcher.clear()
      projectTree.value = null
      pendingTreeEvents.value = []
      useSidebarStateStore().hydrateWorkspace(null).catch(() => undefined)
      useViewMorphStore().hydrateForWorkspace(null).catch(() => undefined)
    }
  }

  function LISTEN_FOR_LOAD_PROJECT(): void {
    window.electron.ipcRenderer.on('mt::open-directory', (_e, pathname) => {
      OPEN_PROJECT(String(pathname))
    })
  }

  function LISTEN_FOR_UPDATE_PROJECT(): void {
    window.electron.ipcRenderer.on('mt::update-object-tree', (_e, payload) => {
      const { type, change } = (payload as { type: string; change: TreeChange }) ?? {}
      if (!projectTree.value) {
        pendingTreeEvents.value.push({ type, change })
        return
      }
      projectTreeEventBatcher.enqueue({ type, change })
    })
  }

  function _processTreeEvent(type: string, change: TreeChange): void {
    if (
      (type === 'add' || type === 'addDir') &&
      preferencesStore.preferencesHydrated !== false &&
      !preferencesStore.treeShowHiddenFiles &&
      change?.pathname &&
      isHiddenTreeItem(change.pathname, projectTree.value?.pathname)
    ) {
      return
    }
    const editorStore = useEditorStore()
    switch (type) {
      case 'add': {
        const { pathname, data, isMarkdown } = change
        addFile(projectTree.value!, change as Parameters<typeof addFile>[1], String(preferencesStore.fileSortBy), String(preferencesStore.fileSortOrder))
        if (isMarkdown && newFileNameCache.value && pathname === newFileNameCache.value) {
          if (isInlineFileData(data)) {
            const fileState = getFileStateFromData(data)
            editorStore.UPDATE_CURRENT_FILE(fileState)
          } else {
            // Directory scans deliberately carry metadata only. Ask the main
            // open-file path to load the just-created body instead of making
            // a 50K workspace scan read every Markdown file.
            window.electron.ipcRenderer.send('mt::open-file', pathname, {})
          }
          newFileNameCache.value = ''
        }
        break
      }
      case 'unlink':
        unlinkFile(projectTree.value!, change)
        editorStore.SET_SAVE_STATUS_WHEN_REMOVE(change)
        useSidebarStateStore().handlePathRemoved(change.pathname, false)
        break
      case 'addDir':
        addDirectory(projectTree.value!, change)
        break
      case 'unlinkDir':
        unlinkDirectory(projectTree.value!, change)
        editorStore.SET_SAVE_STATUS_WHEN_REMOVE({ pathname: change.pathname, isDirectory: true })
        useSidebarStateStore().handlePathRemoved(change.pathname, true)
        break
      case 'change':
        if (change?.mtimeMs !== undefined) {
          updateFileMtime(projectTree.value!, change as Parameters<typeof updateFileMtime>[1], String(preferencesStore.fileSortBy), String(preferencesStore.fileSortOrder))
        }
        break
      default:
        if (window.electron?.process?.env?.NODE_ENV === 'development') {
          console.log(`Unknown directory watch type: "${type}"`)
        }
        break
    }
    bus.emit('project-tree-changed', { type, change })
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function CHANGE_ACTIVE_ITEM(item: any): void {
    activeItem.value = item
  }

  function CHANGE_CLIPBOARD(data: ClipboardEntry | null): void {
    clipboard.value = data
  }

  function ASK_FOR_OPEN_PROJECT(): void {
    window.electron.ipcRenderer.send('mt::ask-for-open-project-in-sidebar')
  }

  function LISTEN_FOR_SIDEBAR_CONTEXT_MENU(): void {
    bus.on('SIDEBAR::show-in-folder', () => {
      const { pathname } = activeItem.value
      window.electron.shell.showItemInFolder(pathname)
    })
    bus.on('SIDEBAR::new', (type: unknown) => {
      const { pathname, isDirectory } = activeItem.value
      const dirname = isDirectory ? pathname : window.path.dirname(pathname)
      createCache.value = { dirname, type: String(type) }
      bus.emit('SIDEBAR::show-new-input')
    })
    bus.on('SIDEBAR::remove', () => {
      const { pathname } = activeItem.value
      window.electron.ipcRenderer.invoke('mt::fs-trash-item', pathname).catch((err) => {
        notice.notify({
          title: 'Error while deleting',
          type: 'error',
          message: err instanceof Error ? err.message : String(err)
        })
      })
    })
    bus.on('SIDEBAR::copy-cut', (type: unknown) => {
      const { pathname: src, isDirectory } = activeItem.value
      clipboard.value = {
        type: String(type),
        src,
        pathKind: isDirectory ? 'directory' : 'file'
      }
    })
    bus.on('SIDEBAR::paste', () => {
      const cb = clipboard.value
      const { pathname, isDirectory } = activeItem.value
      const dirname = isDirectory ? pathname : window.path.dirname(pathname)
      if (cb && cb.src) {
        cb.dest = dirname + PATH_SEPARATOR + window.path.basename(cb.src)

        if (window.path.normalize(cb.src) === window.path.normalize(cb.dest)) {
          notice.notify({
            title: 'Paste Forbidden',
            type: 'warning',
            message: 'Source and destination must not be the same.'
          })
          return
        }

        paste(cb as PasteOptions)
          .then(() => {
            if (cb.type === 'cut' && cb.dest) {
              const editorStore = useEditorStore()
              const recentStore = useRecentDocumentsStore()
              const pathKind = cb.pathKind ?? 'file'
              const src = cb.src
              const dest = cb.dest

              editorStore.RENAME_IF_NEEDED({ src, dest, pathKind })
              useNavigationHistoryStore().handlePathRenamed({ src, dest, pathKind })
              bus.emit('project-path-renamed', { src, dest, pathKind })
              window.electron.ipcRenderer.send('mt::window-change-file-path', { src, dest, pathKind })
              recentStore.MOVE_PATH({ src, dest, pathKind })
              useSidebarStateStore().handlePathRenamed(src, dest, pathKind === 'directory')
              void editorStore.REPAIR_MOVED_REFERENCES({ src, dest, pathKind })
              void useLinkRefactorStore().inspectAfterPathChange({
                fromPath: src,
                toPath: dest,
                pathKind
              })
              void window.documentIntelligence
                .moveHistoryPath({ fromPath: src, toPath: dest, pathKind })
                .catch((error) => {
                  notice.notify({
                    title: 'File moved with history warning',
                    type: 'warning',
                    message:
                      'The move succeeded, but Local History could not be reassociated. ' +
                      `The existing history remains protected at the old path. ${error instanceof Error ? error.message : String(error)}`
                  })
                })
            }
            clipboard.value = null
          })
          .catch((err) => {
            notice.notify({
              title: 'Error while pasting',
              type: 'error',
              message: err instanceof Error ? err.message : String(err)
            })
          })
      }
    })
    bus.on('SIDEBAR::rename', () => {
      const { pathname, isDirectory } = activeItem.value
      renameCache.value = pathname
      renamePathKindCache.value = isDirectory ? 'directory' : 'file'
      bus.emit('SIDEBAR::show-rename-input')
    })
    bus.on('SIDEBAR::toggle-favorite', () => {
      const { pathname, isFile } = activeItem.value ?? {}
      if (isFile && pathname) {
        useSidebarStateStore().toggleFavorite(pathname)
      }
    })
    bus.on('SIDEBAR::compare-with-file', () => {
      const { pathname, name, isFile } = activeItem.value ?? {}
      if (!isFile || !pathname) return
      void import('../services/compareFiles').then(({ compareDocumentWithPickedFile }) =>
        compareDocumentWithPickedFile({
          pathname: String(pathname),
          filename: typeof name === 'string' ? name : undefined
        })
      )
    })
    bus.on('SIDEBAR::book-export', () => {
      const { pathname, isDirectory } = activeItem.value ?? {}
      if (isDirectory && pathname) {
        bus.emit('open-book-export', { dirPath: String(pathname) })
      } else {
        bus.emit('open-book-export')
      }
    })
  }

  async function CREATE_FILE_DIRECTORY(name: string): Promise<void> {
    const cache = createCache.value as CreateCacheEntry
    const { dirname, type } = cache

    if (type === 'file' && !window.fileUtils.hasMarkdownExtension(name)) {
      name += '.md'
    }

    const fullName = `${dirname}/${name}`

    // Creating over an existing path would silently overwrite it (outputFile
    // truncates). Refuse instead of destroying the existing file (#1946).
    if (await window.fileUtils.pathExists(fullName)) {
      createCache.value = {}
      notice.notify({
        title: 'Error in Side Bar',
        type: 'error',
        message: `A ${type} named "${name}" already exists in this folder.`
      })
      return
    }

    create(fullName, type as FileCreateType)
      .then(() => {
        createCache.value = {}
        if (type === 'file') {
          newFileNameCache.value = fullName
        }
      })
      .catch((err) => {
        notice.notify({
          title: 'Error in Side Bar',
          type: 'error',
          message: err instanceof Error ? err.message : String(err)
        })
      })
  }

  async function RENAME_IN_SIDEBAR(name: string): Promise<void> {
    const editorStore = useEditorStore()
    const recentStore = useRecentDocumentsStore()
    const src = renameCache.value
    if (!src) return
    const pathKind = renamePathKindCache.value
    const dirname = window.path.dirname(src)
    const dest = dirname + PATH_SEPARATOR + name
    if (src === dest) {
      renameCache.value = null
      return
    }

    const finalizePostRename = (
      rewritten?: Parameters<typeof editorStore.APPLY_ASSETS_RENAME_RESULT>[0],
      options?: Parameters<typeof editorStore.APPLY_ASSETS_RENAME_RESULT>[1]
    ): void => {
      editorStore.RENAME_IF_NEEDED({ src, dest, pathKind })
      useNavigationHistoryStore().handlePathRenamed({ src, dest, pathKind })
      bus.emit('project-path-renamed', { src, dest, pathKind })
      window.electron.ipcRenderer.send('mt::window-change-file-path', { src, dest, pathKind })
      if (rewritten) {
        editorStore.APPLY_ASSETS_RENAME_RESULT?.(rewritten, options)
      }
      recentStore.MOVE_PATH({ src, dest, pathKind })
      useSidebarStateStore().handlePathRenamed(src, dest, pathKind === 'directory')
      void editorStore.REPAIR_MOVED_REFERENCES({ src, dest, pathKind })
      void useLinkRefactorStore().inspectAfterPathChange({
        fromPath: src,
        toPath: dest,
        pathKind
      })
      renameCache.value = null
      void window.documentIntelligence
        .moveHistoryPath({ fromPath: src, toPath: dest, pathKind })
        .catch((error) => {
          notice.notify({
            title: 'File renamed with history warning',
            type: 'warning',
            message:
              'The rename succeeded, but Local History could not be reassociated. ' +
              `The existing history remains protected at the old path. ${error instanceof Error ? error.message : String(error)}`
          })
        })
    }

    const performStandardRename = (): Promise<void> =>
      rename(src, dest)
        .then(() => {
          finalizePostRename()
        })
        .catch((error) => {
          renameCache.value = null
          notice.notify({
            title: 'Rename failed',
            type: 'error',
            message: error instanceof Error ? error.message : String(error)
          })
        })

    if (pathKind === 'file' && window.fileUtils.hasMarkdownExtension(src)) {
      editorStore.flushActiveEditor?.()
      const matchingTab = editorStore.tabs?.find((tab) =>
        window.fileUtils.isSamePathSync(tab.pathname, src)
      )
      let expectedRevisionBeforeExecute: number | undefined
      const outcome = await runAssetsGuardedRename({
        fromPath: src,
        toPath: dest,
        rootPath: projectTree.value?.pathname ?? null,
        openTabs: editorStore.GET_OPEN_TABS_FOR_ASSETS_CHECK?.() ?? [],
        onBeforeExecute: () => {
          if (matchingTab) {
            expectedRevisionBeforeExecute = documentRevisionSnapshots.currentRevision(matchingTab.id)
          }
        },
        fallbackRename: performStandardRename,
        onExecuted: (result) => {
          finalizePostRename(
            result,
            matchingTab
              ? { expectedRevision: expectedRevisionBeforeExecute, tabId: matchingTab.id }
              : undefined
          )
        },
        onAborted: (message, result) => {
          renameCache.value = null
          if (result && shouldShowAssetsRenameRecoveryModal(result)) {
            openAssetsRenameRecoveryModal(result)
            return
          }
          notice.notify({
            title: t('editor.assetsRename.abortedTitle'),
            type: 'error',
            message: result?.rewriteFailed
              ? t('editor.assetsRename.rollbackCompleteBody')
              : message
          })
        }
      })
      if (outcome === 'cancelled') {
        renameCache.value = null
      }
      return
    }

    await performStandardRename()
  }

  function OPEN_SETTING_WINDOW(): void {
    window.electron.ipcRenderer.send('mt::open-setting-window')
  }

  return {
    activeItem,
    createCache,
    newFileNameCache,
    renameCache,
    clipboard,
    projectTree,
    pendingTreeEvents,
    OPEN_PROJECT,
    CREATE_BUFFERED_STATE,
    RESTORE_BUFFERED_STATE,
    LISTEN_FOR_LOAD_PROJECT,
    LISTEN_FOR_UPDATE_PROJECT,
    CHANGE_ACTIVE_ITEM,
    CHANGE_CLIPBOARD,
    ASK_FOR_OPEN_PROJECT,
    LISTEN_FOR_SIDEBAR_CONTEXT_MENU,
    CREATE_FILE_DIRECTORY,
    RENAME_IN_SIDEBAR,
    OPEN_SETTING_WINDOW
  }
})
