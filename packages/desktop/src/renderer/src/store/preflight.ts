import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import {
  PREFLIGHT_PIPELINE_MAX_TIMEOUT_MS,
  toPlainPreflightLoadGlossaryRequest,
  type GlossaryConfig,
  type PreflightIssue,
  type PreflightPipelineReport,
  type PreflightRedactActionResult,
  type PreflightReport,
  type TokenDietOptions,
  type TokenDietResult
} from '@shared/types/preflight'
import {
  analyzeMarkdownPreflight,
  applyAllPreflightQuickFixes,
  applyPreflightQuickFix,
  extractLocalTargetPaths,
  toPlainPreflightTargetRequest
} from '@shared/preflight/preflightEngine'
import { applySensitiveRedaction, scanSensitiveContent } from '@shared/preflight/sensitiveScanner'
import { applyGlossaryReplacements } from '@shared/preflight/glossaryGuard'
import { optimizeMarkdownTokenDiet } from '@shared/preflight/tokenDiet'
import {
  createCorePreflightChecker,
  createGlossaryChecker,
  createRemoteImageChecker,
  createSensitiveScanChecker,
  createStyleLinterSlotChecker,
  PreflightPipeline,
  type PreflightChecker
} from '@shared/preflight/preflightPipeline'
import bus from '@/bus'
import { useEditorStore } from './editor'
import { useProjectStore } from './project'
import { useStyleLinterStore } from './styleLinter'

const EMPTY_REPORT: PreflightReport = {
  errors: [],
  warnings: [],
  issues: [],
  localTargets: [],
  checkedAt: 0
}

const EMPTY_GLOSSARY: GlossaryConfig = {
  enforceCjkSpacing: false,
  entries: []
}

const EMPTY_PIPELINE_REPORT: PreflightPipelineReport = {
  ...EMPTY_REPORT,
  checkerResults: [],
  timedOutCheckers: [],
  timedOut: false,
  totalDurationMs: 0,
  redactedSummary: {
    secretCount: 0,
    piiCount: 0,
    fixableCount: 0
  }
}

export const usePreflightStore = defineStore('preflight', () => {
  const drawerOpen = ref(false)
  const checking = ref(false)
  const report = ref<PreflightReport>(EMPTY_REPORT)
  const pipelineReport = ref<PreflightPipelineReport>(EMPTY_PIPELINE_REPORT)
  const glossaryConfig = ref<GlossaryConfig>(EMPTY_GLOSSARY)
  const lastTokenDiet = ref<TokenDietResult | null>(null)
  const lastPlaintextSnapshot = ref<{ documentId: string; markdown: string } | null>(null)

  const pipeline = new PreflightPipeline({ defaultTimeoutMs: PREFLIGHT_PIPELINE_MAX_TIMEOUT_MS })
  pipeline.register(createCorePreflightChecker())
  pipeline.register(createRemoteImageChecker())
  pipeline.register(createSensitiveScanChecker())
  pipeline.register(createGlossaryChecker())

  let checkSerial = 0
  let unifiedSerial = 0
  const editorStore = useEditorStore()
  const projectStore = useProjectStore()
  const styleLinterStore = useStyleLinterStore()

  pipeline.register(
    createStyleLinterSlotChecker(() =>
      styleLinterStore.enabled ? styleLinterStore.runCheckNow() : []
    )
  )

  const allPassed = computed(
    () => report.value.errors.length === 0 && report.value.warnings.length === 0
  )

  const errorCount = computed(() => report.value.errors.length)
  const warningCount = computed(() => report.value.warnings.length)
  const fixableCount = computed(() => report.value.issues.filter((item) => item.fixable).length)

  async function runCheck(): Promise<PreflightReport> {
    const file = editorStore.currentFile
    if (!file) {
      report.value = EMPTY_REPORT
      return EMPTY_REPORT
    }

    const serial = ++checkSerial
    checking.value = true
    const markdown = file.markdown ?? ''
    const baseFilePath = file.pathname ? String(file.pathname) : null
    const workspaceRoot = projectStore.projectTree?.pathname
      ? String(projectStore.projectTree.pathname)
      : null

    let localTargetExists: Record<string, boolean> = {}
    const targets = extractLocalTargetPaths(markdown)

    if (targets.length > 0 && window.preflight?.checkLocalTargets) {
      try {
        localTargetExists = await window.preflight.checkLocalTargets(
          toPlainPreflightTargetRequest({
            baseFilePath,
            workspaceRoot,
            targets
          })
        )
      } catch {
        localTargetExists = {}
      }
    }

    if (serial !== checkSerial) {
      return report.value
    }

    const baseReport = analyzeMarkdownPreflight(markdown, { localTargetExists })
    const sensitiveIssues = scanSensitiveContent(markdown)
    const styleIssues = styleLinterStore.enabled ? styleLinterStore.filteredIssues : []
    const combinedErrors = [
      ...sensitiveIssues.filter((item) => item.severity === 'error'),
      ...baseReport.errors
    ]
    const combinedWarnings = [
      ...sensitiveIssues.filter((item) => item.severity === 'warning'),
      ...baseReport.warnings,
      ...styleIssues
    ]
    const nextReport: PreflightReport = {
      errors: combinedErrors,
      warnings: combinedWarnings,
      issues: [...combinedErrors, ...combinedWarnings],
      localTargets: baseReport.localTargets,
      checkedAt: baseReport.checkedAt
    }
    report.value = nextReport
    checking.value = false
    return nextReport
  }

  async function openAndRun(): Promise<void> {
    bus.emit('review-annotations:close-panel')
    if (styleLinterStore.enabled) {
      styleLinterStore.runCheckNow()
    }
    drawerOpen.value = true
    await runCheck()
  }

  async function ignoreStyleIssue(issue: PreflightIssue): Promise<void> {
    if (!issue.ignoreKey) return
    await styleLinterStore.ignoreItem(issue.ignoreKey)
    if (drawerOpen.value) {
      await runCheck()
    }
  }

  watch(
    () => [styleLinterStore.enabled, styleLinterStore.ignoredItems.length, styleLinterStore.filterCategory] as const,
    () => {
      if (drawerOpen.value) {
        runCheck().catch(() => undefined)
      }
    }
  )

  function closeDrawer(): void {
    drawerOpen.value = false
  }

  bus.on('preflight-close-drawer', closeDrawer)

  function jumpToIssue(issue: PreflightIssue): void {
    const file = editorStore.currentFile
    if (!file) return
    bus.emit('navigate-document-line', {
      pathname: file.pathname ?? '',
      documentId: file.id ?? '',
      line: Math.max(1, Math.trunc(issue.line || 1))
    })
  }

  async function applyQuickFix(issue: PreflightIssue): Promise<boolean> {
    const file = editorStore.currentFile
    if (!file || file.isReadOnly || !issue.fixable) return false

    const nextMarkdown = applyPreflightQuickFix(file.markdown ?? '', issue)
    if (nextMarkdown === (file.markdown ?? '')) return false

    bus.emit('preflight-apply-markdown', {
      documentId: String(file.id ?? ''),
      markdown: nextMarkdown
    })
    if (file.markdown !== nextMarkdown) {
      file.markdown = nextMarkdown
    }
    await runCheck()
    return true
  }

  async function applyAllQuickFixes(): Promise<boolean> {
    const file = editorStore.currentFile
    if (!file || file.isReadOnly) return false

    const nextMarkdown = applyAllPreflightQuickFixes(file.markdown ?? '')
    if (nextMarkdown === (file.markdown ?? '')) return false

    bus.emit('preflight-apply-markdown', {
      documentId: String(file.id ?? ''),
      markdown: nextMarkdown
    })
    if (file.markdown !== nextMarkdown) {
      file.markdown = nextMarkdown
    }
    await runCheck()
    return true
  }

  async function runUnifiedCheck(
    options: { timeoutMs?: number; overrideGlossary?: GlossaryConfig } = {}
  ): Promise<PreflightPipelineReport> {
    const file = editorStore.currentFile
    if (!file) {
      pipelineReport.value = EMPTY_PIPELINE_REPORT
      return EMPTY_PIPELINE_REPORT
    }

    const serial = ++unifiedSerial
    checking.value = true
    const markdown = file.markdown ?? ''
    const baseFilePath = file.pathname ? String(file.pathname) : null
    const workspaceRoot = projectStore.projectTree?.pathname
      ? String(projectStore.projectTree.pathname)
      : null

    let localTargetExists: Record<string, boolean> = {}
    const targets = extractLocalTargetPaths(markdown)
    if (targets.length > 0 && window.preflight?.checkLocalTargets) {
      try {
        localTargetExists = await window.preflight.checkLocalTargets(
          toPlainPreflightTargetRequest({
            baseFilePath,
            workspaceRoot,
            targets
          })
        )
      } catch {
        localTargetExists = {}
      }
    }

    let resolvedGlossary = options.overrideGlossary ?? glossaryConfig.value
    if (!options.overrideGlossary && window.preflight?.loadGlossary) {
      try {
        const res = await window.preflight.loadGlossary(
          toPlainPreflightLoadGlossaryRequest({ baseFilePath, workspaceRoot })
        )
        if (res?.found && res.config) {
          resolvedGlossary = res.config
          glossaryConfig.value = res.config
        }
      } catch {
        // Keep cached glossary config on IPC error
      }
    }

    const nextReport = await pipeline.run(
      {
        markdown,
        localTargetExists,
        glossaryConfig: resolvedGlossary
      },
      { timeoutMs: options.timeoutMs }
    )

    if (serial !== unifiedSerial) {
      return pipelineReport.value
    }

    pipelineReport.value = nextReport
    checking.value = false
    return nextReport
  }

  function registerChecker(checker: PreflightChecker): void {
    pipeline.register(checker)
  }

  function unregisterChecker(checkerId: string): boolean {
    return pipeline.unregister(checkerId)
  }

  async function applySensitiveRedactionAction(
    targetIssueIds?: readonly string[]
  ): Promise<PreflightRedactActionResult> {
    const file = editorStore.currentFile
    const markdown = file?.markdown ?? ''
    if (!file) {
      return {
        ok: false,
        reason: 'no-changes',
        markdown: '',
        replacedCount: 0,
        skipPlaintextSnapshot: false,
        forbidTempFiles: false,
        snapshotCreated: false
      }
    }

    const isEncryptedDocument = Boolean(file.isEncrypted)
    const isReadOnly = Boolean(file.isReadOnly)
    const documentId = String(file.id ?? '')

    const result = applySensitiveRedaction(
      markdown,
      targetIssueIds,
      { isEncryptedDocument, isReadOnly },
      (prevMd) => {
        if (!isEncryptedDocument) {
          lastPlaintextSnapshot.value = { documentId, markdown: prevMd }
        }
      }
    )

    if (result.ok && result.markdown !== markdown) {
      bus.emit('preflight-apply-markdown', {
        documentId,
        markdown: result.markdown
      })
      if (file.markdown !== result.markdown) {
        file.markdown = result.markdown
      }
      await runUnifiedCheck()
    }
    return result
  }

  async function applyGlossaryFixesAction(
    overrideGlossary?: GlossaryConfig
  ): Promise<PreflightRedactActionResult> {
    const file = editorStore.currentFile
    const markdown = file?.markdown ?? ''
    if (!file) {
      return {
        ok: false,
        reason: 'no-changes',
        markdown: '',
        replacedCount: 0,
        skipPlaintextSnapshot: false,
        forbidTempFiles: false,
        snapshotCreated: false
      }
    }

    const isEncryptedDocument = Boolean(file.isEncrypted)
    const isReadOnly = Boolean(file.isReadOnly)
    const documentId = String(file.id ?? '')

    const result = applyGlossaryReplacements(
      markdown,
      overrideGlossary ?? glossaryConfig.value,
      { isEncryptedDocument, isReadOnly },
      (prevMd) => {
        if (!isEncryptedDocument) {
          lastPlaintextSnapshot.value = { documentId, markdown: prevMd }
        }
      }
    )

    if (result.ok && result.markdown !== markdown) {
      bus.emit('preflight-apply-markdown', {
        documentId,
        markdown: result.markdown
      })
      if (file.markdown !== result.markdown) {
        file.markdown = result.markdown
      }
      await runUnifiedCheck()
    }
    return result
  }

  function runTokenDiet(
    markdownOverride?: string,
    options?: TokenDietOptions
  ): TokenDietResult {
    const sourceMarkdown =
      typeof markdownOverride === 'string'
        ? markdownOverride
        : (editorStore.currentFile?.markdown ?? '')
    const result = optimizeMarkdownTokenDiet(sourceMarkdown, options)
    lastTokenDiet.value = result
    return result
  }

  return {
    drawerOpen,
    checking,
    report,
    pipelineReport,
    glossaryConfig,
    lastTokenDiet,
    lastPlaintextSnapshot,
    allPassed,
    errorCount,
    warningCount,
    fixableCount,
    runCheck,
    runUnifiedCheck,
    registerChecker,
    unregisterChecker,
    applySensitiveRedactionAction,
    applyGlossaryFixesAction,
    ignoreStyleIssue,
    runTokenDiet,
    openAndRun,
    closeDrawer,
    jumpToIssue,
    applyQuickFix,
    applyAllQuickFixes
  }
})
