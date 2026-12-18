import bus from '@/bus'
import type { ExportCenterOpenPayload } from './types'

interface UntypedBus {
  emit: (event: string, payload?: unknown) => void
  on: (event: string, handler: (payload: ExportCenterOpenPayload) => void) => void
  off: (event: string, handler: (payload: ExportCenterOpenPayload) => void) => void
}

const rawBus = bus as unknown as UntypedBus

export const emitOpenExportCenter = (payload: ExportCenterOpenPayload = { format: 'pdf' }): void => {
  rawBus.emit('open-export-center', payload)
}

export const onOpenExportCenter = (
  handler: (payload: ExportCenterOpenPayload) => void
): void => {
  rawBus.on('open-export-center', handler)
}

export const offOpenExportCenter = (
  handler: (payload: ExportCenterOpenPayload) => void
): void => {
  rawBus.off('open-export-center', handler)
}
