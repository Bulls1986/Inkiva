import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { PreflightIssue, PreflightReport } from '@shared/types/preflight'
import {
  analyzeMarkdownPreflight,
  applyAllPreflightQuickFixes,
  applyPreflightQuickFix,
  extractLocalTargetPaths,
  toPlainPreflightTargetRequest
} from '@shared/preflight/preflightEngine'
import bus from '@/bus'
import { useEditorStore } from './editor'
import { useProjectStore } from './project'

const EMPTY_REPORT: PreflightReport = {
  errors: [],
  warnings: [],
  issues: [],
  localTargets: [],
  checkedAt: 0
}

export const usePreflightStore = defineStore('preflight', () => {
  const drawerOpen = ref(false)
  const checking = ref(false)
  const report = ref<PreflightReport>(EMPTY_REPORT)

  let checkSerial = 0
  const editorStore = useEditorStore()
  const projectStore = useProjectStore()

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

    const nextReport = analyzeMarkdownPreflight(markdown, { localTargetExists })
    report.value = nextReport
    checking.value = false
    return nextReport
  }

  async function openAndRun(): Promise<void> {
    bus.emit('style-linter-close-drawer')
    drawerOpen.value = true
    await runCheck()
  }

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

  return {
    drawerOpen,
    checking,
    report,
    allPassed,
    errorCount,
    warningCount,
    fixableCount,
    runCheck,
    openAndRun,
    closeDrawer,
    jumpToIssue,
    applyQuickFix,
    applyAllQuickFixes
  }
})
