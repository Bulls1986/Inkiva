import {
  PREFLIGHT_PIPELINE_MAX_TIMEOUT_MS,
  type GlossaryConfig,
  type PreflightCheckerRunResult,
  type PreflightIssue,
  type PreflightLocalTargetCheckResult,
  type PreflightPipelineReport
} from '../types/preflight'
import { analyzeMarkdownPreflight } from './preflightEngine'
import { scanSensitiveContent } from './sensitiveScanner'
import { scanGlossaryIssues } from './glossaryGuard'
import {
  buildLineStartOffsets,
  collectProtectedSpans,
  isOffsetProtected,
  offsetToLineNumber
} from './protectedMarkdownSpans'

export interface PreflightPipelineContext {
  markdown: string
  localTargetExists?: PreflightLocalTargetCheckResult
  glossaryConfig?: GlossaryConfig
  now?: number
}

export interface PreflightChecker {
  readonly id: string
  run(context: PreflightPipelineContext): Promise<PreflightIssue[]> | PreflightIssue[]
}

export interface RunPreflightPipelineOptions {
  timeoutMs?: number
  now?: number
}

const REMOTE_IMAGE_MD_RE = /!\[([^\]]*)\]\(\s*(https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\s*\)/gi

function clampTimeoutMs(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return PREFLIGHT_PIPELINE_MAX_TIMEOUT_MS
  }
  return Math.min(PREFLIGHT_PIPELINE_MAX_TIMEOUT_MS, Math.max(1, Math.trunc(raw)))
}

export function createCorePreflightChecker(): PreflightChecker {
  return {
    id: 'core-preflight',
    run: (ctx) => {
      const report = analyzeMarkdownPreflight(ctx.markdown, {
        localTargetExists: ctx.localTargetExists,
        now: ctx.now
      })
      return report.issues.map((issue) => ({
        ...issue,
        source: issue.source ?? 'core-preflight',
        category:
          issue.category ??
          (issue.ruleId === 'missing-local-image' ||
          issue.ruleId === 'broken-local-link' ||
          issue.ruleId === 'unclosed-code-fence' ||
          issue.ruleId === 'unclosed-math-block'
            ? 'integrity'
            : 'formatting')
      }))
    }
  }
}

export function createRemoteImageChecker(): PreflightChecker {
  return {
    id: 'remote-images',
    run: (ctx) => {
      const text = ctx.markdown ?? ''
      if (!text) return []
      const protectedSpans = collectProtectedSpans(text, {
        includeFrontmatter: true,
        includeCodeFences: true,
        includeInlineCode: true,
        includeUrls: false
      })
      const lineStarts = buildLineStartOffsets(text)
      const issues: PreflightIssue[] = []
      REMOTE_IMAGE_MD_RE.lastIndex = 0
      let m: RegExpExecArray | null
      let seq = 0
      while ((m = REMOTE_IMAGE_MD_RE.exec(text)) !== null) {
        const from = m.index
        const to = from + m[0].length
        if (isOffsetProtected(from, to, protectedSpans)) continue
        seq += 1
        const line = offsetToLineNumber(from, lineStarts)
        const url = m[2] ?? ''
        issues.push({
          id: `unlocalized-remote-image:${line}:${seq}`,
          severity: 'warning',
          ruleId: 'unlocalized-remote-image',
          line,
          category: 'integrity',
          source: 'remote-images',
          target: url,
          linkText: (m[1] ?? '').trim(),
          fixable: false,
          message: `Unlocalized remote image: ${url}`
        })
      }
      return issues
    }
  }
}

export function createSensitiveScanChecker(): PreflightChecker {
  return {
    id: 'sensitive-scan',
    run: (ctx) => scanSensitiveContent(ctx.markdown)
  }
}

export function createGlossaryChecker(): PreflightChecker {
  return {
    id: 'glossary-guard',
    run: (ctx) => {
      if (!ctx.glossaryConfig) return []
      return scanGlossaryIssues(ctx.markdown, ctx.glossaryConfig)
    }
  }
}

export type ExternalStyleCheckRunner = (
  markdown: string
) => Promise<PreflightIssue[]> | PreflightIssue[]

/**
 * Plugin slot reserved for BL-076 (`runStyleChecks`) or future `@inkiva/kernel` linters.
 */
export function createStyleLinterSlotChecker(runner: ExternalStyleCheckRunner): PreflightChecker {
  return {
    id: 'style-linter',
    run: async(ctx) => {
      const issues = await runner(ctx.markdown)
      return Array.isArray(issues)
        ? issues.map((issue) => ({
          ...issue,
          source: issue.source ?? 'style-linter',
          category: issue.category ?? 'style'
        }))
        : []
    }
  }
}

async function runSingleCheckerWithTimeout(
  checker: PreflightChecker,
  context: PreflightPipelineContext,
  timeoutMs: number
): Promise<PreflightCheckerRunResult> {
  const startedAt = Date.now()
  let timer: ReturnType<typeof setTimeout> | null = null

  const timeoutPromise = new Promise<'__TIMEOUT__'>((resolve) => {
    timer = setTimeout(() => resolve('__TIMEOUT__'), timeoutMs)
  })

  const execPromise = Promise.resolve()
    .then(() => checker.run(context))
    .then((issues) => ({ ok: true as const, issues: Array.isArray(issues) ? issues : [] }))
    .catch((err: unknown) => ({
      ok: false as const,
      errorMessage: err instanceof Error ? err.message : String(err)
    }))

  const outcome = await Promise.race([execPromise, timeoutPromise])
  if (timer !== null) clearTimeout(timer)
  const durationMs = Math.max(0, Date.now() - startedAt)

  if (outcome === '__TIMEOUT__') {
    return {
      checkerId: checker.id,
      status: 'skipped-timeout',
      durationMs,
      issues: []
    }
  }

  if (!outcome.ok) {
    return {
      checkerId: checker.id,
      status: 'error',
      durationMs,
      issues: [],
      errorMessage: outcome.errorMessage
    }
  }

  return {
    checkerId: checker.id,
    status: 'completed',
    durationMs,
    issues: outcome.issues
  }
}

export class PreflightPipeline {
  private readonly checkers = new Map<string, PreflightChecker>()
  private readonly defaultTimeoutMs: number

  constructor(options: { defaultTimeoutMs?: number } = {}) {
    this.defaultTimeoutMs = clampTimeoutMs(options.defaultTimeoutMs)
  }

  register(checker: PreflightChecker): void {
    this.checkers.set(checker.id, checker)
  }

  unregister(checkerId: string): boolean {
    return this.checkers.delete(checkerId)
  }

  listCheckerIds(): string[] {
    return Array.from(this.checkers.keys())
  }

  async run(
    context: PreflightPipelineContext,
    options: RunPreflightPipelineOptions = {}
  ): Promise<PreflightPipelineReport> {
    const startedAt = Date.now()
    const timeoutMs = clampTimeoutMs(options.timeoutMs ?? this.defaultTimeoutMs)
    const now = options.now ?? startedAt

    const checkerList = Array.from(this.checkers.values())
    const checkerResults = await Promise.all(
      checkerList.map((checker) => runSingleCheckerWithTimeout(checker, context, timeoutMs))
    )

    const allIssues: PreflightIssue[] = []
    const timedOutCheckers: string[] = []
    for (const res of checkerResults) {
      if (res.status === 'skipped-timeout') {
        timedOutCheckers.push(res.checkerId)
      } else if (res.status === 'completed') {
        allIssues.push(...res.issues)
      }
    }

    const errors = allIssues.filter((i) => i.severity === 'error').sort((a, b) => a.line - b.line)
    const warnings = allIssues.filter((i) => i.severity === 'warning').sort((a, b) => a.line - b.line)
    const sortedIssues = [...errors, ...warnings]

    const coreTargets = analyzeMarkdownPreflight(context.markdown, {
      localTargetExists: context.localTargetExists,
      now
    }).localTargets

    const secretCount = sortedIssues.filter((i) => i.ruleId === 'sensitive-secret').length
    const piiCount = sortedIssues.filter((i) => i.ruleId === 'sensitive-pii').length
    const fixableCount = sortedIssues.filter((i) => i.fixable).length

    return {
      errors,
      warnings,
      issues: sortedIssues,
      localTargets: coreTargets,
      checkedAt: now,
      checkerResults,
      timedOutCheckers,
      timedOut: timedOutCheckers.length > 0,
      totalDurationMs: Math.max(0, Date.now() - startedAt),
      redactedSummary: {
        secretCount,
        piiCount,
        fixableCount
      }
    }
  }
}
