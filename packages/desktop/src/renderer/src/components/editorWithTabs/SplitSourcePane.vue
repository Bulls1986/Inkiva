<template>
  <div
    ref="containerRef"
    class="split-source-code-container"
    data-testid="split-source-pane"
    @scroll.passive="handleScroll"
  />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import codeMirror, { type Cm6EditorAdapter, setTextDirection } from '../../codeMirror'
import { usePreferencesStore } from '@/store/preferences'
import {
  SplitScrollSyncLock,
  computeCm6ScrollAnchor,
  computeCm6ScrollTopForLine
} from '@/util/splitSync'

const props = defineProps<{
  markdown: string
  readOnly: boolean
  textDirection: string
  tabId: string
}>()

const emit = defineEmits<{
  edit: [markdown: string]
  scroll: [payload: {
    scrollTop: number
    scrollHeight: number
    clientHeight: number
    topLine?: number
    lineFrac?: number
  }]
}>()

const preferencesStore = usePreferencesStore()
const { tabSize } = storeToRefs(preferencesStore)

const containerRef = ref<HTMLDivElement | null>(null)
const cmInstance = shallowRef<Cm6EditorAdapter | null>(null)
let applyingExternal = false

const handleScroll = (): void => {
  const el = containerRef.value
  if (!el) return
  const anchor = computeCm6ScrollAnchor(cmInstance.value?.view, el.scrollTop)
  emit('scroll', {
    scrollTop: el.scrollTop,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    ...(anchor ? { topLine: anchor.topLine, lineFrac: anchor.lineFrac } : {})
  })
}

const scrollToLine = (topLine: number, lineFrac = 0): void => {
  const el = containerRef.value
  if (!el) return
  const targetTop = computeCm6ScrollTopForLine(cmInstance.value?.view, topLine, lineFrac)
  if (targetTop !== null) {
    el.scrollTop = targetTop
  }
}

const setScrollRatio = (ratio: number): void => {
  const el = containerRef.value
  if (!el) return
  el.scrollTop = SplitScrollSyncLock.computeScrollTopFromRatio(
    ratio,
    el.scrollHeight,
    el.clientHeight
  )
}

const applySyncedMarkdown = (nextMarkdown: string): void => {
  const cm = cmInstance.value
  if (!cm || cm.getValue() === nextMarkdown) return
  applyingExternal = true
  try {
    cm.syncValueWithoutHistory(nextMarkdown)
  } finally {
    applyingExternal = false
  }
}

defineExpose({ setScrollRatio, scrollToLine, applySyncedMarkdown })

onMounted(() => {
  const container = containerRef.value
  if (!container) return
  const cm = codeMirror(container, {
    value: props.markdown,
    mode: 'markdown',
    lineNumbers: true,
    lineWrapping: true,
    readOnly: props.readOnly,
    direction: props.textDirection === 'rtl' ? 'rtl' : 'ltr',
    tabSize: tabSize.value,
    autofocus: false
  })
  cmInstance.value = cm
  cm.on('change', (instance) => {
    if (applyingExternal) return
    const next = (instance as Cm6EditorAdapter).getValue()
    emit('edit', next)
  })
})

watch(
  () => props.tabId,
  () => {
    const cm = cmInstance.value
    if (!cm) return
    applyingExternal = true
    try {
      cm.setValue(props.markdown)
    } finally {
      applyingExternal = false
    }
  }
)

watch(
  () => props.markdown,
  (nextMarkdown) => {
    applySyncedMarkdown(nextMarkdown)
  }
)

watch(
  () => props.readOnly,
  (nextReadOnly) => {
    cmInstance.value?.setOption('readOnly', nextReadOnly)
  }
)

watch(
  () => props.textDirection,
  (dir) => {
    if (cmInstance.value) {
      setTextDirection(cmInstance.value, dir === 'rtl' ? 'rtl' : 'ltr')
    }
  }
)

onBeforeUnmount(() => {
  cmInstance.value?.destroy()
  cmInstance.value = null
})
</script>

<style scoped>
.split-source-code-container {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  background: var(--surface-editor);
  color: var(--text-primary);
  font-family: var(--font-family-mono, monospace);
}

.split-source-code-container :deep(.cm-editor) {
  min-height: 100%;
  background: transparent;
  color: inherit;
}

.split-source-code-container :deep(.cm-gutters) {
  background-color: var(--surface-gutter, var(--surface-chrome));
  border-right: 1px solid var(--border-subtle);
  color: var(--source-syntax-marker);
}

.split-source-code-container :deep(.cm-scroller) {
  overflow: visible;
}
</style>
