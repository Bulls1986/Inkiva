import { reactive } from 'vue'
import {
  extractLowerExtension,
  isSkippedOcrExtension,
  isSupportedOcrBitmapExtension,
  toPlainNativeOcrRecognizeRequest,
  type NativeOcrAPI,
  type NativeOcrEngine,
  type NativeOcrRecognizeRequest,
  type NativeOcrRecognizeResult
} from '@shared/types/nativeOcr'

export const OCR_CAPSULE_AUTO_DISMISS_MS = 4000

export interface OcrCapsuleViewState {
  visible: boolean
  loading: boolean
  text: string
  engine: NativeOcrEngine
  durationMs: number
  imagePath: string
  copied: boolean
}

export interface OcrTriggerParams {
  imagePath: string
  documentPath?: string | null
  workspaceRoot?: string | null
  isEncryptedDocument?: boolean
}

export interface OcrCapsuleControllerOptions {
  recognizeImage?: (req: NativeOcrRecognizeRequest) => Promise<NativeOcrRecognizeResult>
  copyText?: (text: string) => Promise<void>
  autoDismissMs?: number
}

function getDefaultRecognizeImage():
  | ((req: NativeOcrRecognizeRequest) => Promise<NativeOcrRecognizeResult>)
  | undefined {
  return (globalThis as { window?: { nativeOcr?: NativeOcrAPI } }).window?.nativeOcr?.recognizeImage
}

async function defaultCopyText(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  const elec = (globalThis as { window?: { electron?: { clipboard?: { writeText?: (t: string) => void } } } })
    .window?.electron?.clipboard
  elec?.writeText?.(text)
}

export function buildMarkdownWithInsertedOcr(
  markdown: string,
  imagePath: string,
  ocrText: string
): string {
  const cleanText = ocrText.trim()
  if (!cleanText) return markdown
  const quoteLines = cleanText
    .split(/\r?\n/)
    .map((line) => (line.trim() ? `> ${line}` : '>'))
    .join('\n')

  const normalizedImage = imagePath.trim()
  const baseName = normalizedImage.split(/[\\/]/).pop() ?? ''
  const lines = markdown.split(/\r?\n/)
  let insertIndex = -1

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (!line.includes('![')) continue
    if (
      (normalizedImage && line.includes(normalizedImage)) ||
      (baseName && line.includes(baseName))
    ) {
      insertIndex = i
      break
    }
  }

  if (insertIndex === -1) {
    const prefix = markdown.endsWith('\n') || !markdown ? markdown : `${markdown}\n`
    return `${prefix}${prefix ? '\n' : ''}${quoteLines}\n`
  }

  const nextLines = [...lines]
  nextLines.splice(insertIndex + 1, 0, '', quoteLines)
  return nextLines.join('\n')
}

export function buildMarkdownWithImageAlt(
  markdown: string,
  imagePath: string,
  ocrText: string
): string {
  const singleLineAlt = ocrText
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[[\]]/g, '')
    .slice(0, 120)
  if (!singleLineAlt) return markdown

  const normalizedImage = imagePath.trim()
  const baseName = normalizedImage.split(/[\\/]/).pop() ?? ''
  const lines = markdown.split(/\r?\n/)
  let changed = false

  const nextLines = lines.map((line) => {
    if (changed || !line.includes('![')) return line
    if (
      !(normalizedImage && line.includes(normalizedImage)) &&
      !(baseName && line.includes(baseName))
    ) {
      return line
    }
    const updated = line.replace(/!\[[^\]]*\](\([^)]+\))/, `![${singleLineAlt}]$1`)
    if (updated !== line) {
      changed = true
    }
    return updated
  })

  return changed ? nextLines.join('\n') : markdown
}

export function createOcrCapsuleController(options: OcrCapsuleControllerOptions = {}) {
  const autoDismissMs = options.autoDismissMs ?? OCR_CAPSULE_AUTO_DISMISS_MS
  const state = reactive<OcrCapsuleViewState>({
    visible: false,
    loading: false,
    text: '',
    engine: 'none',
    durationMs: 0,
    imagePath: '',
    copied: false
  })

  let dismissTimer: ReturnType<typeof setTimeout> | null = null
  let paused = false
  let requestSerial = 0

  function clearTimer(): void {
    if (dismissTimer !== null) {
      clearTimeout(dismissTimer)
      dismissTimer = null
    }
  }

  function startTimer(): void {
    clearTimer()
    if (paused || !state.visible) return
    dismissTimer = setTimeout(() => {
      dismissTimer = null
      state.visible = false
    }, autoDismissMs)
  }

  function dismiss(): void {
    clearTimer()
    state.visible = false
    state.loading = false
    state.copied = false
  }

  function pauseDismiss(): void {
    paused = true
    clearTimer()
  }

  function resumeDismiss(): void {
    paused = false
    if (state.visible) {
      startTimer()
    }
  }

  async function triggerForImage(params: OcrTriggerParams): Promise<boolean> {
    const cleanPath = (params.imagePath ?? '').trim()
    if (!cleanPath || params.isEncryptedDocument) {
      return false
    }
    if (/^(https?:|data:|blob:)/i.test(cleanPath)) {
      return false
    }

    const ext = extractLowerExtension(cleanPath)
    if (isSkippedOcrExtension(ext) || !isSupportedOcrBitmapExtension(ext)) {
      return false
    }

    const recognize = options.recognizeImage ?? getDefaultRecognizeImage()
    if (!recognize) {
      return false
    }

    const serial = ++requestSerial
    state.loading = true
    try {
      const res = await recognize(
        toPlainNativeOcrRecognizeRequest({
          imagePath: cleanPath,
          documentPath: params.documentPath ?? null,
          workspaceRoot: params.workspaceRoot ?? null,
          isEncryptedDocument: Boolean(params.isEncryptedDocument)
        })
      )

      if (serial !== requestSerial) return false
      state.loading = false
      if (!res.ok || !res.text?.trim()) {
        return false
      }

      state.text = res.text.trim()
      state.engine = res.engine
      state.durationMs = res.durationMs
      state.imagePath = cleanPath
      state.copied = false
      state.visible = true
      paused = false
      startTimer()
      return true
    } catch {
      if (serial === requestSerial) {
        state.loading = false
      }
      return false
    }
  }

  async function copyExtractedText(): Promise<boolean> {
    if (!state.text) return false
    const copy = options.copyText ?? defaultCopyText
    await copy(state.text)
    state.copied = true
    return true
  }

  return {
    state,
    triggerForImage,
    pauseDismiss,
    resumeDismiss,
    copyExtractedText,
    dismiss
  }
}
