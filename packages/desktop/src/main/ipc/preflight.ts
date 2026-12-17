import { ipcMain } from 'electron'
import {
  PREFLIGHT_CHANNELS,
  type PreflightLocalTargetCheckRequest,
  type PreflightLocalTargetCheckResult
} from '@shared/types/preflight'
import { checkPreflightLocalTargets } from '../preflight/preflightService'

export const registerPreflightHandlers = (): void => {
  ipcMain.handle(
    PREFLIGHT_CHANNELS.checkLocalTargets,
    (_event, request: PreflightLocalTargetCheckRequest): Promise<PreflightLocalTargetCheckResult> =>
      checkPreflightLocalTargets(request)
  )
}
