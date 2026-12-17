import { Service, type Context } from '@inkiva/kernel'
import {
  toPlainCodeRunAbortRequest,
  toPlainCodeRunExecuteRequest,
  type CodeRunAPI,
  type CodeRunExecuteResult,
  type CodeRunRuntimeStatus,
  type ExecutableCodeBlock
} from '@shared/types/codeRun'
import {
  codeExecutionOutputs,
  type ManagedCodeExecutionOutputsRegistry
} from './outputsRegistry'
import type { CodeRunExecutionOptions, CodeRunPluginConfig } from './types'

export const CODE_RUN_PLUGIN_ID = 'inkiva.code-run'
export const CODE_RUN_SERVICE_NAME = 'code-run'

let runSequence = 0

function createRunId(tabId: string, blockId: string): string {
  runSequence += 1
  return `code-run-${tabId}-${blockId}-${Date.now()}-${runSequence}`
}

function keyForRun(tabId: string, blockId: string): string {
  return `${tabId}\0${blockId}`
}

export class CodeRunService extends Service<CodeRunPluginConfig> {
  public readonly registry: ManagedCodeExecutionOutputsRegistry
  private readonly activeRunIds = new Map<string, string>()

  constructor(ctx: Context, config: CodeRunPluginConfig = {}) {
    super(ctx, CODE_RUN_SERVICE_NAME, config)
    this.registry =
      (config.registry as ManagedCodeExecutionOutputsRegistry | undefined) ?? codeExecutionOutputs
  }

  private resolveBridge(): CodeRunAPI | undefined {
    if (this.config.bridge) return this.config.bridge
    const g = globalThis as { window?: { codeRun?: CodeRunAPI } }
    return g.window?.codeRun
  }

  override stop(): void {
    const bridge = this.resolveBridge()
    for (const runId of this.activeRunIds.values()) {
      void bridge?.abort?.(toPlainCodeRunAbortRequest({ runId })).catch(() => undefined)
    }
    this.activeRunIds.clear()
    this.registry.clearAll()
  }

  async probeRuntimes(refresh = false): Promise<CodeRunRuntimeStatus[]> {
    const bridge = this.resolveBridge()
    if (!bridge?.probe) return []
    const res = await bridge.probe(Boolean(refresh))
    return Array.isArray(res?.runtimes) ? res.runtimes : []
  }

  async runBlock(
    tabId: string,
    block: ExecutableCodeBlock,
    options: CodeRunExecutionOptions
  ): Promise<CodeRunExecuteResult | null> {
    if (!tabId || !block?.blockId) return null
    if (this.config.isReadOnly?.()) return null

    const bridge = this.resolveBridge()
    if (!bridge?.execute) return null

    const mapKey = keyForRun(tabId, block.blockId)
    const previousRunId = this.activeRunIds.get(mapKey)
    if (previousRunId) {
      await this.abortBlock(tabId, block.blockId)
    }

    const runId = createRunId(tabId, block.blockId)
    this.activeRunIds.set(mapKey, runId)
    this.registry.setRunning(tabId, block.blockId, runId, block.language)

    try {
      const result = await bridge.execute(
        toPlainCodeRunExecuteRequest({
          runId,
          tabId,
          blockId: block.blockId,
          language: block.language,
          code: block.code,
          cwd: options.cwd ?? null,
          timeoutMs: options.timeoutMs,
          maxOutputBytes: options.maxOutputBytes
        })
      )

      // Drop stale completion if superseded or tab was cleared while running.
      if (this.activeRunIds.get(mapKey) !== runId) {
        return result
      }
      this.activeRunIds.delete(mapKey)

      const status = result.aborted
        ? 'aborted'
        : result.timedOut
          ? 'timeout'
          : result.ok && result.exitCode === 0
            ? 'success'
            : 'error'

      this.registry.setOutput(tabId, block.blockId, {
        runId,
        language: block.language,
        status,
        stdout: result.stdout,
        stderr: result.stderr,
        exitCode: result.exitCode,
        durationMs: result.durationMs,
        truncated: result.truncated,
        errorCode: result.errorCode,
        message: result.message,
        updatedAt: Date.now(),
        collapsed: false
      })
      return result
    } catch (error) {
      if (this.activeRunIds.get(mapKey) === runId) {
        this.activeRunIds.delete(mapKey)
        const message = error instanceof Error ? error.message : 'Code execution failed'
        this.registry.setOutput(tabId, block.blockId, {
          runId,
          language: block.language,
          status: 'error',
          stdout: '',
          stderr: message,
          exitCode: null,
          durationMs: 0,
          truncated: false,
          errorCode: 'unknown',
          message,
          updatedAt: Date.now(),
          collapsed: false
        })
      }
      return null
    }
  }

  async abortBlock(tabId: string, blockId: string): Promise<boolean> {
    const mapKey = keyForRun(tabId, blockId)
    const runId = this.activeRunIds.get(mapKey)
    if (!runId) return false
    const bridge = this.resolveBridge()
    if (!bridge?.abort) return false
    return await bridge.abort(toPlainCodeRunAbortRequest({ runId }))
  }

  clearTab(tabId: string): void {
    if (!tabId) return
    const bridge = this.resolveBridge()
    const prefix = `${tabId}\0`
    for (const [key, runId] of this.activeRunIds.entries()) {
      if (!key.startsWith(prefix)) continue
      this.activeRunIds.delete(key)
      void bridge?.abort?.(toPlainCodeRunAbortRequest({ runId })).catch(() => undefined)
    }
    this.registry.clearTab(tabId)
  }
}

export function codeRunPlugin(
  ctx: Context,
  config: CodeRunPluginConfig = {}
): () => void {
  const service = new CodeRunService(ctx, config)
  const unregisterService = ctx.provide(CODE_RUN_SERVICE_NAME, service)
  ctx.effect(() => {
    service.stop()
  })
  return () => {
    unregisterService()
  }
}
