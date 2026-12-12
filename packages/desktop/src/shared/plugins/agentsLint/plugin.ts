import { Service, type Context, type PluginFunction } from '@inkiva/kernel'
import { lintAgentSpecDocument } from './rules'
import type { AgentLintInput, AgentLintResult } from './types'

export const AGENTS_LINT_SERVICE_NAME = 'agentsLint'

export interface AgentsLintPluginConfig {
  defaultEnabled?: boolean
}

export class AgentsLintService extends Service<AgentsLintPluginConfig> {
  private _lastResult: AgentLintResult | null = null

  constructor(ctx: Context, config: AgentsLintPluginConfig = {}) {
    super(ctx, AGENTS_LINT_SERVICE_NAME, config)
  }

  get lastResult(): AgentLintResult | null {
    return this._lastResult
  }

  override start(): void {
    this.ctx.effect(
      this.ctx.on('agentsLint:run', (input) => {
        if (input && typeof input === 'object') {
          this.lint(input as AgentLintInput)
        }
      })
    )
  }

  override stop(): void {
    this._lastResult = null
  }

  lint(input: AgentLintInput): AgentLintResult {
    const result = lintAgentSpecDocument(input)
    this._lastResult = result
    this.ctx.emit('agentsLint:updated', result)
    return result
  }
}

export function agentsLintPlugin(
  ctx: Context,
  config: AgentsLintPluginConfig = {}
): () => void {
  const service = new AgentsLintService(ctx, config)
  service.start()
  const unregisterService = ctx.provide(AGENTS_LINT_SERVICE_NAME, service)
  ctx.effect(() => {
    service.stop()
  })
  return () => {
    unregisterService()
  }
}
