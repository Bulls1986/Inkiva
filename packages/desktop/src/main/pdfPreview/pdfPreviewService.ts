import { getPdfPageOptions, type PdfPageSizeOptions } from './pageOptions'
import type {
  PdfDimensionRecordContext,
  PdfPreviewInvalidateReason,
  PdfPreviewMissingImageSummary
} from '@shared/types/pdfPreview'
import { getPageNumberPrintOptions } from './pageNumberTemplate'

/**
 * Owns the PDF artifact for one editor window: a single isolated print page
 * renders the document once, and the resulting bytes back both the on-screen
 * preview and the saved file (P1/P7).
 *
 * Two invariants drive the shape of this module:
 *  - a print page never runs two jobs: generations are serialized per service
 *    and the next page is created only after the previous one reported that it
 *    was destroyed (the v0.7.0 Windows spike crashed an Electron process when
 *    two printToPDF calls were submitted to one webContents);
 *  - a result that lost its turn (superseded, canceled, timed out) can never
 *    become the saved artifact, and the artifact is revalidated after the
 *    native save dialog returns.
 */

export interface PdfPrintPageLoadOptions {
  missingLabel?: string
  knownDimensions?: Record<string, { width: number, height: number }>
  expectedImageSources?: Array<{ sourceIdentity?: string, rawSrc?: string }>
  remoteImagePolicy?: 'respect' | 'allow-once'
  blockRemoteImages?: boolean
}

export interface PdfPrintPageResolvedDimension {
  index: number
  sourceUrl: string
  naturalWidth: number
  naturalHeight: number
  boxWidth: number
  boxHeight: number
}

export interface PdfPrintPageLoadResult {
  missingImages?: PdfPreviewMissingImageSummary[]
  selectedLocalPaths?: string[]
  resolvedDimensions?: PdfPrintPageResolvedDimension[]
}

export interface PdfPrintPage {
  loadHtml(html: string, options?: PdfPrintPageLoadOptions): Promise<void | PdfPrintPageLoadResult>
  printToPdf(options: Record<string, unknown>): Promise<Uint8Array>
  destroy(): Promise<void>
}

export interface PdfPreviewVersionKey {
  /** Renderer document revision the HTML was serialized from. */
  documentVersion: string
  /** Export settings revision (paper, margins, theme, header/footer, ...). */
  settingsVersion: string
  /** Snapshot of referenced images/CSS resources. */
  resourceVersion: string
}

/**
 * Content identity of one referenced local resource, captured at generation
 * time. `hash: null` means the file was not readable then; if it becomes
 * readable later the pages change, so the preview must go stale.
 */
export interface PdfPreviewResourceIdentity {
  path: string
  hash: string | null
}

export interface PdfPreviewPageLayoutOptions extends PdfPageSizeOptions {
  /** P5: draw "第 N / M 页" in Chromium's footer band. Off by default. */
  pageNumbers?: boolean
  /** Localized label pattern; `%page%`/`%total%` become the two numbers. */
  pageNumberPattern?: string
}

export interface PdfPreviewRequest extends PdfPreviewVersionKey {
  html: string
  pageOptions?: PdfPreviewPageLayoutOptions
  missingLabel?: string
  remoteImagePolicy?: 'respect' | 'allow-once'
  blockRemoteImages?: boolean
  knownDimensions?: Record<string, { width: number, height: number }>
  dimensionRecordContext?: PdfDimensionRecordContext
  /** Local resources whose content the saved PDF depends on. */
  resources?: PdfPreviewResourceIdentity[]
}

export interface PdfPreviewDescriptor {
  previewId: string
  byteLength: number
  missingImageCount?: number
  missingImages?: PdfPreviewMissingImageSummary[]
}

export interface PdfPreviewSaveRequest extends PdfPreviewVersionKey {
  previewId: string
  defaultPath: string
  /** Versions read from the live editor after the native dialog returned. */
  currentDocumentVersion?: string
  currentSettingsVersion?: string
  /** P5: the renderer measured this artifact and found no overlap. */
  layoutChecked?: boolean
}

export type PdfPreviewSaveResult =
  | {
    status: 'saved'
    filePath: string
    byteLength: number
    missingImageCount?: number
    missingImages?: PdfPreviewMissingImageSummary[]
  }
  | { status: 'canceled' }

/** Shape the IPC layer reads back from a rejected generation/save. */
export interface PdfPreviewFailureLike {
  code?: PdfPreviewErrorCode
  message: string
}

export type PdfPreviewErrorCode =
  | 'stale'
  | 'timeout'
  | 'generation-failed'
  | 'save-failed'
  | 'layout-unverified'

export class PdfPreviewError extends Error {
  readonly code: PdfPreviewErrorCode
  /** Original failure, kept for logs; not part of the IPC payload. */
  readonly detail: unknown

  constructor(code: PdfPreviewErrorCode, message: string, detail?: unknown) {
    super(message)
    this.name = 'PdfPreviewError'
    this.code = code
    this.detail = detail
  }
}

export interface PdfPreviewServiceDeps {
  createPrintPage(pageOptions?: PdfPageSizeOptions): PdfPrintPage
  writeFile(filePath: string, data: Uint8Array): Promise<void>
  showSaveDialog(request: {
    defaultPath: string
  }): Promise<{ canceled: boolean, filePath?: string }>
  /** Upper bound for one generation; a stalled print page must not hang the UI. */
  generationTimeoutMs?: number
  /** Upper bound for tearing a print page down before the queue moves on. */
  cleanupTimeoutMs?: number
  /**
   * Re-read a resource's content identity. `null` means the file is missing or
   * unreadable. Main re-checks this right before writing, after the native
   * dialog returns, because the renderer's own dialog hook is optional.
   */
  hashFile?(path: string): Promise<string | null>
  createPreviewId?: () => string
  /**
   * B4a: the window that owns the preview must still exist when the permit is
   * consumed. A closed window must never write, whatever the dialog returned.
   */
  isOwnerAlive?: () => boolean
  /**
   * Invoked once after a non-superseded artifact is published so main can
   * persist settled image dimensions without recording canceled/stale runs.
   */
  onArtifactGenerated?(input: {
    request: PdfPreviewRequest
    resolvedDimensions: PdfPrintPageResolvedDimension[]
  }): void
}

interface GenerationToken {
  superseded: boolean
}

interface PdfPreviewArtifact {
  id: string
  data: Uint8Array
  key: string
  resources: PdfPreviewResourceIdentity[]
  missingImages: PdfPreviewMissingImageSummary[]
  /** Generation-time versions, compared against the live ones before writing. */
  keyDocumentVersion: string
  keySettingsVersion: string
  /** P5: a numbered artifact must be measured before it may be written. */
  requiresLayoutCheck: boolean
}

/**
 * Two-phase save: everything that can yield (native dialog, resource hashing) is
 * done in prepareSave, which parks the artifact under a single-use token. The
 * token is consumed by commitSave in one synchronous section so no invalidation
 * or edit can slip in between the final check and writeFile. (Architecture
 * contract: save-race-commit-contract.md; the write itself is still a second
 * point in time — fileAtomic staging vs rename — which is a recorded boundary.)
 */
interface PendingCommit {
  artifactId: string
  key: string
  filePath: string
  token: string
  expiresAt: number
}

const COMMIT_TOKEN_TTL_MS = 15000

const DEFAULT_GENERATION_TIMEOUT_MS = 30000
const DEFAULT_CLEANUP_TIMEOUT_MS = 10000

const versionKey = (key: PdfPreviewVersionKey): string =>
  JSON.stringify([key.documentVersion, key.settingsVersion, key.resourceVersion])

export class PdfPreviewService {
  private readonly deps: PdfPreviewServiceDeps
  private artifact: PdfPreviewArtifact | null = null
  private pendingCommit: PendingCommit | null = null
  private token: GenerationToken | null = null
  private activePage: PdfPrintPage | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private idSeq = 0

  constructor(deps: PdfPreviewServiceDeps) {
    this.deps = deps
  }

  generate(request: PdfPreviewRequest): Promise<PdfPreviewDescriptor> {
    // A newer request always wins: the older generation keeps running so its
    // print page can finish and be destroyed, but its bytes are discarded.
    if (this.token) this.token.superseded = true
    const token: GenerationToken = { superseded: false }
    this.token = token
    const key = versionKey(request)
    const run = this.queue.then(() => this.runGeneration(request, token, key))
    // Keep the serialization chain alive even when one generation fails.
    this.queue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  /** Bytes of the current artifact, or null when nothing valid is held. */
  read(previewId: string): Uint8Array | null {
    if (!this.artifact || this.artifact.id !== previewId) return null
    return this.artifact.data
  }

  /**
   * Phase 1: pick the target, re-hash the referenced resources, then park the
   * artifact. Nothing is written here.
   */
  async prepareSave(request: PdfPreviewSaveRequest): Promise<
    | { status: 'prepared', token: string }
    | { status: 'canceled' }
  > {
    this.pendingCommit = null
    const artifact = this.requireArtifact(request)
    if (artifact.key !== versionKey(request)) {
      throw new PdfPreviewError('stale', 'The document, settings or resources changed.')
    }
    if (artifact.requiresLayoutCheck && request.layoutChecked !== true) {
      throw new PdfPreviewError(
        'layout-unverified',
        'The page-number layout was not verified for this preview.'
      )
    }
    const dialog = await this.deps.showSaveDialog({ defaultPath: request.defaultPath })
    if (dialog.canceled || !dialog.filePath) {
      this.pendingCommit = null
      return { status: 'canceled' }
    }

    // Everything that can yield happens before the token is issued.
    await this.assertResourcesUnchanged(artifact)
    this.assertVersionsCurrent(request, artifact)

    const token = 'commit-' + (++this.idSeq) + '-' + Math.random().toString(36).slice(2)
    this.pendingCommit = {
      artifactId: artifact.id,
      key: artifact.key,
      filePath: dialog.filePath,
      token,
      expiresAt: Date.now() + COMMIT_TOKEN_TTL_MS
    }
    return { status: 'prepared', token }
  }

  /**
   * Phase 2: consume the token and write, with no await in between. The caller
   * passes the live versions it read *after* prepareSave returned, so a change
   * that happened while the dialog or the hashing was in flight is rejected
   * here rather than in the renderer.
   */
  async commitSave(input: {
    token: string
    previewId: string
    currentDocumentVersion?: string
    currentSettingsVersion?: string
  }): Promise<PdfPreviewSaveResult> {
    const pending = this.pendingCommit
    this.pendingCommit = null
    if (this.deps.isOwnerAlive && !this.deps.isOwnerAlive()) {
      throw new PdfPreviewError('stale', 'The window that owns this preview was closed.')
    }
    if (!pending || pending.token !== input.token || pending.expiresAt < Date.now()) {
      throw new PdfPreviewError('stale', 'The save permit is no longer valid.')
    }
    const artifact = this.artifact
    if (!artifact || artifact.id !== pending.artifactId || artifact.id !== input.previewId) {
      throw new PdfPreviewError('stale', 'The preview is no longer the current one.')
    }
    if (artifact.key !== pending.key) {
      throw new PdfPreviewError('stale', 'The document, settings or resources changed.')
    }
    // A missing live version is not "unchanged": the caller could not prove the
    // document is the one that was previewed (B3), so refuse the save.
    if (
      input.currentDocumentVersion !== artifact.keyDocumentVersion ||
      input.currentSettingsVersion !== artifact.keySettingsVersion
    ) {
      throw new PdfPreviewError(
        'stale',
        'The document or its export settings changed while the save dialog was open.'
      )
    }
    // From here to writeFile there is no await: nothing can interleave.
    const write = this.deps.writeFile(pending.filePath, artifact.data)
    return write.then(
      () => ({
        status: 'saved' as const,
        filePath: pending.filePath,
        byteLength: artifact.data.byteLength,
        missingImageCount: artifact.missingImages.length,
        missingImages: artifact.missingImages
      }),
      (error: unknown) => {
        throw new PdfPreviewError('save-failed', 'The PDF could not be written.', error)
      }
    )
  }

  private requireArtifact(request: PdfPreviewSaveRequest): PdfPreviewArtifact {
    const artifact = this.artifact
    if (!artifact || artifact.id !== request.previewId) {
      throw new PdfPreviewError('stale', 'The preview is no longer the current one.')
    }
    return artifact
  }

  /** Drop a parked permit, e.g. when the owning window closes (B4a). */
  revokePending(): void {
    this.pendingCommit = null
  }

  /**
   * ARCH-02 typed invalidation from renderer: drop any parked save permit,
   * invalidate the held artifact, and cancel any in-flight generation so old
   * exports can never commit after document/settings/resource changes (S-06).
   */
  invalidate(_reason: PdfPreviewInvalidateReason): void {
    this.revokePending()
    this.artifact = null
    this.cancel()
  }

  private assertVersionsCurrent(request: PdfPreviewSaveRequest, artifact: PdfPreviewArtifact): void {
    // Phase 1 has no live versions yet by design; commitSave is where they are
    // required. Half-supplied information is always refused.
    if (request.currentDocumentVersion === undefined && request.currentSettingsVersion === undefined) {
      return
    }
    if (request.currentDocumentVersion === undefined || request.currentSettingsVersion === undefined) {
      throw new PdfPreviewError('stale', 'Both live versions are required when either is supplied.')
    }
    if (
      request.currentDocumentVersion !== artifact.keyDocumentVersion ||
      request.currentSettingsVersion !== artifact.keySettingsVersion
    ) {
      throw new PdfPreviewError(
        'stale',
        'The document or its export settings changed while the save dialog was open.'
      )
    }
  }

  async save(request: PdfPreviewSaveRequest): Promise<PdfPreviewSaveResult> {
    const artifact = this.artifact
    if (!artifact || artifact.id !== request.previewId) {
      throw new PdfPreviewError('stale', 'The preview is no longer the current one.')
    }
    if (artifact.key !== versionKey(request)) {
      throw new PdfPreviewError('stale', 'The document, settings or resources changed.')
    }
    // P5: the layout check lives in the renderer (that is where PDF.js runs), so
    // main refuses a numbered artifact the renderer did not confirm as measured.
    // This is a regression guard, not a security boundary: the renderer is the
    // same trust domain and can already write arbitrary files through
    // `mt::fs::write-file`.
    if (artifact.requiresLayoutCheck && request.layoutChecked !== true) {
      throw new PdfPreviewError(
        'layout-unverified',
        'The page-number layout was not verified for this preview.'
      )
    }

    const dialog = await this.deps.showSaveDialog({ defaultPath: request.defaultPath })
    if (dialog.canceled || !dialog.filePath) {
      return { status: 'canceled' }
    }

    // The dialog is a long user cancellation point: referenced images can be
    // replaced (even with the same size and mtime) while it is open. Main owns
    // the write, so it verifies the content here — after the dialog returned and
    // immediately before the bytes hit the disk.
    await this.assertResourcesUnchanged(artifact)

    // The dialog is a long user-controlled pause: the document may have been
    // edited or the preview released while it was open, and the older artifact
    // must not be written in that case.
    if (
      !this.artifact ||
      this.artifact.id !== artifact.id ||
      this.artifact.key !== artifact.key
    ) {
      throw new PdfPreviewError('stale', 'The preview expired while the save dialog was open.')
    }

    // The dialog is a long user-controlled pause: the document may have been
    // edited (save-race T1a) or the export settings changed (T1b) while it was
    // open. The versions captured at generation time travel with the artifact,
    // so comparing them with themselves proves nothing; the live versions read
    // from the editor after the dialog are the only evidence the artifact is
    // still current.
    // Known residual window (recorded, not claimed closed): a change that lands
    // after the renderer's read and before writeFile — including during the
    // assertResourcesUnchanged await — is not covered; that needs a write-period
    // lock and is tracked as a separate boundary.
    // A missing live version is not "unchanged": without it the artifact cannot
    // be proven current, so this single-phase path refuses too (B3).
    if (
      request.currentDocumentVersion === undefined ||
      request.currentSettingsVersion === undefined ||
      request.currentDocumentVersion !== this.artifact.keyDocumentVersion ||
      request.currentSettingsVersion !== this.artifact.keySettingsVersion
    ) {
      throw new PdfPreviewError(
        'stale',
        'The document or its export settings changed while the save dialog was open.'
      )
    }

    try {
      await this.deps.writeFile(dialog.filePath, artifact.data)
    } catch (error) {
      // Keep the artifact so the user can retry from the same page (P3).
      throw new PdfPreviewError('save-failed', 'The PDF could not be written.', error)
    }

    return {
      status: 'saved',
      filePath: dialog.filePath,
      byteLength: artifact.data.byteLength,
      missingImageCount: artifact.missingImages.length,
      missingImages: artifact.missingImages
    }
  }

  cancel(): void {
    if (this.token) this.token.superseded = true
    const page = this.activePage
    if (page) {
      this.activePage = null
      void page.destroy()
    }
  }

  release(previewId: string): void {
    if (this.artifact && this.artifact.id === previewId) {
      this.artifact = null
    }
  }

  /** Window teardown: drop the artifact and stop any generation in flight. */
  dispose(): void {
    this.cancel()
    this.artifact = null
    this.token = null
  }

  private async runGeneration(
    request: PdfPreviewRequest,
    token: GenerationToken,
    key: string
  ): Promise<PdfPreviewDescriptor> {
    if (token.superseded) {
      throw new PdfPreviewError('stale', 'The preview was superseded before it started.')
    }

    const page = this.deps.createPrintPage(request.pageOptions)
    this.activePage = page
    try {
      const expectedImageSources = request.dimensionRecordContext?.refs?.map((ref) => ({
        sourceIdentity: ref.sourceIdentity,
        rawSrc: ref.rawSrc
      }))
      const loadOptions: PdfPrintPageLoadOptions | undefined =
        request.missingLabel ||
        request.knownDimensions ||
        request.remoteImagePolicy ||
        request.blockRemoteImages ||
        (expectedImageSources && expectedImageSources.length > 0)
          ? {
            ...(request.missingLabel ? { missingLabel: request.missingLabel } : {}),
            ...(request.knownDimensions ? { knownDimensions: request.knownDimensions } : {}),
            ...(request.remoteImagePolicy ? { remoteImagePolicy: request.remoteImagePolicy } : {}),
            ...(request.blockRemoteImages ? { blockRemoteImages: request.blockRemoteImages } : {}),
            ...(expectedImageSources && expectedImageSources.length > 0
              ? { expectedImageSources }
              : {})
          }
          : undefined
      const loadResult = await this.withTimeout(
        loadOptions ? page.loadHtml(request.html, loadOptions) : page.loadHtml(request.html),
        'The document could not be laid out.'
      )
      if (token.superseded) {
        throw new PdfPreviewError('stale', 'The preview was superseded.')
      }
      const missingImages = loadResult && typeof loadResult === 'object' && Array.isArray(loadResult.missingImages)
        ? loadResult.missingImages
        : []
      const printOptions = {
        printBackground: true,
        // Tagged structure + outline are what give the PDF real bookmarks.
        generateTaggedPDF: true,
        generateDocumentOutline: true,
        ...getPdfPageOptions(request.pageOptions),
        // P5: the number is drawn by Chromium inside the bottom margin, so the
        // artifact stays one single-pass render and keeps backing both the
        // preview and the saved file.
        ...getPageNumberPrintOptions(
          request.pageOptions?.pageNumbers,
          request.pageOptions?.pageNumberPattern
        )
      }
      const data = await this.withTimeout(
        page.printToPdf(printOptions),
        'Generating the PDF timed out.'
      )
      if (token.superseded) {
        throw new PdfPreviewError('stale', 'The preview was superseded while printing.')
      }
      const id = this.deps.createPreviewId
        ? this.deps.createPreviewId()
        : this.nextPreviewId()
      const resources = await this.resolveArtifactResources(request.resources ?? [], loadResult)
      if (token.superseded) {
        throw new PdfPreviewError('stale', 'The preview was superseded while resolving resources.')
      }
      this.artifact = {
        id,
        data,
        key,
        resources,
        missingImages,
        keyDocumentVersion: request.documentVersion,
        keySettingsVersion: request.settingsVersion,
        requiresLayoutCheck: request.pageOptions?.pageNumbers === true
      }
      const resolvedDimensions =
        loadResult && typeof loadResult === 'object' && Array.isArray(loadResult.resolvedDimensions)
          ? loadResult.resolvedDimensions
          : []
      if (resolvedDimensions.length > 0) {
        this.deps.onArtifactGenerated?.({ request, resolvedDimensions })
      }
      return {
        previewId: id,
        byteLength: data.byteLength,
        missingImageCount: missingImages.length,
        missingImages
      }
    } catch (error) {
      if (error instanceof PdfPreviewError) throw error
      if (token.superseded) {
        throw new PdfPreviewError('stale', 'The preview was superseded.', error)
      }
      throw new PdfPreviewError('generation-failed', 'The PDF could not be generated.', error)
    } finally {
      if (this.activePage === page) this.activePage = null
      if (this.token === token) this.token = null
      await this.destroyPage(page)
    }
  }

  private async resolveArtifactResources(
    declared: PdfPreviewResourceIdentity[],
    loadResult: void | PdfPrintPageLoadResult
  ): Promise<PdfPreviewResourceIdentity[]> {
    const selected =
      loadResult && typeof loadResult === 'object' && Array.isArray(loadResult.selectedLocalPaths)
        ? loadResult.selectedLocalPaths
        : null
    if (!selected || !this.deps.hashFile) {
      return declared
    }
    const byPath = new Map<string, PdfPreviewResourceIdentity>()
    for (const item of declared) {
      if (item.hash === null) {
        byPath.set(item.path, item)
      }
    }
    for (const localPath of selected) {
      const existing = declared.find((item) => item.path === localPath)
      if (existing) {
        byPath.set(localPath, existing)
      } else {
        const hash = await this.deps.hashFile(localPath)
        byPath.set(localPath, { path: localPath, hash })
      }
    }
    return [...byPath.values()]
  }

  /**
   * Compare every referenced resource against the identity captured at
   * generation time. Size and mtime are not identity, so the file bytes are
   * hashed again here; `null` is a legitimate recorded value (the image was
   * unreadable) and only differs when the file becomes readable later.
   */
  private async assertResourcesUnchanged(artifact: PdfPreviewArtifact): Promise<void> {
    const hashFile = this.deps.hashFile
    if (!hashFile || artifact.resources.length === 0) return
    for (const resource of artifact.resources) {
      const current = await hashFile(resource.path)
      if (current !== resource.hash) {
        throw new PdfPreviewError(
          'stale',
          'A referenced image changed on disk. Generate the preview again.'
        )
      }
    }
  }

  /**
   * The single print page is also the queue lock: teardown must be bounded,
   * because a page that never reports its destruction would otherwise stall
   * every later preview in this window.
   */
  private async destroyPage(page: PdfPrintPage): Promise<void> {
    const timeoutMs = this.deps.cleanupTimeoutMs ?? DEFAULT_CLEANUP_TIMEOUT_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        page.destroy().catch(() => {}),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs)
        })
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private nextPreviewId(): string {
    this.idSeq += 1
    return 'pdf-preview-' + this.idSeq
  }

  private async withTimeout<T>(promise: Promise<T>, message: string): Promise<T> {
    const timeoutMs = this.deps.generationTimeoutMs ?? DEFAULT_GENERATION_TIMEOUT_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new PdfPreviewError('timeout', message))
      }, timeoutMs)
    })
    try {
      return await Promise.race([promise, timeout])
    } finally {
      if (timer) clearTimeout(timer)
      // A print page destroyed after a timeout rejects its own promise later;
      // that late rejection must not surface as an unhandled error.
      promise.catch(() => {})
    }
  }
}
