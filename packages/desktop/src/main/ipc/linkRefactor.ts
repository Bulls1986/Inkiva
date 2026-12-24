import fs from 'node:fs'
import path from 'node:path'
import { ipcMain } from 'electron'
import {
  LINK_REFACTOR_CHANNELS,
  type LinkRefactorApplyRequest,
  type LinkRefactorInspectRequest
} from '@shared/types/linkRefactor'
import { LinkRefactorService } from '../linkRefactor/linkRefactorService'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'
import { getDocumentIntelligenceService } from './documentIntelligence'
import { resolveWindowWorkspaceRoot } from './workspaceRead'

export const isSameOrWithinTrustedRoot = (
  trustedRoot: string,
  candidatePath: string,
  platform: NodeJS.Platform = process.platform
): boolean => {
  const resolveReal = (target: string): string => {
    try {
      return fs.realpathSync(target)
    } catch {
      return path.resolve(target)
    }
  }
  const caseFold = platform === 'win32' || platform === 'darwin'
  const normalizedRoot = caseFold ? resolveReal(trustedRoot).toLowerCase() : resolveReal(trustedRoot)
  const normalizedCandidate = caseFold
    ? resolveReal(candidatePath).toLowerCase()
    : resolveReal(candidatePath)
  return (
    normalizedCandidate === normalizedRoot ||
    isPathWithinRealRoot(normalizedRoot, normalizedCandidate)
  )
}

let sharedService: LinkRefactorService | null = null

const getLinkRefactorService = (): LinkRefactorService => {
  if (!sharedService) {
    sharedService = new LinkRefactorService({
      createSnapshot: (request) => getDocumentIntelligenceService().createSnapshot(request)
    })
  }
  return sharedService
}

export const registerLinkRefactorHandlers = (): void => {
  const service = getLinkRefactorService()

  ipcMain.handle(
    LINK_REFACTOR_CHANNELS.inspect,
    (event, request: LinkRefactorInspectRequest) => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      if (!trustedRoot) {
        throw new Error('No trusted workspace root is associated with this window')
      }
      if (request.workspaceRoot && !isSameOrWithinTrustedRoot(trustedRoot, request.workspaceRoot)) {
        throw new Error('Requested link refactor workspace escapes trusted root')
      }
      return service.inspect({ ...request, workspaceRoot: trustedRoot })
    }
  )

  ipcMain.handle(
    LINK_REFACTOR_CHANNELS.apply,
    (event, request: LinkRefactorApplyRequest) => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      if (!trustedRoot) {
        throw new Error('No trusted workspace root is associated with this window')
      }
      if (request.workspaceRoot && !isSameOrWithinTrustedRoot(trustedRoot, request.workspaceRoot)) {
        throw new Error('Requested link refactor workspace escapes trusted root')
      }
      return service.apply({ ...request, workspaceRoot: trustedRoot })
    }
  )
}
