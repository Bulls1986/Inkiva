import { ipcMain } from 'electron'
import {
  NATIVE_OCR_CHANNELS,
  type NativeOcrCapabilityResult,
  type NativeOcrRecognizeRequest,
  type NativeOcrRecognizeResult
} from '@shared/types/nativeOcr'
import { sharedNativeOcrService } from '../nativeOcr/nativeOcrService'
import { resolveWindowWorkspaceRoot } from './workspaceRead'

export const registerNativeOcrHandlers = (): void => {
  ipcMain.handle(
    NATIVE_OCR_CHANNELS.recognizeImage,
    (event, request: NativeOcrRecognizeRequest): Promise<NativeOcrRecognizeResult> => {
      const trustedWorkspaceRoot = resolveWindowWorkspaceRoot(event)
      return sharedNativeOcrService.recognizeImage({
        ...(request ?? {}),
        imagePath: String(request?.imagePath ?? ''),
        workspaceRoot: trustedWorkspaceRoot
      })
    }
  )

  ipcMain.handle(
    NATIVE_OCR_CHANNELS.checkCapability,
    (): Promise<NativeOcrCapabilityResult> => sharedNativeOcrService.checkCapability()
  )
}
