import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type {
  TagEntrySummary,
  TagOccurrenceItem,
  TagsTasksOpenTabInput,
  TaskItem
} from '@shared/types/tagsTasks'
import bus from '@/bus'
import { useEditorStore } from './editor'

export interface NestedTagNode {
  fullTag: string
  segment: string
  depth: number
  directCount: number
  totalCount: number
  occurrences: TagOccurrenceItem[]
  children: NestedTagNode[]
}

export interface FlattenedTagTreeRow {
  node: NestedTagNode
  hasChildren: boolean
  isExpanded: boolean
}

export interface TaskFileGroup {
  filePath: string
  relativePath: string
  fileName: string
  openCount: number
  totalCount: number
  items: TaskItem[]
}

interface MutableNestedTagNode {
  fullTag: string
  segment: string
  depth: number
  directCount: number
  occurrences: TagOccurrenceItem[]
  childrenMap: Map<string, MutableNestedTagNode>
}

export const useTagsTasksStore = defineStore('tagsTasks', () => {
  const workspaceRoot = ref<string | null>(null)
  const activeSubTab = ref<'tags' | 'tasks'>('tasks')
  const filterQuery = ref('')
  const taskStatusFilter = ref<'open' | 'all'>('open')
  const expandedTagKeys = ref<Set<string>>(new Set())
  const collapsedBranchKeys = ref<Set<string>>(new Set())
  const loading = ref(false)
  const error = ref<string | null>(null)
  const scannedFiles = ref(0)
  const truncated = ref(false)
  const maxFiles = ref(5000)
  const hasInkivaIgnore = ref(false)
  const tags = ref<TagEntrySummary[]>([])
  const tasks = ref<TaskItem[]>([])
  const lastWritebackToast = ref<string | null>(null)

  let scanSerial = 0

  const editorStore = useEditorStore()

  const normalizedQuery = computed(() => filterQuery.value.trim().toLowerCase())

  const filteredTags = computed<TagEntrySummary[]>(() => {
    const query = normalizedQuery.value
    if (!query) return tags.value
    return tags.value.filter(
      (entry) =>
        entry.tag.toLowerCase().includes(query) ||
        entry.occurrences.some((occ) => occ.relativePath.toLowerCase().includes(query))
    )
  })

  const nestedTagTree = computed<NestedTagNode[]>(() => {
    const rootMap = new Map<string, MutableNestedTagNode>()

    for (const entry of filteredTags.value) {
      const segments = entry.tag.split('/').filter(Boolean)
      if (segments.length === 0) continue
      let currentMap = rootMap
      let prefix = ''

      for (let depth = 0; depth < segments.length; depth++) {
        const segment = segments[depth]
        prefix = prefix ? `${prefix}/${segment}` : segment
        let node = currentMap.get(segment)
        if (!node) {
          node = {
            fullTag: prefix,
            segment,
            depth,
            directCount: 0,
            occurrences: [],
            childrenMap: new Map()
          }
          currentMap.set(segment, node)
        }
        if (depth === segments.length - 1) {
          node.directCount += entry.count
          node.occurrences = entry.occurrences
        }
        currentMap = node.childrenMap
      }
    }

    const finalize = (map: Map<string, MutableNestedTagNode>): NestedTagNode[] =>
      Array.from(map.values())
        .sort((a, b) => a.segment.localeCompare(b.segment))
        .map((item) => {
          const children = finalize(item.childrenMap)
          const childCount = children.reduce((sum, child) => sum + child.totalCount, 0)
          return {
            fullTag: item.fullTag,
            segment: item.segment,
            depth: item.depth,
            directCount: item.directCount,
            totalCount: item.directCount + childCount,
            occurrences: item.occurrences,
            children
          }
        })

    return finalize(rootMap)
  })

  const flattenedTagRows = computed<FlattenedTagTreeRow[]>(() => {
    const rows: FlattenedTagTreeRow[] = []
    const walk = (nodes: readonly NestedTagNode[]): void => {
      for (const node of nodes) {
        const hasChildren = node.children.length > 0
        const isExpanded = hasChildren
          ? !collapsedBranchKeys.value.has(node.fullTag)
          : expandedTagKeys.value.has(node.fullTag)
        rows.push({
          node,
          hasChildren,
          isExpanded
        })
        if (hasChildren && isExpanded) {
          walk(node.children)
        }
      }
    }
    walk(nestedTagTree.value)
    return rows
  })

  const filteredTasks = computed<TaskItem[]>(() => {
    const query = normalizedQuery.value
    return tasks.value.filter((task) => {
      if (taskStatusFilter.value === 'open' && task.checked) {
        return false
      }
      if (!query) return true
      return (
        task.text.toLowerCase().includes(query) ||
        task.relativePath.toLowerCase().includes(query)
      )
    })
  })

  const groupedTasks = computed<TaskFileGroup[]>(() => {
    const groups = new Map<string, TaskFileGroup>()
    for (const task of filteredTasks.value) {
      let group = groups.get(task.filePath)
      if (!group) {
        group = {
          filePath: task.filePath,
          relativePath: task.relativePath,
          fileName: task.fileName,
          openCount: 0,
          totalCount: 0,
          items: []
        }
        groups.set(task.filePath, group)
      }
      group.items.push(task)
      group.totalCount += 1
      if (!task.checked) {
        group.openCount += 1
      }
    }
    return Array.from(groups.values())
  })

  const collectCurrentWindowOpenTabs = (): TagsTasksOpenTabInput[] => {
    const encryptedByTabId = new Map(
      (editorStore.tabs ?? []).map((tab) => [tab.id, Boolean(tab.isEncrypted)])
    )
    if (typeof editorStore.GET_OPEN_TABS_FOR_BATCH_REPLACE === 'function') {
      return editorStore.GET_OPEN_TABS_FOR_BATCH_REPLACE().map((tab) => {
        const isEncrypted = encryptedByTabId.get(tab.tabId) === true
        return {
          tabId: tab.tabId,
          pathname: tab.pathname,
          markdown: isEncrypted ? '' : tab.markdown,
          isSaved: isEncrypted ? true : tab.isSaved,
          ...(isEncrypted ? { isEncrypted: true } : {})
        }
      })
    }
    return []
  }

  const scanWorkspace = async(nextRoot: string | null): Promise<void> => {
    scanSerial += 1
    const serial = scanSerial
    workspaceRoot.value = nextRoot
    error.value = null

    if (!nextRoot || !window.tagsTasks?.scan) {
      loading.value = false
      scannedFiles.value = 0
      truncated.value = false
      hasInkivaIgnore.value = false
      tags.value = []
      tasks.value = []
      return
    }

    loading.value = true
    try {
      const result = await window.tagsTasks.scan({
        workspaceRoot: nextRoot,
        openTabs: collectCurrentWindowOpenTabs()
      })
      if (serial !== scanSerial) return
      scannedFiles.value = result.scannedFiles
      truncated.value = result.truncated
      maxFiles.value = result.maxFiles
      hasInkivaIgnore.value = result.hasInkivaIgnore
      tags.value = result.tags
      tasks.value = result.tasks
    } catch (err) {
      if (serial === scanSerial) {
        error.value = err instanceof Error ? err.message : String(err)
      }
    } finally {
      if (serial === scanSerial) {
        loading.value = false
      }
    }
  }

  const openLocation = (filePath: string, line?: number): void => {
    if (!filePath) return
    const openTabs = Array.isArray(editorStore.tabs) ? editorStore.tabs : []
    const existingTab = openTabs.find((candidate) =>
      window.fileUtils?.isSamePathSync?.(candidate.pathname, filePath)
    )
    if (existingTab) {
      editorStore.UPDATE_CURRENT_FILE(existingTab)
      if (typeof line === 'number' && line > 0) {
        bus.emit('navigate-document-line', {
          pathname: existingTab.pathname,
          documentId: existingTab.id,
          line
        })
      }
      return
    }
    window.electron?.ipcRenderer?.send('mt::open-file', filePath, line ? { line } : {})
  }

  const toggleTask = async(task: TaskItem | undefined): Promise<boolean> => {
    if (!task || !workspaceRoot.value || !window.tagsTasks?.toggleTask) {
      return false
    }

    error.value = null
    const nextChecked = !task.checked
    const openTabs = Array.isArray(editorStore.tabs) ? editorStore.tabs : []
    const matchingTab = openTabs.find((candidate) =>
      window.fileUtils?.isSamePathSync?.(candidate.pathname, task.filePath)
    )
    const protectedIds = matchingTab && matchingTab.isSaved ? [matchingTab.id] : []

    if (protectedIds.length > 0) {
      editorStore.BEGIN_BATCH_REPLACE_PROTECTION?.(protectedIds)
    }

    try {
      const result = await window.tagsTasks.toggleTask({
        workspaceRoot: workspaceRoot.value,
        filePath: task.filePath,
        line: task.line,
        expectedChecked: task.checked,
        nextChecked,
        openTabs: collectCurrentWindowOpenTabs()
      })

      if (!result.ok) {
        error.value = result.message ?? result.reason ?? 'Failed to toggle task'
        return false
      }

      if (result.openTabUpdate) {
        editorStore.APPLY_BATCH_REPLACE_UPDATES?.([result.openTabUpdate])
      }

      tasks.value = tasks.value.map((item) =>
        item.id === task.id
          ? {
            ...item,
            checked: nextChecked,
            ...(result.openTabUpdate?.mode === 'dirty-draft' ? { dirty: true } : {})
          }
          : item
      )

      lastWritebackToast.value = `${task.fileName}:L${task.line}`
      return true
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
      return false
    } finally {
      if (protectedIds.length > 0) {
        editorStore.END_BATCH_REPLACE_PROTECTION?.(protectedIds)
      }
    }
  }

  const setActiveSubTab = (tab: 'tags' | 'tasks'): void => {
    activeSubTab.value = tab
  }

  const setTaskStatusFilter = (filter: 'open' | 'all'): void => {
    taskStatusFilter.value = filter
  }

  const toggleTagExpanded = (node: NestedTagNode): void => {
    if (node.children.length > 0) {
      const next = new Set(collapsedBranchKeys.value)
      if (next.has(node.fullTag)) next.delete(node.fullTag)
      else next.add(node.fullTag)
      collapsedBranchKeys.value = next
      return
    }
    const next = new Set(expandedTagKeys.value)
    if (next.has(node.fullTag)) next.delete(node.fullTag)
    else next.add(node.fullTag)
    expandedTagKeys.value = next
  }

  const isOccurrencesExpanded = (fullTag: string): boolean => expandedTagKeys.value.has(fullTag)

  const toggleOccurrencesExpanded = (fullTag: string): void => {
    const next = new Set(expandedTagKeys.value)
    if (next.has(fullTag)) next.delete(fullTag)
    else next.add(fullTag)
    expandedTagKeys.value = next
  }

  return {
    workspaceRoot,
    activeSubTab,
    filterQuery,
    taskStatusFilter,
    loading,
    error,
    scannedFiles,
    truncated,
    maxFiles,
    hasInkivaIgnore,
    tags,
    tasks,
    lastWritebackToast,
    filteredTags,
    nestedTagTree,
    flattenedTagRows,
    filteredTasks,
    groupedTasks,
    scanWorkspace,
    openLocation,
    toggleTask,
    setActiveSubTab,
    setTaskStatusFilter,
    toggleTagExpanded,
    isOccurrencesExpanded,
    toggleOccurrencesExpanded
  }
})
