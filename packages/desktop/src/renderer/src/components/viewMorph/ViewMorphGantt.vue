<template>
  <div
    class="vm-gantt-wrap"
    data-testid="view-morph-gantt"
  >
    <div class="vm-gantt-toolbar">
      <div class="vm-gantt-meta">
        <span class="vm-gantt-range">
          {{ ganttModel.minStartIso }} — {{ ganttModel.maxEndIso }}
        </span>
        <span
          v-if="ganttModel.conflicts.length > 0"
          class="vm-gantt-conflict-pill"
          data-testid="gantt-conflicts-badge"
        >
          {{ t('viewMorph.ganttConflicts', { count: ganttModel.conflicts.length }) }}
        </span>
      </div>
      <div class="vm-gantt-zoom-group">
        <button
          type="button"
          class="vm-gantt-btn"
          :class="{ active: zoomScale === 'week' }"
          data-testid="gantt-zoom-week"
          @click="zoomScale = 'week'"
        >
          {{ t('viewMorph.ganttZoomWeek') }}
        </button>
        <button
          type="button"
          class="vm-gantt-btn"
          :class="{ active: zoomScale === 'month' }"
          data-testid="gantt-zoom-month"
          @click="zoomScale = 'month'"
        >
          {{ t('viewMorph.ganttZoomMonth') }}
        </button>
      </div>
    </div>

    <div
      v-if="ganttModel.bars.length === 0"
      class="vm-gantt-empty"
      data-testid="gantt-empty"
    >
      <p>{{ t('viewMorph.ganttEmptyHint') }}</p>
      <button
        type="button"
        class="vm-gantt-btn vm-gantt-btn-primary"
        :disabled="isCurrentFileReadOnly"
        @click="viewMorphStore.createTodayNoteAndOpen()"
      >
        + {{ t('viewMorph.todayNote') }}
      </button>
    </div>

    <div
      v-else
      class="vm-gantt-scroll"
    >
      <svg
        class="vm-gantt-svg"
        :width="svgWidth"
        :height="svgHeight"
        :viewBox="`0 0 ${svgWidth} ${svgHeight}`"
        role="img"
        :aria-label="t('viewMorph.modes.gantt')"
      >
        <line
          :x1="LABEL_WIDTH"
          :y1="HEADER_HEIGHT"
          :x2="svgWidth - PADDING"
          :y2="HEADER_HEIGHT"
          stroke="var(--border-subtle)"
          stroke-width="1"
        />
        <text
          :x="LABEL_WIDTH"
          :y="18"
          font-size="11"
          fill="var(--text-tertiary)"
        >
          {{ ganttModel.minStartIso }}
        </text>
        <text
          :x="svgWidth - PADDING"
          :y="18"
          font-size="11"
          text-anchor="end"
          fill="var(--text-tertiary)"
        >
          {{ ganttModel.maxEndIso }}
        </text>

        <g
          v-for="(bar, idx) in ganttModel.bars"
          :key="bar.id"
          :data-task-id="bar.id"
          class="vm-gantt-row"
        >
          <rect
            x="0"
            :y="HEADER_HEIGHT + idx * ROW_HEIGHT"
            :width="svgWidth"
            :height="ROW_HEIGHT"
            fill="transparent"
          />
          <text
            :x="PADDING"
            :y="HEADER_HEIGHT + idx * ROW_HEIGHT + 21"
            font-size="12"
            fill="var(--text-primary)"
            class="vm-gantt-label"
            @click="openTask(bar.id)"
          >
            {{ truncateLabel(bar.title) }}
          </text>
          <rect
            :x="barX(bar)"
            :y="HEADER_HEIGHT + idx * ROW_HEIGHT + 7"
            :width="barWidth(bar)"
            height="18"
            rx="4"
            :fill="barColor(bar)"
            class="vm-gantt-bar"
            :class="{ 'is-readonly': isCurrentFileReadOnly }"
            @mousedown="startDrag($event, bar)"
          >
            <title>{{ bar.title }} ({{ bar.startIso }} → {{ bar.endIso }})</title>
          </rect>
          <text
            :x="barX(bar) + barWidth(bar) + 6"
            :y="HEADER_HEIGHT + idx * ROW_HEIGHT + 20"
            font-size="10"
            fill="var(--text-tertiary)"
          >
            {{ previewDates(bar) }}
          </text>
        </g>
      </svg>
    </div>

    <div
      v-if="ganttModel.conflicts.length > 0"
      class="vm-gantt-conflicts-list"
    >
      <div
        v-for="(conflict, i) in ganttModel.conflicts"
        :key="`${conflict.taskId}-${i}`"
        class="vm-gantt-conflict-row"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M8 2.25 14.25 13.25H1.75L8 2.25Z" />
          <path d="M8 6.25v3.25M8 11.5h.01" />
        </svg>
        {{ conflict.message }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import type { GanttTaskBar } from '@shared/types/workspaceExt'
import { useViewMorphStore } from '@/store/viewMorph'
import notice from '@/services/notification'

const HEADER_HEIGHT = 30
const ROW_HEIGHT = 34
const LABEL_WIDTH = 200
const PADDING = 16
const MS_PER_DAY = 86_400_000

const { t } = useI18n()
const viewMorphStore = useViewMorphStore()
const { ganttModel, isCurrentFileReadOnly } = storeToRefs(viewMorphStore)

const zoomScale = ref<'week' | 'month'>('week')
const draggingBarId = ref<string | null>(null)
const dragDeltaDays = ref(0)

let dragStartX = 0

const pxPerDay = computed(() => (zoomScale.value === 'week' ? 28 : 12))
const svgWidth = computed(() =>
  Math.max(760, LABEL_WIDTH + PADDING * 2 + Math.max(7, ganttModel.value.totalDays) * pxPerDay.value + 140)
)
const svgHeight = computed(() =>
  HEADER_HEIGHT + PADDING + Math.max(1, ganttModel.value.bars.length) * ROW_HEIGHT
)

const truncateLabel = (title: string): string =>
  title.length > 24 ? `${title.slice(0, 22)}…` : title

const shiftIsoDay = (iso: string, deltaDays: number): string => {
  if (!deltaDays) return iso
  const ms = Date.parse(`${iso}T00:00:00.000Z`)
  if (!Number.isFinite(ms)) return iso
  return new Date(ms + deltaDays * MS_PER_DAY).toISOString().slice(0, 10)
}

const barX = (bar: GanttTaskBar): number => {
  const delta = draggingBarId.value === bar.id ? dragDeltaDays.value : 0
  return LABEL_WIDTH + Math.max(0, bar.startOffsetDays + delta) * pxPerDay.value
}

const barWidth = (bar: GanttTaskBar): number =>
  Math.max(14, bar.durationDays * pxPerDay.value)

const barColor = (bar: GanttTaskBar): string => {
  if (bar.conflictReasons.length > 0) return 'var(--color-danger)'
  if (bar.overdue) return 'var(--color-warning)'
  if (bar.status === 'done') return 'var(--color-success)'
  return 'var(--color-accent)'
}

const previewDates = (bar: GanttTaskBar): string => {
  const delta = draggingBarId.value === bar.id ? dragDeltaDays.value : 0
  if (!delta) return `${bar.startIso.slice(5)}..${bar.endIso.slice(5)}`
  return `${shiftIsoDay(bar.startIso, delta).slice(5)}..${shiftIsoDay(bar.endIso, delta).slice(5)}`
}

const onMouseMove = (event: MouseEvent): void => {
  if (!draggingBarId.value) return
  const dx = event.clientX - dragStartX
  dragDeltaDays.value = Math.round(dx / pxPerDay.value)
}

const onMouseUp = async (): Promise<void> => {
  window.removeEventListener('mousemove', onMouseMove)
  window.removeEventListener('mouseup', onMouseUp)
  const barId = draggingBarId.value
  const delta = dragDeltaDays.value
  draggingBarId.value = null
  dragDeltaDays.value = 0

  if (!barId || !delta || isCurrentFileReadOnly.value) return
  const bar = ganttModel.value.bars.find((b) => b.id === barId)
  if (!bar) return

  const nextStart = shiftIsoDay(bar.startIso, delta)
  const nextEnd = shiftIsoDay(bar.endIso, delta)
  const r1 = await viewMorphStore.updateDocumentFrontmatter(bar.id, 'start', nextStart)
  const r2 = await viewMorphStore.updateDocumentFrontmatter(bar.id, 'due', nextEnd)
  if (!r1.ok || !r2.ok) {
    notice.notify({
      title: t('viewMorph.modes.gantt'),
      type: 'warning',
      message: t('viewMorph.readOnlyTooltip')
    })
  }
}

const startDrag = (event: MouseEvent, bar: GanttTaskBar): void => {
  if (isCurrentFileReadOnly.value) return
  draggingBarId.value = bar.id
  dragStartX = event.clientX
  dragDeltaDays.value = 0
  window.addEventListener('mousemove', onMouseMove)
  window.addEventListener('mouseup', onMouseUp)
}

const openTask = (relativePath: string): void => {
  viewMorphStore.openDocumentByRelativePath(relativePath)
  viewMorphStore.returnToEditor()
}

onBeforeUnmount(() => {
  window.removeEventListener('mousemove', onMouseMove)
  window.removeEventListener('mouseup', onMouseUp)
})
</script>

<style scoped>
.vm-gantt-wrap {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.vm-gantt-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.vm-gantt-meta {
  display: flex;
  align-items: center;
  gap: 8px;
}

.vm-gantt-range {
  font-size: 12px;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.vm-gantt-conflict-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  font-size: 11px;
}

.vm-gantt-zoom-group {
  display: flex;
  gap: 4px;
}

.vm-gantt-btn {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-secondary);
  font-size: 11px;
  font-family: inherit;
  cursor: pointer;
}

.vm-gantt-btn.active {
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
  color: var(--color-accent-text);
}

.vm-gantt-btn-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.vm-gantt-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.vm-gantt-empty {
  padding: 36px 16px;
  text-align: center;
  border: 1px dashed var(--border-subtle);
  border-radius: var(--radius-md);
  color: var(--text-tertiary);
  font-size: 13px;
}

.vm-gantt-scroll {
  overflow: auto;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-editor);
}

.vm-gantt-svg {
  display: block;
}

.vm-gantt-label {
  cursor: pointer;
}

.vm-gantt-label:hover {
  fill: var(--color-accent-text);
}

.vm-gantt-bar {
  cursor: ew-resize;
}

.vm-gantt-bar.is-readonly {
  cursor: not-allowed;
}

.vm-gantt-conflicts-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  font-size: 11px;
}

.vm-gantt-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
