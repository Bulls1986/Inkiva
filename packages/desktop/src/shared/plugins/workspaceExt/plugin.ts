import { Service, type Context, type PluginFunction } from '@inkiva/kernel'
import type {
  GanttRenderOptions,
  GanttTaskInput,
  JsonCanvasParseResult
} from '@shared/types/workspaceExt'
import { buildGanttTimeline, renderGanttSvg } from '@shared/workspaceExt/ganttTimeline'
import { parseJsonCanvas } from '@shared/workspaceExt/jsonCanvasModel'

export const WORKSPACE_EXT_PLUGIN_ID = 'inkiva.workspace-ext'
export const WORKSPACE_EXT_SERVICE_NAME = 'workspace-ext'

export interface WorkspaceExtPluginConfig {
  enabled?: boolean
  onDispose?: () => void
}

export interface WorkspaceExtPluginOptions {
  initialConfig?: WorkspaceExtPluginConfig
}

/**
 * Optional @inkiva/kernel service exposing Wave 9G pure canvas/gantt helpers
 * without startup file scans or eager watchers.
 */
export class WorkspaceExtService extends Service<WorkspaceExtPluginConfig> {
  private enabled: boolean

  constructor(ctx: Context, config: WorkspaceExtPluginConfig = {}) {
    super(ctx, WORKSPACE_EXT_SERVICE_NAME, config)
    this.enabled = Boolean(config.enabled)
  }

  isEnabled(): boolean {
    return this.enabled
  }

  setEnabled(next: boolean): void {
    this.enabled = Boolean(next)
  }

  override stop(): void {
    this.config.onDispose?.()
  }

  parseCanvas(rawJson: string): JsonCanvasParseResult {
    return parseJsonCanvas(rawJson)
  }

  buildAndRenderGanttSvg(
    tasks: readonly GanttTaskInput[],
    options: { todayIso?: string } & GanttRenderOptions = {}
  ): string {
    const model = buildGanttTimeline(tasks, { todayIso: options.todayIso })
    return renderGanttSvg(model, options)
  }
}

export const createWorkspaceExtPlugin = (
  options: WorkspaceExtPluginOptions = {}
): PluginFunction<WorkspaceExtPluginConfig | void> => {
  return function workspaceExtPlugin(ctx: Context, runtimeConfig?: WorkspaceExtPluginConfig | void) {
    const merged: WorkspaceExtPluginConfig = {
      enabled: false,
      ...(options.initialConfig ?? {}),
      ...(runtimeConfig ?? {})
    }
    const service = new WorkspaceExtService(ctx, merged)
    ctx.provide(WORKSPACE_EXT_SERVICE_NAME, service)
    ctx.effect(() => {
      service.stop()
    })
  }
}
