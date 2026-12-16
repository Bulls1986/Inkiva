import { reactive } from 'vue'
import {
  checkPageNumberLayout,
  type PageNumberLayoutProblem,
  type PdfTextItem
} from './pageNumberLayoutCheck'
import type {
  PdfPreviewCommitSaveRequest,
  PdfPreviewPrepareSaveResponse
} from '@shared/types/pdfPreview'
import type {
  PdfDimensionRecordContext,
  PdfMissingImageLocation,
  PdfPreviewGenerateRequest,
  PdfPreviewGenerateResponse,
  PdfPreviewInvalidateReason,
  PdfPreviewMissingImageSummary,
  PdfPreviewPageOptions,
  PdfPreviewSaveRequest,
  PdfPreviewSaveResponse
} from '@shared/types/pdfPreview'

/**
 * Renderer-side owner of one PDF preview (P1-P3, P7).
 *
 * The session renders the artifact main generated and keeps that artifact id
 * for the save call, so the saved file is the preview the user approved. Any
 * change to the document, the export settings or the referenced resources
 * moves the session to 'stale', which disables saving; a generation that loses
 * its turn is released instead of overwriting newer state.
 */

export type PdfPreviewStatus =
  | 'idle'
  | 'generating'
  | 'ready'
  | 'stale'
  | 'failed'
  | 'saving'
  | 'saved'

export interface PdfPreviewVersionSnapshot {
  documentVersion: string
  settingsVersion: string
  resourceVersion: string
}

export interface PdfPreviewLiveVersions {
  documentVersion: string | null
  settingsVersion: string | null
  resourceVersion?: string
}

export interface PdfDocumentLike {
  numPages: number
  destroy(): Promise<void>
  /** Render one page into a canvas; the viewer provides this, tests may omit it. */
  renderPage?(
    pageNumber: number,
    canvas: HTMLCanvasElement,
    cssWidth: number,
    maxHeight?: number
  ): Promise<void>
  /** Text boxes of one page, for the P5 layout check. */
  collectLines?(pageNumber: number): Promise<{ pageHeightPt: number, items: PdfTextItem[] }>
  /** Missing image placeholder bounding boxes per PDF page (BL-004a). */
  collectMissingImageBoxes?(
    missingLabel: string,
    items: PdfPreviewMissingImageSummary[]
  ): Promise<PdfMissingImageLocation[]>
}

export interface PdfMissingImageHighlight extends PdfMissingImageLocation {
  seq: number
}

/**
 * What the P5 layout check needs beyond the artifact itself: the localized page
 * number label and the footer strings the export was configured with.
 */
export interface PdfPreviewLayoutGuard {
  pattern?: string
  footerTexts: string[]
  /** Bottom page margin in points, so body text cannot pass for the band. */
  bottomMarginPt?: number
}

const LAYOUT_PROBLEM_MESSAGES: Record<string, string> = {
  'missing-number': 'The page number line is missing from the generated PDF.',
  'number-touches-text': 'The page number does not have its own line on this layout. Enlarge the bottom margin or shorten the footer text.',
  'footer-overlaps-body': 'The footer overlaps the body on this layout. Enlarge the bottom margin or shorten the footer text.',
  'extraction-unavailable': 'The generated PDF could not be measured, so it cannot be saved. Generate the preview again.'
}

/** A local resource the generated PDF depends on, captured at generation time. */
export interface PdfResourceSnapshot {
  path: string
  /**
   * SHA-256 of the file bytes at generation time, or `null` when the file could
   * not be read (missing/unreadable). Size and mtime are NOT identity: a
   * replacement can keep both and still change the rendered pages.
   */
  hash: string | null
}

export interface PdfPreviewSessionDeps {
  generate(request: PdfPreviewGenerateRequest): Promise<PdfPreviewGenerateResponse>
  /** Two-phase save; when absent the legacy single-phase save() is used. */
  prepareSave?(request: PdfPreviewSaveRequest): Promise<PdfPreviewPrepareSaveResponse>
  commitSave?(request: PdfPreviewCommitSaveRequest): Promise<PdfPreviewSaveResponse>
  read(previewId: string): Promise<Uint8Array | null>
  save(request: PdfPreviewSaveRequest): Promise<PdfPreviewSaveResponse>
  cancel(): void
  release(previewId: string): void
  /** ARCH-02 typed invalidation push so main revokes any parked save permit. */
  invalidate?(reason: PdfPreviewInvalidateReason): void
  openDocument(bytes: Uint8Array): Promise<PdfDocumentLike>
  /**
   * Re-read one resource's content identity. `null` means the file is gone or
   * unreadable, which is itself a change from a recorded hash.
   */
  readResource?(path: string): Promise<{ hash: string } | null>
  /** Native target prompt; separated so the dialog pause can be revalidated. */
  showSaveDialog?(request: {
    defaultPath: string
  }): Promise<{ canceled: boolean, filePath?: string }>
}

export interface PdfPreviewState {
  status: PdfPreviewStatus
  previewId: string | null
  pageCount: number
  currentPage: number
  error: string | null
  /** True when the last save attempt failed while keeping a valid preview for retry. */
  saveFailed: boolean
  message: string | null
  versions: PdfPreviewVersionSnapshot | null
  /** Page options belonging to the currently rendered preview artifact. */
  lastPageOptions: PdfPreviewPageOptions | null
  resources: PdfResourceSnapshot[]
  /** Referenced images that could not be read when the preview was generated. */
  missingResources: string[]
  /** Per-reference missing-image summaries returned by the isolated print shell. */
  missingImages: PdfPreviewMissingImageSummary[]
  /** Authoritative missing-image count for the current preview. */
  missingImageCount: number
  /** Active transient highlight frame when user clicks Locate Preview (BL-004a). */
  highlightedMissingImage: PdfMissingImageHighlight | null
  /**
   * P5: why the generated PDF cannot be saved — the page number, the footer and
   * the body do not stay apart. The preview is still shown for reference.
   */
  layoutProblem: PageNumberLayoutProblem | null
  /** Test-mode status trail; surfaced in the DOM so E2E failures are diagnosable. */
  events: string[]
}

export interface PdfPreviewRequestInput {
  html: string
  pageOptions?: PdfPreviewPageOptions
  missingLabel?: string
  remoteImagePolicy?: PdfPreviewGenerateRequest['remoteImagePolicy']
  blockRemoteImages?: boolean
  knownDimensions?: Record<string, { width: number, height: number }>
  dimensionRecordContext?: PdfDimensionRecordContext
  versions: PdfPreviewVersionSnapshot
  /** Local images the HTML references, as read when the preview was made. */
  resources?: PdfResourceSnapshot[]
  /** Set when page numbers are on, so the artifact is checked for overlap. */
  layoutGuard?: PdfPreviewLayoutGuard
}

export type PdfPreviewSaveOutcome = 'saved' | 'canceled' | 'failed' | 'blocked'

export class PdfPreviewSession {
  readonly state: PdfPreviewState
  protected readonly deps: PdfPreviewSessionDeps
  private sequence = 0
  private document: PdfDocumentLike | null = null
  /**
   * P5: true only when the current artifact was generated with page numbers and
   * this session measured it without finding a problem. Main requires it before
   * writing such an artifact.
   */
  private layoutVerified = false

  constructor(deps: PdfPreviewSessionDeps) {
    this.deps = deps
    this.state = reactive<PdfPreviewState>({
      status: 'idle',
      previewId: null,
      pageCount: 0,
      currentPage: 1,
      error: null,
      saveFailed: false,
      message: null,
      versions: null,
      lastPageOptions: null,
      resources: [],
      missingResources: [],
      missingImages: [],
      missingImageCount: 0,
      highlightedMissingImage: null,
      layoutProblem: null,
      events: []
    })
  }

  async requestPreview(input: PdfPreviewRequestInput): Promise<void> {
    this.sequence += 1
    const sequence = this.sequence
    // The previous preview stays on screen (and on disk) until the new artifact
    // has been measured: P5 requires the old preview to remain available for
    // reference when the new layout cannot be saved.
    const previousPreviewId = this.state.previewId
    const hadPreview = !!this.document && !!previousPreviewId
    this.setStatus('generating')
    this.state.error = null
    this.state.saveFailed = false
    this.state.message = null
    this.state.layoutProblem = null
    this.layoutVerified = false

    const request: PdfPreviewGenerateRequest = {
      ...input.versions,
      html: input.html,
      pageOptions: input.pageOptions,
      ...(input.missingLabel ? { missingLabel: input.missingLabel } : {}),
      ...(input.remoteImagePolicy ? { remoteImagePolicy: input.remoteImagePolicy } : {}),
      ...(input.blockRemoteImages ? { blockRemoteImages: input.blockRemoteImages } : {}),
      ...(input.knownDimensions ? { knownDimensions: input.knownDimensions } : {}),
      ...(input.dimensionRecordContext
        ? { dimensionRecordContext: input.dimensionRecordContext }
        : {}),
      // Main re-hashes these right before writing, after the native save dialog
      // returns; the renderer must not be the only line of defence.
      resources: input.resources ?? []
    }
    const generated = await this.deps.generate(request)
    if (sequence !== this.sequence) {
      if (generated.ok) this.deps.release(generated.previewId)
      return
    }
    if (!generated.ok) {
      // Nothing was adopted: show the previous preview for reference (if any)
      // and keep saving disabled.
      this.setStatus(hadPreview ? 'stale' : 'failed')
      this.state.error = generated.message
      return
    }

    const bytes = await this.deps.read(generated.previewId)
    if (sequence !== this.sequence) {
      this.deps.release(generated.previewId)
      return
    }
    if (!bytes) {
      this.setStatus(hadPreview ? 'stale' : 'failed')
      this.state.error = 'The generated preview could not be read.'
      this.deps.release(generated.previewId)
      return
    }

    const document = await this.deps.openDocument(bytes)
    if (sequence !== this.sequence) {
      await document.destroy().catch(() => {})
      this.deps.release(generated.previewId)
      return
    }

    // P5: a margin rule cannot see a long footer colliding with the body, so the
    // freshly generated artifact is measured *before* it replaces anything.
    if (input.layoutGuard) {
      const problem = await this.inspectLayout(document, input.layoutGuard)
      if (sequence !== this.sequence) {
        await document.destroy().catch(() => {})
        this.deps.release(generated.previewId)
        return
      }
      if (problem) {
        await document.destroy().catch(() => {})
        this.deps.release(generated.previewId)
        this.state.layoutProblem = problem
        this.state.error = LAYOUT_PROBLEM_MESSAGES[problem]
        // The previous preview (if any) is what the user keeps looking at; it is
        // stale because its settings no longer match, and saving is disabled.
        this.setStatus(hadPreview ? 'stale' : 'failed')
        return
      }
    }

    this.layoutVerified = !!input.layoutGuard
    const rawMissing = (generated.missingImages ?? []).map((item) => ({ ...item }))
    if (rawMissing.length > 0 && document.collectMissingImageBoxes) {
      try {
        const boxes = await document.collectMissingImageBoxes(
          input.missingLabel || 'Missing image',
          rawMissing
        )
        if (sequence !== this.sequence) {
          await document.destroy().catch(() => {})
          this.deps.release(generated.previewId)
          return
        }
        const byIndex = new Map(boxes.map((b) => [b.index, b]))
        for (const item of rawMissing) {
          const loc = byIndex.get(item.index)
          if (loc) {
            item.pageNumber = loc.pageNumber
            item.leftRatio = loc.leftRatio
            item.topRatio = loc.topRatio
            item.widthRatio = loc.widthRatio
            item.heightRatio = loc.heightRatio
          }
        }
      } catch {
        // Location resolution is enhancement-only; missing-image banner still renders cleanly.
      }
    }

    const previousDocument = this.document
    this.document = document
    this.state.previewId = generated.previewId
    this.state.pageCount = document.numPages
    this.state.currentPage = 1
    this.state.highlightedMissingImage = null
    this.state.missingImages = rawMissing
    this.state.missingImageCount =
      generated.missingImageCount ?? this.state.missingImages.length
    this.state.lastPageOptions = input.pageOptions ?? null
    this.state.versions = input.versions
    this.state.resources = input.resources ?? []
    this.state.missingResources = this.state.resources
      .filter((resource) => resource.hash === null)
      .map((resource) => resource.path)
    if (previousDocument && previousDocument !== document) {
      void previousDocument.destroy().catch(() => {})
    }
    if (previousPreviewId) this.deps.release(previousPreviewId)

    this.setStatus('ready')
  }

  getDocument(): PdfDocumentLike | null {
    return this.document
  }

  /**
   * Measure every page of the artifact: the number must sit on its own line and
   * the footer must not run into the body. The first problem wins, so a long
   * document stops paying for the check as soon as it is known to be unusable.
   */
  private async inspectLayout(
    document: PdfDocumentLike,
    guard: PdfPreviewLayoutGuard
  ): Promise<PageNumberLayoutProblem | null> {
    const collect = document.collectLines
    // No extractor means the layout cannot be verified: block instead of
    // silently saving something unmeasured.
    if (!collect) return 'extraction-unavailable'
    for (let page = 1; page <= document.numPages; page += 1) {
      let extracted: { pageHeightPt: number, items: PdfTextItem[] }
      try {
        extracted = await collect.call(document, page)
      } catch {
        return 'extraction-unavailable'
      }
      if (!extracted || !Array.isArray(extracted.items) || !extracted.items.length) {
        return 'extraction-unavailable'
      }
      const problem = checkPageNumberLayout({
        pageIndex: page,
        pageHeightPt: extracted.pageHeightPt,
        bottomMarginPt: guard.bottomMarginPt,
        pattern: guard.pattern,
        footerTexts: guard.footerTexts,
        items: extracted.items
      })
      if (problem) return problem
    }
    return null
  }

  invalidate(reason: 'settings' | 'document' | 'resources'): void {
    this.deps.invalidate?.(reason)
    // A save in flight (native dialog open) must not survive an invalidation:
    // bump the sequence so the post-dialog checks fail and nothing is written.
    // The UI status stays 'saving' until the dialog returns.
    if (this.state.status === 'saving') {
      this.sequence += 1
      this.setStatus('saving')
      return
    }
    if (this.state.status === 'generating') {
      this.sequence += 1
      this.deps.cancel()
      this.setStatus('stale')
      this.state.error = null
      return
    }
    if (this.state.status === 'ready' || this.state.status === 'saved') {
      this.sequence += 1
      this.setStatus('stale')
      this.state.saveFailed = false
      this.state.message = null
      if (reason === 'document') {
        this.state.error = null
      }
    }
  }

  async save(request: {
    defaultPath: string
    reuseLastPath?: boolean
    /**
     * Versions read from the live editor *after* the native dialog returns.
     * Comparing them with the artifact's own versions inside main is what stops
     * an old preview from being written when the document/settings changed while
     * the dialog was open (QA save-race T1a/T1b).
     */
    currentVersions?: PdfPreviewVersionSnapshot
    /**
     * Read the live versions. Called *after* prepare (dialog + resource hash),
     * so the values describe the document at commit time, not at click time.
     */
    readCurrentVersions?: () => PdfPreviewLiveVersions
  }): Promise<PdfPreviewSaveOutcome> {
    // P5: a preview whose layout cannot keep the number, the footer and the
    // body apart is never written; the user fixes the setting and regenerates.
    if (this.state.layoutProblem) return 'blocked'
    if (this.state.status !== 'ready' || !this.state.previewId || !this.state.versions) {
      return 'blocked'
    }
    const versions = this.state.versions
    const sequence = this.sequence

    // A referenced image that changed on disk after generation makes the
    // previewed pagination obsolete (P2/P7): refuse before asking for a target.
    if (await this.resourcesChanged()) {
      if (sequence !== this.sequence) return 'blocked'
      this.invalidate('resources')
      this.state.error = 'A referenced image changed on disk. Generate the preview again.'
      return 'blocked'
    }
    if (sequence !== this.sequence || this.state.status !== 'ready') return 'blocked'

    this.setStatus('saving')
    this.state.error = null
    this.state.saveFailed = false

    // The native target prompt is a long user pause: re-read the resources after
    // it returns and before main writes the artifact.
    const showSaveDialog = this.deps.showSaveDialog
    let target: { canceled: boolean, filePath?: string } | null = null
    if (showSaveDialog) {
      target = await showSaveDialog({ defaultPath: request.defaultPath })
      if (sequence !== this.sequence) return this.blockAfterInvalidation()
      if (target.canceled || !target.filePath) {
        this.setStatus('ready')
        return 'canceled'
      }
      if (await this.resourcesChanged()) {
        if (sequence !== this.sequence) return 'blocked'
        // `invalidate` only reacts to a ready/saved preview; this session is
        // mid-save, so mark it stale explicitly.
        this.setStatus('stale')
        this.state.message = null
        this.state.error = 'A referenced image changed on disk. Generate the preview again.'
        return 'blocked'
      }
      if (sequence !== this.sequence) return 'blocked'
    }

    const live = request.readCurrentVersions?.() ?? request.currentVersions
    const prepare = this.deps.prepareSave
    if (prepare && this.deps.commitSave) {
      const prepared = await prepare({
        previewId: this.state.previewId,
        documentVersion: versions.documentVersion,
        settingsVersion: versions.settingsVersion,
        resourceVersion: versions.resourceVersion,
        defaultPath: request.defaultPath,
        reuseLastPath: request.reuseLastPath,
        layoutChecked: this.layoutVerified
      })
      if (sequence !== this.sequence) return this.blockAfterInvalidation()
      if (!prepared.ok) {
        if (prepared.code === 'stale') {
          this.setStatus('stale')
          this.state.saveFailed = false
          this.state.message = null
        } else {
          this.setStatus('ready')
          this.state.saveFailed = true
        }
        this.state.error = prepared.message
        return 'failed'
      }
      if (prepared.status === 'canceled') {
        this.setStatus('ready')
        return 'canceled'
      }
      let current: { documentVersion?: string | null, settingsVersion?: string | null } | undefined
      try {
        current = request.readCurrentVersions?.() ?? live
      } catch {
        current = undefined
      }
      if (!current || current.documentVersion == null || current.settingsVersion == null) {
        // Never treat an unreadable version as "unchanged": refuse and let the
        // caller regenerate (save-race).
        this.setStatus('stale')
        this.state.error = 'the current document version could not be read; regenerate the preview'
        this.state.message = null
        return 'failed'
      }
      const committed = await this.deps.commitSave({
        token: prepared.token,
        previewId: this.state.previewId,
        documentVersion: versions.documentVersion,
        settingsVersion: versions.settingsVersion,
        resourceVersion: versions.resourceVersion,
        currentDocumentVersion: current?.documentVersion,
        currentSettingsVersion: current?.settingsVersion
      })
      if (sequence !== this.sequence) return this.blockAfterInvalidation()
      if (committed.ok && committed.status === 'saved') {
        this.setStatus('saved')
        this.state.saveFailed = false
        this.state.message = committed.filePath
        return 'saved'
      }
      if (!committed.ok) {
        if (committed.code === 'stale') {
          this.setStatus('stale')
          this.state.saveFailed = false
          this.state.message = null
        } else {
          this.setStatus('ready')
          this.state.saveFailed = true
        }
        this.state.error = committed.message
        return 'failed'
      }
      this.setStatus('ready')
      this.state.saveFailed = true
      return 'failed'
    }

    const result = await this.deps.save({
      previewId: this.state.previewId,
      documentVersion: versions.documentVersion,
      settingsVersion: versions.settingsVersion,
      resourceVersion: versions.resourceVersion,
      // Main compares these with the artifact versions after the dialog.
      currentDocumentVersion: live?.documentVersion ?? undefined,
      currentSettingsVersion: live?.settingsVersion ?? undefined,
      defaultPath: target?.filePath ?? request.defaultPath,
      reuseLastPath: request.reuseLastPath,
      // P5: main refuses a numbered artifact that was never measured.
      layoutChecked: this.layoutVerified
    })
    // The dialog may have been closed or a new export started while the native
    // save dialog was open; that newer session owns the state now.
    if (sequence !== this.sequence) return 'blocked'
    if (result.ok && result.status === 'saved') {
      this.setStatus('saved')
      this.state.saveFailed = false
      this.state.message = result.filePath
      return 'saved'
    }
    if (result.ok && result.status === 'canceled') {
      // Canceling the OS dialog returns to the same preview page (P3).
      this.setStatus('ready')
      this.state.saveFailed = false
      return 'canceled'
    }
    if (!result.ok) {
      // A stale rejection means main revalidated the artifact (for example a
      // referenced image changed while the dialog was open): the preview is no
      // longer usable, so saving must stay disabled.
      if (result.code === 'stale') {
        this.setStatus('stale')
        this.state.saveFailed = false
        this.state.message = null
      } else {
        this.setStatus('ready')
        this.state.saveFailed = true
      }
      this.state.error = result.message
      return 'failed'
    }
    this.setStatus('ready')
    this.state.saveFailed = true
    return 'failed'
  }

  setPage(page: number): void {
    if (this.state.pageCount <= 0) return
    const next = Math.min(Math.max(Math.trunc(page), 1), this.state.pageCount)
    this.state.currentPage = next
  }

  locateMissingImage(index: number): void {
    const item = this.state.missingImages.find((entry) => entry.index === index)
    if (!item) return
    const targetPage = item.pageNumber && item.pageNumber > 0 ? item.pageNumber : 1
    this.setPage(targetPage)
    const nextSeq = (this.state.highlightedMissingImage?.seq ?? 0) + 1
    this.state.highlightedMissingImage = {
      index: item.index,
      pageNumber: targetPage,
      leftRatio: item.leftRatio ?? 0.1,
      topRatio: item.topRatio ?? 0.2,
      widthRatio: item.widthRatio ?? 0.8,
      heightRatio: item.heightRatio ?? 0.12,
      seq: nextSeq
    }
  }

  clearHighlight(): void {
    this.state.highlightedMissingImage = null
  }

  cancel(): void {
    this.sequence += 1
    this.deps.cancel()
    if (this.state.previewId) this.deps.release(this.state.previewId)
    this.dropDocumentInBackground()
    this.resetState()
  }

  /**
   * Passive teardown (dialog hidden, panel unmounted). It must never interrupt
   * an operation the user is waiting for: a generation that is still running or
   * a save in flight owns the session and decides its own outcome.
   */
  teardown(): void {
    if (this.state.status === 'generating' || this.state.status === 'saving') return
    this.close()
  }

  close(): void {
    this.sequence += 1
    this.deps.cancel()
    if (this.state.previewId) this.deps.release(this.state.previewId)
    this.dropDocumentInBackground()
    // Reset synchronously so a pending teardown can never resurrect or clear a
    // later session's state.
    this.resetState()
  }

  private logTransition(next: string): void {
    if (window.electron?.process?.env?.PERF_TESTING !== 'true') return

    console.log('[pdf-status]', this.state.status, '->', next, 'seq=' + this.sequence)
  }

  /**
   * The preview was invalidated while the save was in flight (edited document,
   * changed settings, changed resource, or a cancelled session). Leave a
   * terminal state instead of staying in 'saving' forever (save-race T1b).
   */
  private blockAfterInvalidation(): PdfPreviewSaveOutcome {
    this.setStatus('stale')
    this.state.saveFailed = false
    this.state.message = null
    this.state.error = 'The preview was invalidated while saving. Generate it again.'
    return 'blocked'
  }

  private setStatus(next: PdfPreviewStatus): void {
    if (window.electron?.process?.env?.PERF_TESTING === 'true') {
      this.state.events = [...this.state.events, this.state.status + '>' + next].slice(-12)
    }
    this.state.status = next
  }

  /**
   * Compare each recorded resource against the file on disk. A changed hash, a
   * file that disappeared and a file that appeared where none was readable all
   * invalidate the artifact (P2/P7).
   */
  private async resourcesChanged(): Promise<boolean> {
    const read = this.deps.readResource
    const resources = this.state.resources
    if (!read || resources.length === 0) return false
    for (const resource of resources) {
      const current = await read(resource.path)
      const currentHash = current?.hash ?? null
      if (currentHash !== resource.hash) return true
    }
    return false
  }

  private resetState(): void {
    this.setStatus('idle')
    this.state.previewId = null
    this.state.pageCount = 0
    this.state.currentPage = 1
    this.state.error = null
    this.state.saveFailed = false
    this.state.message = null
    this.state.versions = null
    this.state.lastPageOptions = null
    this.state.resources = []
    this.state.missingResources = []
    this.state.missingImages = []
    this.state.missingImageCount = 0
    this.state.highlightedMissingImage = null
    this.state.layoutProblem = null
    this.layoutVerified = false
  }

  private dropDocumentInBackground(): void {
    const document = this.document
    this.document = null
    if (document) document.destroy().catch(() => {})
  }
}
