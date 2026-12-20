import type { Context, Disposer } from '@inkiva/kernel'
import { createDiagramNodeViewPlugin, type DiagramNodeViewPluginOptions } from './diagramNodeViewPlugin'
import { createMathNodeViewPlugin, type MathNodeViewPluginOptions } from './mathNodeViewPlugin'
import { createTableNodeViewPlugin } from './tableNodeViewPlugin'
import { createTaskListPlugin } from './taskListPlugin'
import type { BuiltinPluginHostLike } from './types'

export * from './types'
export {
  createTableNodeViewPlugin,
  parseGfmTable,
  serializeGfmTable,
  type GfmTableModel,
  type TableAlign,
  type TableNodeViewActions,
  type TableNodeViewPluginHandle
} from './tableNodeViewPlugin'
export {
  createTaskListPlugin,
  parseTaskItem,
  toggleTaskItemMarkdown,
  type TaskListPluginHandle
} from './taskListPlugin'
export {
  createMathNodeViewPlugin,
  type MathNodeViewPluginHandle,
  type MathNodeViewPluginOptions,
  type MathRenderFn
} from './mathNodeViewPlugin'
export {
  createDiagramNodeViewPlugin,
  parseDiagramFence,
  type DiagramNodeViewPluginHandle,
  type DiagramNodeViewPluginOptions,
  type DiagramRenderFn
} from './diagramNodeViewPlugin'

export interface RegisterBuiltinPluginsOptions {
  math?: MathNodeViewPluginOptions
  diagram?: DiagramNodeViewPluginOptions
}

export interface BuiltinPluginHandles {
  readonly table: ReturnType<typeof createTableNodeViewPlugin>
  readonly taskList: ReturnType<typeof createTaskListPlugin>
  readonly math: ReturnType<typeof createMathNodeViewPlugin>
  readonly diagram: ReturnType<typeof createDiagramNodeViewPlugin>
  dispose(): void
}

/**
 * Registers all four M2 built-in NodeView plugins (`table`, `task-list`, `math`, `diagram`)
 * onto a `@inkiva/kernel` `Context` using `ctx.effect(...)`, guaranteeing LIFO disposal
 * whenever the owning plugin fork is disposed.
 */
export function registerBuiltinNodeViewPlugins(
  ctx: Context,
  host: BuiltinPluginHostLike,
  options: RegisterBuiltinPluginsOptions = {}
): BuiltinPluginHandles {
  const table = createTableNodeViewPlugin()
  const taskList = createTaskListPlugin()
  const math = createMathNodeViewPlugin(options.math)
  const diagram = createDiagramNodeViewPlugin(options.diagram)

  const disposers: Disposer[] = [
    ctx.effect(host.registerNodeView(table.provider)),
    ctx.effect(host.registerNodeView(taskList.provider)),
    ctx.effect(host.registerNodeView(math.provider)),
    ctx.effect(host.registerNodeView(diagram.provider))
  ]

  for (const cmd of table.commands) {
    disposers.push(ctx.effect(host.registerCommand(cmd)))
  }
  for (const km of table.keymaps) {
    disposers.push(ctx.effect(host.registerKeymap(km)))
  }

  return {
    table,
    taskList,
    math,
    diagram,
    dispose() {
      while (disposers.length > 0) {
        const fn = disposers.pop()!
        fn()
      }
    }
  }
}
