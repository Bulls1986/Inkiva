import { BlockKind } from '@inkiva/inkivaya'
import {
  addDomListener,
  clearChildren,
  type BuiltinNodeViewStats,
  type NodeViewInstance,
  type NodeViewMountContext,
  type NodeViewProvider
} from './types'

const TASK_ITEM_RE = /^(\s*[-*+]\s+\[)([ xX])(\])(.*)$/

interface ParsedTaskItem {
  prefix: string
  checked: boolean
  suffix: string
  label: string
}

export function parseTaskItem(rawText: string): ParsedTaskItem | null {
  const match = TASK_ITEM_RE.exec(rawText)
  if (!match) return null
  return {
    prefix: match[1],
    checked: match[2].toLowerCase() === 'x',
    suffix: match[3] + match[4],
    label: match[4].replace(/^\s+/, '')
  }
}

export function toggleTaskItemMarkdown(rawText: string): string | null {
  const parsed = parseTaskItem(rawText)
  if (!parsed) return null
  const mark = parsed.checked ? ' ' : 'x'
  return `${parsed.prefix}${mark}${parsed.suffix}`
}

export interface TaskListPluginHandle {
  readonly provider: NodeViewProvider
  readonly stats: BuiltinNodeViewStats
}

/**
 * Built-in GFM task-list NodeView plugin (M2-ARCH-CONTRACT §2.2).
 * Atomically toggles `[ ]` <-> `[x]` via a single `commitBlockText` (1-step Undo)
 * and updates checkbox/label nodes in place without tearing down the block.
 */
export function createTaskListPlugin(): TaskListPluginHandle {
  const stats: BuiltinNodeViewStats = {
    totalMounts: 0,
    totalUnmounts: 0,
    activeMounts: 0,
    firstScreenSyncRender: 0,
    asyncRenderCount: 0
  }

  const provider: NodeViewProvider = {
    id: 'builtin.task-list',
    blockKinds: [BlockKind.ListItem],
    priority: 10,
    mount(ctx: NodeViewMountContext): NodeViewInstance | null {
      const initial = parseTaskItem(ctx.rawText)
      if (!initial) return null

      let currentRaw = ctx.rawText
      let unmounted = false

      const { factory, container } = ctx
      clearChildren(container)

      const row = factory.createElement('div')
      row.setAttribute('class', 'iv-task-item')
      row.setAttribute('data-task-checked', initial.checked ? 'true' : 'false')

      const checkbox = factory.createElement('button')
      checkbox.setAttribute('type', 'button')
      checkbox.setAttribute('class', 'iv-task-checkbox')
      checkbox.setAttribute('role', 'checkbox')
      checkbox.setAttribute('aria-checked', initial.checked ? 'true' : 'false')

      const labelEl = factory.createElement('span')
      labelEl.setAttribute('class', 'iv-task-label')
      const labelNode = factory.createTextNode(initial.label)
      labelEl.appendChild(labelNode)

      const applyVisualState = (parsed: ParsedTaskItem): void => {
        const flag = parsed.checked ? 'true' : 'false'
        row.setAttribute('data-task-checked', flag)
        checkbox.setAttribute('aria-checked', flag)
        if (labelNode.data !== parsed.label) {
          labelNode.replaceData(0, labelNode.length, parsed.label)
        }
      }

      const handleToggle = (): void => {
        if (unmounted) return
        const nextRaw = toggleTaskItemMarkdown(currentRaw)
        if (!nextRaw) return
        currentRaw = nextRaw
        const nextParsed = parseTaskItem(nextRaw)
        if (nextParsed) {
          applyVisualState(nextParsed)
        }
        // Single atomic commit -> 1 Transaction -> 1-step Undo restores previous marker
        ctx.commitBlockText(nextRaw)
      }

      const disposeClick = addDomListener(checkbox, 'click', (ev) => {
        ev.preventDefault?.()
        handleToggle()
      })
      const disposeKey = addDomListener(checkbox, 'keydown', (ev) => {
        const kev = ev as KeyboardEvent
        if (kev.key === ' ' || kev.key === 'Enter') {
          kev.preventDefault?.()
          handleToggle()
        }
      })

      row.appendChild(checkbox)
      row.appendChild(labelEl)
      container.appendChild(row)

      stats.totalMounts += 1
      stats.activeMounts += 1

      return {
        update(next): boolean {
          if (unmounted) return false
          const parsed = parseTaskItem(next.rawText)
          if (!parsed) return false
          currentRaw = next.rawText
          applyVisualState(parsed)
          return true
        },
        unmount(): void {
          if (unmounted) return
          unmounted = true
          disposeClick()
          disposeKey()
          clearChildren(container)
          stats.totalUnmounts += 1
          stats.activeMounts = Math.max(0, stats.activeMounts - 1)
        }
      }
    }
  }

  return { provider, stats }
}
