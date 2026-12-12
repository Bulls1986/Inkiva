import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import {
  REVIEW_ANNOTATION_CONTEXT_MAX_LENGTH,
  REVIEW_ANNOTATION_QUOTE_MAX_LENGTH,
  type ReviewAnnotation,
  type ReviewAnnotationDocumentRecord
} from '../../shared/types/reviewAnnotation'
import { fileIdentity } from './collapseStateStore'
import { reanchorReviewAnnotations } from './reviewAnnotationReanchor'
import {
  createAtomicUserDataSidecarStore,
  type SidecarMetadataStore
} from './sidecarMetadataStore'

const STORE_NAMESPACE = 'review-annotations-v1'
const RECORD_VERSION = 1

export interface ReviewAnnotationStoreDeps {
  store: SidecarMetadataStore<ReviewAnnotationDocumentRecord>
  identity: (pathname: string) => Promise<string | null>
  realpath: (pathname: string) => Promise<string>
  readFile: (pathname: string) => Promise<string>
  now?: () => number
}

const sha256Hex = (value: string): string =>
  createHash('sha256').update(value, 'utf8').digest('hex')

const clampString = (value: string | undefined, maxLength: number): string | undefined => {
  if (typeof value !== 'string') return undefined
  return value.length > maxLength ? value.slice(0, maxLength) : value
}

const normalizeAnnotation = (annotation: ReviewAnnotation): ReviewAnnotation => ({
  ...annotation,
  anchor: {
    ...annotation.anchor,
    startLine: Math.max(1, Math.trunc(annotation.anchor.startLine)),
    endLine: Math.max(
      Math.max(1, Math.trunc(annotation.anchor.startLine)),
      Math.trunc(annotation.anchor.endLine)
    ),
    quote: annotation.anchor.quote.slice(0, REVIEW_ANNOTATION_QUOTE_MAX_LENGTH),
    ...(annotation.anchor.prefixContext !== undefined
      ? {
        prefixContext: clampString(
          annotation.anchor.prefixContext,
          REVIEW_ANNOTATION_CONTEXT_MAX_LENGTH
        )
      }
      : {}),
    ...(annotation.anchor.suffixContext !== undefined
      ? {
        suffixContext: clampString(
          annotation.anchor.suffixContext,
          REVIEW_ANNOTATION_CONTEXT_MAX_LENGTH
        )
      }
      : {}),
    ...(annotation.anchor.headingPath ? { headingPath: [...annotation.anchor.headingPath] } : {})
  },
  lastKnownStartLine: Math.max(1, Math.trunc(annotation.lastKnownStartLine || annotation.anchor.startLine)),
  lastKnownEndLine: Math.max(1, Math.trunc(annotation.lastKnownEndLine || annotation.anchor.endLine))
})

export const isReviewAnnotationDocumentRecord = (
  value: unknown
): value is ReviewAnnotationDocumentRecord => {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  return (
    candidate.version === RECORD_VERSION &&
    typeof candidate.identity === 'string' &&
    typeof candidate.realpathHash === 'string' &&
    typeof candidate.contentSha256 === 'string' &&
    Array.isArray(candidate.annotations) &&
    typeof candidate.updatedAt === 'number'
  )
}

export class ReviewAnnotationStore {
  private readonly deps: ReviewAnnotationStoreDeps

  constructor(deps: ReviewAnnotationStoreDeps) {
    this.deps = deps
  }

  private async computeRealpathHash(pathname: string): Promise<string> {
    let resolved: string
    try {
      resolved = await this.deps.realpath(pathname)
    } catch {
      resolved = path.resolve(pathname)
    }
    return sha256Hex(resolved)
  }

  async load(pathname: string, currentContent?: string): Promise<ReviewAnnotationDocumentRecord | null> {
    const [identity, rpHash] = await Promise.all([
      this.deps.identity(pathname),
      this.computeRealpathHash(pathname)
    ])

    let matchedKey: string | null = identity
    let record = identity ? await this.deps.store.get(identity) : null
    let matchedViaRealpathFallback = false

    if (!record) {
      const fallback = await this.deps.store.findKey(
        (_key, entry) => entry.realpathHash === rpHash
      )
      if (!fallback) return null
      matchedKey = fallback.key
      record = fallback.entry
      matchedViaRealpathFallback = true
    }

    let content = currentContent
    if (content === undefined && matchedViaRealpathFallback) {
      try {
        content = await this.deps.readFile(pathname)
      } catch {
        content = undefined
      }
    }

    const nextContentSha = content !== undefined ? sha256Hex(content) : record.contentSha256
    const shouldReanchor =
      content !== undefined &&
      (matchedViaRealpathFallback || nextContentSha !== record.contentSha256)

    const nextAnnotations = shouldReanchor
      ? reanchorReviewAnnotations(record.annotations, content as string)
      : record.annotations

    const nextIdentity = identity ?? record.identity
    const needsPersist =
      matchedViaRealpathFallback ||
      shouldReanchor ||
      record.realpathHash !== rpHash ||
      (identity !== null && identity !== matchedKey)

    if (needsPersist) {
      const updatedRecord: ReviewAnnotationDocumentRecord = {
        version: RECORD_VERSION,
        identity: nextIdentity,
        realpathHash: rpHash,
        contentSha256: nextContentSha,
        annotations: nextAnnotations,
        updatedAt: (this.deps.now ?? Date.now)()
      }
      await this.deps.store.mutate((documents) => {
        if (matchedKey && matchedKey !== nextIdentity) {
          documents.delete(matchedKey)
        }
        documents.delete(nextIdentity)
        documents.set(nextIdentity, updatedRecord)
        return true
      })
      return updatedRecord
    }

    return record
  }

  async save(
    pathname: string,
    annotations: readonly ReviewAnnotation[],
    currentContent?: string
  ): Promise<ReviewAnnotationDocumentRecord | null> {
    const [identity, rpHash] = await Promise.all([
      this.deps.identity(pathname),
      this.computeRealpathHash(pathname)
    ])
    if (!identity) return null

    let content = currentContent
    if (content === undefined) {
      try {
        content = await this.deps.readFile(pathname)
      } catch {
        content = ''
      }
    }

    const record: ReviewAnnotationDocumentRecord = {
      version: RECORD_VERSION,
      identity,
      realpathHash: rpHash,
      contentSha256: sha256Hex(content),
      annotations: annotations.map(normalizeAnnotation),
      updatedAt: (this.deps.now ?? Date.now)()
    }

    await this.deps.store.mutate((documents) => {
      for (const [key, entry] of documents.entries()) {
        if (key !== identity && entry.realpathHash === rpHash) {
          documents.delete(key)
        }
      }
      documents.delete(identity)
      documents.set(identity, record)
      return true
    })
    return record
  }

  async reanchor(
    pathname: string,
    currentContent: string
  ): Promise<ReviewAnnotationDocumentRecord | null> {
    return this.load(pathname, currentContent)
  }

  async clear(pathname: string): Promise<boolean> {
    const [identity, rpHash] = await Promise.all([
      this.deps.identity(pathname),
      this.computeRealpathHash(pathname)
    ])
    let removed = false
    await this.deps.store.mutate((documents) => {
      if (identity && documents.delete(identity)) {
        removed = true
      }
      for (const [key, entry] of documents.entries()) {
        if (entry.realpathHash === rpHash) {
          documents.delete(key)
          removed = true
        }
      }
      return removed
    })
    return removed
  }

  async rekey(previousIdentity: string, nextIdentity: string): Promise<boolean> {
    if (!previousIdentity || !nextIdentity || previousIdentity === nextIdentity) {
      return false
    }
    let moved = false
    await this.deps.store.mutate((documents) => {
      const existing = documents.get(previousIdentity)
      if (!existing) return false
      documents.delete(previousIdentity)
      documents.delete(nextIdentity)
      documents.set(nextIdentity, {
        ...existing,
        identity: nextIdentity,
        updatedAt: (this.deps.now ?? Date.now)()
      })
      moved = true
      return true
    })
    return moved
  }
}

let defaultStore: ReviewAnnotationStore | null = null

export const getReviewAnnotationStore = (): ReviewAnnotationStore => {
  if (!defaultStore) {
    const sidecarStore = createAtomicUserDataSidecarStore<ReviewAnnotationDocumentRecord>({
      filePath: path.join(app.getPath('userData'), `${STORE_NAMESPACE}.json`),
      version: RECORD_VERSION,
      validateEntry: isReviewAnnotationDocumentRecord
    })
    defaultStore = new ReviewAnnotationStore({
      store: sidecarStore,
      identity: fileIdentity,
      realpath: (pathname) => fs.realpath(pathname),
      readFile: (pathname) => fs.readFile(pathname, 'utf8')
    })
  }
  return defaultStore
}
