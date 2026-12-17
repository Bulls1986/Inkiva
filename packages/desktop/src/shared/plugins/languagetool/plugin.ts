import { Service, type Context } from '@inkiva/kernel'
import type { Disposer, InlineRangeDecoration, ReadOnlyDecorationPort } from '@shared/types/contracts'
import {
  LANGUAGETOOL_PLUGIN_ID,
  LANGUAGETOOL_SERVICE_NAME,
  type LanguagetoolDiagnostic
} from '@shared/types/languagetool'

export interface LanguagetoolPluginConfig {
  decorationPort?: ReadOnlyDecorationPort
  initialIgnoredRules?: readonly string[]
}

export class LanguagetoolService extends Service<LanguagetoolPluginConfig> {
  private readonly ignoredRules = new Set<string>()
  private readonly diagnosticsByDoc = new Map<string, readonly LanguagetoolDiagnostic[]>()
  private disposeProvider: Disposer | null = null

  constructor(ctx: Context, config: LanguagetoolPluginConfig = {}) {
    super(ctx, LANGUAGETOOL_SERVICE_NAME, config)
    for (const ruleId of config.initialIgnoredRules ?? []) {
      if (typeof ruleId === 'string' && ruleId.trim()) {
        this.ignoredRules.add(ruleId.trim())
      }
    }
  }

  override start(): void {
    const port = this.config.decorationPort
    if (port && !this.disposeProvider) {
      this.disposeProvider = port.registerProvider({ id: LANGUAGETOOL_PLUGIN_ID })
      this.ctx.effect(() => {
        this.disposeProvider?.()
        this.disposeProvider = null
      })
    }
  }

  override stop(): void {
    if (this.config.decorationPort) {
      this.config.decorationPort.clearDecorations(LANGUAGETOOL_PLUGIN_ID)
    }
    this.disposeProvider?.()
    this.disposeProvider = null
    this.diagnosticsByDoc.clear()
  }

  setIgnoredRules(ruleIds: readonly string[]): void {
    this.ignoredRules.clear()
    for (const ruleId of ruleIds) {
      if (typeof ruleId === 'string' && ruleId.trim()) {
        this.ignoredRules.add(ruleId.trim())
      }
    }
    for (const docId of this.diagnosticsByDoc.keys()) {
      this.projectDocument(docId)
    }
  }

  ignoreRule(ruleId: string): void {
    const trimmed = ruleId.trim()
    if (!trimmed) return
    this.ignoredRules.add(trimmed)
    for (const docId of this.diagnosticsByDoc.keys()) {
      this.projectDocument(docId)
    }
  }

  unignoreRule(ruleId: string): void {
    if (this.ignoredRules.delete(ruleId.trim())) {
      for (const docId of this.diagnosticsByDoc.keys()) {
        this.projectDocument(docId)
      }
    }
  }

  getIgnoredRules(): string[] {
    return Array.from(this.ignoredRules)
  }

  getIgnoredRuleSet(): ReadonlySet<string> {
    return this.ignoredRules
  }

  setDiagnostics(documentId: string, diagnostics: readonly LanguagetoolDiagnostic[]): void {
    this.diagnosticsByDoc.set(documentId, [...diagnostics])
    this.projectDocument(documentId)
  }

  getDiagnostics(documentId: string): readonly LanguagetoolDiagnostic[] {
    const list = this.diagnosticsByDoc.get(documentId) ?? []
    if (this.ignoredRules.size === 0) return list
    return list.filter((d) => !this.ignoredRules.has(d.ruleId))
  }

  clearDiagnostics(documentId?: string): void {
    if (documentId !== undefined) {
      this.diagnosticsByDoc.delete(documentId)
      this.config.decorationPort?.clearDecorations(LANGUAGETOOL_PLUGIN_ID, documentId)
      return
    }
    this.diagnosticsByDoc.clear()
    this.config.decorationPort?.clearDecorations(LANGUAGETOOL_PLUGIN_ID)
  }

  private projectDocument(documentId: string): void {
    const port = this.config.decorationPort
    if (!port) return
    const active = this.getDiagnostics(documentId)
    const inlineDecorations: InlineRangeDecoration[] = active.map((diag) => ({
      id: diag.id,
      kind: 'inline-range',
      startLine: diag.startLine,
      endLine: diag.endLine,
      startColumn: diag.startColumn,
      endColumn: diag.endColumn,
      severity: diag.severity,
      message: diag.message,
      source: LANGUAGETOOL_PLUGIN_ID
    }))
    port.setDecorations(LANGUAGETOOL_PLUGIN_ID, documentId, inlineDecorations)
  }
}

export function languagetoolPlugin(
  ctx: Context,
  config: LanguagetoolPluginConfig = {}
): () => void {
  const service = new LanguagetoolService(ctx, config)
  service.start()
  const unregisterService = ctx.provide(LANGUAGETOOL_SERVICE_NAME, service)
  ctx.effect(() => {
    service.stop()
  })
  return () => {
    unregisterService()
  }
}
