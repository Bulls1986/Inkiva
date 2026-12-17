import { ipcMain } from 'electron'
import { cleanClipboardHtmlToGfm } from '@shared/preflightExt/pasteAndImportConverter'
import {
  PREFLIGHT_EXT_CHANNELS,
  type ClipboardHtmlConvertRequest,
  type CreateCleanCopyRequest,
  type LocalHookRunRequest,
  type NotebookImportRequest,
  type StripImageExifRequest
} from '@shared/types/preflightExt'
import {
  createSanitizedCleanCopy,
  importNotebookFromWorkspace,
  stripImageExifInWorkspace
} from '../preflightExt/cleanCopyService'
import { loadProjectInkivaRc } from '../preflightExt/inkivaRcLoader'
import { sharedLocalHookService } from '../preflightExt/localHookService'
import { resolveWindowWorkspaceRoot } from './workspaceRead'

let registered = false

export function registerPreflightExtHandlers(): void {
  if (registered) return
  registered = true

  ipcMain.handle(
    PREFLIGHT_EXT_CHANNELS.convertClipboardHtml,
    async(_event, request: ClipboardHtmlConvertRequest) => {
      return cleanClipboardHtmlToGfm(request?.html ?? '')
    }
  )

  ipcMain.handle(
    PREFLIGHT_EXT_CHANNELS.importNotebook,
    async(event, request: NotebookImportRequest) => {
      const workspaceRoot = resolveWindowWorkspaceRoot(event)
      return await importNotebookFromWorkspace({
        workspaceRoot,
        targetPath: request?.targetPath ?? ''
      })
    }
  )

  ipcMain.handle(
    PREFLIGHT_EXT_CHANNELS.stripImageExif,
    async(event, request: StripImageExifRequest) => {
      const workspaceRoot = resolveWindowWorkspaceRoot(event)
      return await stripImageExifInWorkspace({
        workspaceRoot,
        targetPath: request?.targetPath ?? '',
        documentPath: request?.documentPath ?? null,
        readOnly: request?.readOnly
      })
    }
  )

  ipcMain.handle(
    PREFLIGHT_EXT_CHANNELS.createCleanCopy,
    async(event, request: CreateCleanCopyRequest) => {
      const workspaceRoot = resolveWindowWorkspaceRoot(event)
      return await createSanitizedCleanCopy({
        workspaceRoot,
        markdown: request?.markdown ?? '',
        outputPath: request?.outputPath ?? '',
        documentPath: request?.documentPath ?? null,
        readOnly: request?.readOnly
      })
    }
  )

  ipcMain.handle(PREFLIGHT_EXT_CHANNELS.loadProjectRules, async(event) => {
    const workspaceRoot = resolveWindowWorkspaceRoot(event)
    return await loadProjectInkivaRc(workspaceRoot)
  })

  ipcMain.handle(PREFLIGHT_EXT_CHANNELS.listTrustedHookDirs, async() => {
    return await sharedLocalHookService.listTrustedDirs()
  })

  ipcMain.handle(PREFLIGHT_EXT_CHANNELS.trustHookDir, async(event) => {
    const windowRoot = resolveWindowWorkspaceRoot(event)
    return await sharedLocalHookService.trustDir(windowRoot)
  })

  ipcMain.handle(
    PREFLIGHT_EXT_CHANNELS.revokeHookDir,
    async(event, explicitDir?: string | null) => {
      const windowRoot = resolveWindowWorkspaceRoot(event)
      const targetDir = windowRoot ?? explicitDir ?? null
      return await sharedLocalHookService.revokeDir(targetDir)
    }
  )

  ipcMain.handle(
    PREFLIGHT_EXT_CHANNELS.runLocalHook,
    async(event, request: LocalHookRunRequest) => {
      const workspaceRoot = resolveWindowWorkspaceRoot(event)
      return await sharedLocalHookService.runHook({
        ...request,
        workspaceRoot
      })
    }
  )
}
