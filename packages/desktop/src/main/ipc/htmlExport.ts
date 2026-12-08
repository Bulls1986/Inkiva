import { ipcMain } from 'electron'
import {
  HTML_EXPORT_CHANNELS,
  type HtmlExportInspectRequest,
  type HtmlExportInspectResult
} from '@shared/types/htmlExport'
import { inspectHtmlExportAssets } from '../htmlExport/selfContainedHtml'

const validateInspectRequest = (payload: unknown): HtmlExportInspectRequest => {
  if (!payload || typeof payload !== 'object') {
    throw new TypeError('Invalid HTML export inspection payload')
  }
  const raw = payload as Record<string, unknown>
  if (!Array.isArray(raw.imageSources) || raw.imageSources.some((item) => typeof item !== 'string')) {
    throw new TypeError('imageSources must be an array of strings')
  }
  const mermaidCount = typeof raw.mermaidCount === 'number' && Number.isFinite(raw.mermaidCount)
    ? Math.max(0, Math.trunc(raw.mermaidCount))
    : 0
  const plantumlCount = typeof raw.plantumlCount === 'number' && Number.isFinite(raw.plantumlCount)
    ? Math.max(0, Math.trunc(raw.plantumlCount))
    : 0
  const baseHtmlBytes = typeof raw.baseHtmlBytes === 'number' && Number.isFinite(raw.baseHtmlBytes)
    ? Math.max(0, Math.trunc(raw.baseHtmlBytes))
    : 0

  return {
    baseDir: typeof raw.baseDir === 'string' ? raw.baseDir : null,
    imageSources: raw.imageSources,
    mermaidCount,
    plantumlCount,
    hasMath: Boolean(raw.hasMath),
    baseHtmlBytes
  }
}

export const registerHtmlExportHandlers = (): void => {
  ipcMain.handle(
    HTML_EXPORT_CHANNELS.inspect,
    async(_event, request: unknown): Promise<HtmlExportInspectResult> => {
      const validated = validateInspectRequest(request)
      return inspectHtmlExportAssets(validated)
    }
  )
}
