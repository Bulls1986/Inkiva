import { Service, type Context } from '@inkiva/kernel'
import { runStyleChecks } from '@shared/styleLinter/styleLinterEngine'
import type { Disposer, InlineRangeDecoration, ReadOnlyDecorationPort } from '@shared/types/contracts'
import type { PreflightIssue } from '@shared/types/preflight'
import type { StyleLintOptions } from '@shared/types/styleLinter'

export const STYLE_LINTER_PLUGIN_ID = 'inkiva.style-linter'
export const STYLE_LINTER_SERVICE_NAME = 'style-linter'

export interface StyleLinterPluginConfig {
  decorationPort?: ReadOnlyDecorationPort
  initialIgnoredKeys?: readonly string[]
}

export class StyleLinterService extends Service<StyleLinterPluginConfig> {
  private readonly ignoredKeys = new Set<string>()
  private readonly issuesByDoc = new Map<string, readonly PreflightIssue[]>()
  private readonly lastMarkdownByDoc = new Map<string, string>()
  private disposeProvider: Disposer | null = null

  constructor(ctx: Context, config: StyleLinterPluginConfig = {}) {
    super(ctx, STYLE_LINTER_SERVICE_NAME, config)
    for (const key of config.initialIgnoredKeys ?? []) {
      if (typeof key === 'string' && key.trim()) {
        this.ignoredKeys.add(key.trim())
      }
    }
  }

  override start(): void {
    const port = this.config.decorationPort
    if (port && !this.disposeProvider) {
      this.disposeProvider = port.registerProvider({ id: STYLE_LINTER_PLUGIN_ID })
      this.ctx.effect(() => {
        this.disposeProvider?.()
        this.disposeProvider = null
      })
    }
  }

  override stop(): void {
    if (this.config.decorationPort) {
      this.config.decorationPort.clearDecorations(STYLE_LINTER_PLUGIN_ID)
    }
    this.disposeProvider?.()
    this.disposeProvider = null
    this.issuesByDoc.clear()
    this.lastMarkdownByDoc.clear()
  }

  analyzeDocument(
    documentId: string,
    markdown: string,
    options: StyleLintOptions = {}
  ): PreflightIssue[] {
    if (!documentId) return []
    const mergedIgnored = new Set<string>(this.ignoredKeys)
    for (const key of options.ignoredKeys ?? []) {
      if (key.trim()) mergedIgnored.add(key.trim())
    }
    const findings = runStyleChecks(markdown, {
      ...options,
      ignoredKeys: Array.from(mergedIgnored)
    })
    this.lastMarkdownByDoc.set(documentId, markdown)
    this.issuesByDoc.set(documentId, findings)
    this.projectDocument(documentId)
    return findings
  }

  getIssues(documentId: string): readonly PreflightIssue[] {
    const list = this.issuesByDoc.get(documentId) ?? []
    if (this.ignoredKeys.size === 0) return list
    return list.filter((item) => !item.ignoreKey || !this.ignoredKeys.has(item.ignoreKey))
  }

  ignoreKey(key: string): void {
    const trimmed = key.trim()
    if (!trimmed) return
    this.ignoredKeys.add(trimmed)
    for (const docId of this.issuesByDoc.keys()) {
      this.projectDocument(docId)
    }
  }

  unignoreKey(key: string): void {
    const trimmed = key.trim()
    if (!this.ignoredKeys.delete(trimmed)) return
    for (const [docId, markdown] of this.lastMarkdownByDoc.entries()) {
      this.analyzeDocument(docId, markdown)
    }
  }

  setIgnoredKeys(keys: readonly string[]): void {
    this.ignoredKeys.clear()
    for (const key of keys) {
      if (typeof key === 'string' && key.trim()) {
        this.ignoredKeys.add(key.trim())
      }
    }
    for (const [docId, markdown] of this.lastMarkdownByDoc.entries()) {
      this.analyzeDocument(docId, markdown)
    }
  }

  getIgnoredKeys(): string[] {
    return Array.from(this.ignoredKeys)
  }

  clearDocument(documentId?: string): void {
    if (documentId !== undefined) {
      this.issuesByDoc.delete(documentId)
      this.lastMarkdownByDoc.delete(documentId)
      this.config.decorationPort?.clearDecorations(STYLE_LINTER_PLUGIN_ID, documentId)
      return
    }
    this.issuesByDoc.clear()
    this.lastMarkdownByDoc.clear()
    this.config.decorationPort?.clearDecorations(STYLE_LINTER_PLUGIN_ID)
  }

  private projectDocument(documentId: string): void {
    const port = this.config.decorationPort
    if (!port) return
    const active = this.getIssues(documentId)
    const inlineDecorations: InlineRangeDecoration[] = active.map((issue) => ({
      id: issue.id,
      kind: 'inline-range',
      startLine: issue.startLine ?? issue.line,
      endLine: issue.endLine ?? issue.line,
      startColumn: issue.startColumn,
      endColumn: issue.endColumn,
      severity: issue.category === 'long-sentence' ? 'info' : 'warning',
      message: issue.message,
      source: STYLE_LINTER_PLUGIN_ID
    }))
    port.setDecorations(STYLE_LINTER_PLUGIN_ID, documentId, inlineDecorations)
  }
}

export function styleLinterPlugin(
  ctx: Context,
  config: StyleLinterPluginConfig = {}
): () => void {
  const service = new StyleLinterService(ctx, config)
  service.start()
  const unregisterService = ctx.provide(STYLE_LINTER_SERVICE_NAME, service)
  ctx.effect(() => {
    service.stop()
  })
  return () => {
    unregisterService()
  }
}
