import { ipcMain } from 'electron'
import {
  PREFLIGHT_CHANNELS,
  type PreflightLoadGlossaryRequest,
  type PreflightLoadGlossaryResult,
  type PreflightLocalTargetCheckRequest,
  type PreflightLocalTargetCheckResult
} from '@shared/types/preflight'
import { checkPreflightLocalTargets, loadProjectGlossary } from '../preflight/preflightService'
import { resolveWindowWorkspaceRoot } from './workspaceRead'

export const registerPreflightHandlers = (): void => {
  ipcMain.handle(
    PREFLIGHT_CHANNELS.checkLocalTargets,
    (_event, request: PreflightLocalTargetCheckRequest): Promise<PreflightLocalTargetCheckResult> =>
      checkPreflightLocalTargets(request)
  )

  ipcMain.handle(
    PREFLIGHT_CHANNELS.loadGlossary,
    (event, request: PreflightLoadGlossaryRequest): Promise<PreflightLoadGlossaryResult> => {
      const trustedWorkspaceRoot = resolveWindowWorkspaceRoot(event)
      return loadProjectGlossary({
        baseFilePath: request?.baseFilePath ?? null,
        workspaceRoot: trustedWorkspaceRoot
      })
    }
  )
}
