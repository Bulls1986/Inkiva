<template>
  <div
    class="vm-canvas-wrap"
    data-testid="view-morph-canvas"
  >
    <div class="vm-canvas-toolbar">
      <div class="vm-canvas-left">
        <select
          v-model="selectedCanvasModel"
          class="vm-canvas-select"
          data-testid="canvas-file-select"
          :aria-label="t('viewMorph.canvasSelectLabel')"
          @change="handleSelectCanvas"
        >
          <option
            v-if="canvasFiles.length === 0"
            value=""
          >
            {{ t('viewMorph.noCanvasFiles') }}
          </option>
          <option
            v-for="file in canvasFiles"
            :key="file"
            :value="file"
          >
            {{ file }}
          </option>
        </select>

        <button
          type="button"
          class="vm-canvas-btn"
          data-testid="canvas-new-file-btn"
          :disabled="isReadOnly"
          @click="handleCreateCanvas"
        >
          + {{ t('viewMorph.newCanvas') }}
        </button>
      </div>

      <div class="vm-canvas-actions">
        <button
          type="button"
          class="vm-canvas-btn"
          data-testid="canvas-add-text-btn"
          :disabled="isReadOnly || !activeCanvasPath"
          @click="addTextCard"
        >
          + {{ t('viewMorph.addTextNode') }}
        </button>
        <button
          type="button"
          class="vm-canvas-btn"
          data-testid="canvas-add-doc-btn"
          :disabled="isReadOnly || !activeCanvasPath || filteredEntries.length === 0"
          @click="addFilteredFileCard"
        >
          + {{ t('viewMorph.addFileNode') }}
        </button>
        <button
          type="button"
          class="vm-canvas-btn"
          data-testid="canvas-add-group-btn"
          :disabled="isReadOnly || !activeCanvasPath"
          @click="addGroupNode"
        >
          + {{ t('viewMorph.addGroupNode') }}
        </button>
        <button
          type="button"
          class="vm-canvas-btn"
          data-testid="canvas-zoom-reset-btn"
          @click="resetViewport"
        >
          {{ Math.round(scale * 100) }}%
        </button>
      </div>
    </div>

    <div
      v-if="!activeCanvasPath"
      class="vm-canvas-empty"
      data-testid="canvas-empty"
    >
      <p>{{ t('viewMorph.canvasEmptyPrompt') }}</p>
      <button
        type="button"
        class="vm-canvas-btn vm-canvas-btn-primary"
        data-testid="canvas-create-default-btn"
        :disabled="isReadOnly"
        @click="handleCreateCanvas"
      >
        + {{ t('viewMorph.createBoardCanvas') }}
      </button>
    </div>

    <div
      v-else
      ref="viewportRef"
      class="vm-canvas-viewport"
      data-testid="canvas-viewport"
      @wheel.prevent="handleWheel"
      @mousedown="startPan"
    >
      <div
        class="vm-canvas-stage"
        :style="{
          transform: `translate(${panX}px, ${panY}px) scale(${scale})`
        }"
      >
        <svg
          class="vm-canvas-edges-svg"
          width="3200"
          height="2400"
          aria-hidden="true"
        >
          <defs>
            <marker
              id="vm-canvas-arrow"
              markerWidth="8"
              markerHeight="8"
              refX="6"
              refY="3"
              orient="auto"
            >
              <path
                d="M0,0 L0,6 L6,3 z"
                fill="var(--icon-secondary)"
              />
            </marker>
          </defs>
          <g
            v-for="edge in edgePaths"
            :key="edge.id"
          >
            <line
              :x1="edge.x1"
              :y1="edge.y1"
              :x2="edge.x2"
              :y2="edge.y2"
              stroke="var(--border-focus)"
              stroke-width="1.6"
              marker-end="url(#vm-canvas-arrow)"
            />
            <text
              v-if="edge.label"
              :x="(edge.x1 + edge.x2) / 2"
              :y="(edge.y1 + edge.y2) / 2 - 4"
              font-size="11"
              text-anchor="middle"
              fill="var(--text-secondary)"
            >
              {{ edge.label }}
            </text>
          </g>
        </svg>

        <div
          v-for="node in activeCanvasDoc.nodes"
          :key="node.id"
          class="vm-canvas-node"
          :class="[`is-${node.type}`, { 'is-selected': selectedNodeId === node.id }]"
          :style="{
            left: `${node.x}px`,
            top: `${node.y}px`,
            width: `${node.width}px`,
            height: `${node.height}px`
          }"
          :data-node-id="node.id"
          @mousedown.stop="startNodeDrag($event, node)"
        >
          <div class="vm-canvas-node-head">
            <span class="vm-canvas-node-kind">
              {{ node.type === 'group' ? (node.label || 'Group') : node.type }}
            </span>
            <div class="vm-canvas-node-controls">
              <button
                v-if="node.type === 'file'"
                type="button"
                class="vm-node-mini-btn"
                :title="t('viewMorph.openDoc')"
                @click.stop="openFileNode(node.file)"
              >
                ↗
              </button>
              <button
                v-if="!isReadOnly"
                type="button"
                class="vm-node-mini-btn"
                :title="t('viewMorph.deleteNode')"
                @click.stop="deleteNode(node.id)"
              >
                ×
              </button>
            </div>
          </div>

          <div
            v-if="node.type === 'text'"
            class="vm-canvas-node-body"
          >
            <textarea
              class="vm-canvas-textarea"
              :value="node.text"
              :disabled="isReadOnly"
              @change="updateTextNode(node, $event)"
            />
          </div>
          <div
            v-else-if="node.type === 'file'"
            class="vm-canvas-node-body vm-canvas-file-body"
          >
            <strong>{{ node.file }}</strong>
            <span
              v-if="node.subpath"
              class="vm-canvas-subpath"
            >{{ node.subpath }}</span>
          </div>
          <div
            v-else-if="node.type === 'link'"
            class="vm-canvas-node-body"
          >
            <span class="vm-canvas-subpath">{{ node.url }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import type { JsonCanvasNode } from '@shared/types/workspaceExt'
import { removeCanvasNode, upsertCanvasNode } from '@shared/workspaceExt/jsonCanvasModel'
import { useViewMorphStore } from '@/store/viewMorph'

const { t } = useI18n()
const viewMorphStore = useViewMorphStore()
const {
  canvasFiles,
  activeCanvasPath,
  activeCanvasDoc,
  activeCanvasReadOnly,
  isCurrentFileReadOnly,
  filteredEntries
} = storeToRefs(viewMorphStore)

const isReadOnly = computed(() => activeCanvasReadOnly.value || isCurrentFileReadOnly.value)
const selectedCanvasModel = ref(activeCanvasPath.value ?? '')
const selectedNodeId = ref<string | null>(null)
const panX = ref(20)
const panY = ref(20)
const scale = ref(1)

let panDragging = false
let panStartX = 0
let panStartY = 0
let nodeDraggingId: string | null = null
let nodeStartX = 0
let nodeStartY = 0
let nodeOrigX = 0
let nodeOrigY = 0

watch(activeCanvasPath, (val) => {
  selectedCanvasModel.value = val ?? ''
})

const edgePaths = computed(() => {
  const byId = new Map<string, JsonCanvasNode>()
  for (const n of activeCanvasDoc.value.nodes) {
    byId.set(n.id, n)
  }
  return activeCanvasDoc.value.edges
    .map((edge) => {
      const from = byId.get(edge.fromNode)
      const to = byId.get(edge.toNode)
      if (!from || !to) return null
      return {
        id: edge.id,
        label: edge.label,
        x1: from.x + from.width / 2,
        y1: from.y + from.height / 2,
        x2: to.x + to.width / 2,
        y2: to.y + to.height / 2
      }
    })
    .filter((e): e is NonNullable<typeof e> => Boolean(e))
})

const handleSelectCanvas = async (): Promise<void> => {
  if (selectedCanvasModel.value) {
    await viewMorphStore.openCanvasFile(selectedCanvasModel.value)
  }
}

const handleCreateCanvas = async (): Promise<void> => {
  const suffix = canvasFiles.value.length > 0 ? `-${canvasFiles.value.length + 1}` : ''
  await viewMorphStore.createCanvasFile(`board${suffix}.canvas`)
}

const resetViewport = (): void => {
  panX.value = 20
  panY.value = 20
  scale.value = 1
}

const handleWheel = (event: WheelEvent): void => {
  if (event.ctrlKey || event.metaKey) {
    const delta = event.deltaY < 0 ? 0.08 : -0.08
    scale.value = Math.min(2, Math.max(0.4, Number((scale.value + delta).toFixed(2))))
  } else {
    panX.value -= event.deltaX
    panY.value -= event.deltaY
  }
}

const onWindowMouseMove = (event: MouseEvent): void => {
  if (panDragging) {
    panX.value = event.clientX - panStartX
    panY.value = event.clientY - panStartY
    return
  }
  if (nodeDraggingId && !isReadOnly.value) {
    const dx = (event.clientX - nodeStartX) / scale.value
    const dy = (event.clientY - nodeStartY) / scale.value
    const target = activeCanvasDoc.value.nodes.find((n) => n.id === nodeDraggingId)
    if (!target) return
    const nextNode: JsonCanvasNode = {
      ...target,
      x: Math.round(nodeOrigX + dx),
      y: Math.round(nodeOrigY + dy)
    }
    activeCanvasDoc.value = upsertCanvasNode(activeCanvasDoc.value, nextNode)
  }
}

const onWindowMouseUp = async (): Promise<void> => {
  window.removeEventListener('mousemove', onWindowMouseMove)
  window.removeEventListener('mouseup', onWindowMouseUp)
  const wasDraggingNode = Boolean(nodeDraggingId)
  panDragging = false
  nodeDraggingId = null
  if (wasDraggingNode && !isReadOnly.value) {
    await viewMorphStore.saveActiveCanvas(activeCanvasDoc.value)
  }
}

const startPan = (event: MouseEvent): void => {
  panDragging = true
  panStartX = event.clientX - panX.value
  panStartY = event.clientY - panY.value
  window.addEventListener('mousemove', onWindowMouseMove)
  window.addEventListener('mouseup', onWindowMouseUp)
}

const startNodeDrag = (event: MouseEvent, node: JsonCanvasNode): void => {
  selectedNodeId.value = node.id
  if (isReadOnly.value) return
  nodeDraggingId = node.id
  nodeStartX = event.clientX
  nodeStartY = event.clientY
  nodeOrigX = node.x
  nodeOrigY = node.y
  window.addEventListener('mousemove', onWindowMouseMove)
  window.addEventListener('mouseup', onWindowMouseUp)
}

const addTextCard = async (): Promise<void> => {
  if (isReadOnly.value) return
  const idx = activeCanvasDoc.value.nodes.length + 1
  const nextDoc = upsertCanvasNode(activeCanvasDoc.value, {
    id: `text-${Date.now()}-${idx}`,
    type: 'text',
    x: 60 + (idx % 4) * 40,
    y: 60 + (idx % 4) * 40,
    width: 240,
    height: 120,
    text: '# Note'
  })
  await viewMorphStore.saveActiveCanvas(nextDoc)
}

const addFilteredFileCard = async (): Promise<void> => {
  if (isReadOnly.value || filteredEntries.value.length === 0) return
  const existing = new Set(
    activeCanvasDoc.value.nodes.filter((n) => n.type === 'file').map((n) => n.file)
  )
  const candidate =
    filteredEntries.value.find((e) => !existing.has(e.relativePath)) ?? filteredEntries.value[0]
  const idx = activeCanvasDoc.value.nodes.length + 1
  const nextDoc = upsertCanvasNode(activeCanvasDoc.value, {
    id: `file-${Date.now()}-${idx}`,
    type: 'file',
    file: candidate.relativePath,
    x: 80 + (idx % 4) * 40,
    y: 80 + (idx % 4) * 40,
    width: 240,
    height: 110
  })
  await viewMorphStore.saveActiveCanvas(nextDoc)
}

const addGroupNode = async (): Promise<void> => {
  if (isReadOnly.value) return
  const idx = activeCanvasDoc.value.nodes.length + 1
  const nextDoc = upsertCanvasNode(activeCanvasDoc.value, {
    id: `group-${Date.now()}-${idx}`,
    type: 'group',
    label: `Group ${idx}`,
    x: 40,
    y: 40,
    width: 480,
    height: 300
  })
  await viewMorphStore.saveActiveCanvas(nextDoc)
}

const updateTextNode = async (node: JsonCanvasNode, event: Event): Promise<void> => {
  if (node.type !== 'text' || isReadOnly.value) return
  const text = (event.target as HTMLTextAreaElement).value
  const nextDoc = upsertCanvasNode(activeCanvasDoc.value, { ...node, text })
  await viewMorphStore.saveActiveCanvas(nextDoc)
}

const deleteNode = async (nodeId: string): Promise<void> => {
  if (isReadOnly.value) return
  const nextDoc = removeCanvasNode(activeCanvasDoc.value, nodeId)
  await viewMorphStore.saveActiveCanvas(nextDoc)
}

const openFileNode = (relPath: string): void => {
  viewMorphStore.openDocumentByRelativePath(relPath)
  viewMorphStore.returnToEditor()
}

onBeforeUnmount(() => {
  window.removeEventListener('mousemove', onWindowMouseMove)
  window.removeEventListener('mouseup', onWindowMouseUp)
})
</script>

<style scoped>
.vm-canvas-wrap {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100%;
}

.vm-canvas-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.vm-canvas-left,
.vm-canvas-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.vm-canvas-select,
.vm-canvas-btn {
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 11px;
  font-family: inherit;
}

.vm-canvas-btn {
  cursor: pointer;
}

.vm-canvas-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.vm-canvas-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.vm-canvas-btn-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.vm-canvas-empty {
  padding: 36px 16px;
  text-align: center;
  border: 1px dashed var(--border-subtle);
  border-radius: var(--radius-md);
  color: var(--text-tertiary);
  font-size: 13px;
}

.vm-canvas-viewport {
  position: relative;
  flex: 1;
  min-height: 360px;
  overflow: hidden;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  background-image: radial-gradient(var(--border-default) 1px, transparent 1px);
  background-size: 20px 20px;
  cursor: grab;
}

.vm-canvas-stage {
  position: absolute;
  top: 0;
  left: 0;
  width: 3200px;
  height: 2400px;
  transform-origin: 0 0;
}

.vm-canvas-edges-svg {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.vm-canvas-node {
  position: absolute;
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--surface-editor);
  box-shadow: var(--elevation-floating);
  overflow: hidden;
  cursor: move;
}

.vm-canvas-node.is-group {
  background: var(--color-accent-soft);
  border-style: dashed;
  z-index: 0;
}

.vm-canvas-node.is-selected {
  border-color: var(--border-focus);
  box-shadow: var(--focus-ring);
}

.vm-canvas-node-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 8px;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  font-size: 11px;
  color: var(--text-tertiary);
}

.vm-canvas-node-controls {
  display: flex;
  gap: 4px;
}

.vm-node-mini-btn {
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.vm-node-mini-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.vm-canvas-node-body {
  flex: 1;
  padding: 8px;
  font-size: 12px;
  color: var(--text-primary);
  overflow: auto;
}

.vm-canvas-textarea {
  width: 100%;
  height: 100%;
  border: 0;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
}

.vm-canvas-file-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.vm-canvas-subpath {
  font-size: 11px;
  color: var(--text-tertiary);
  word-break: break-all;
}

.vm-canvas-btn:focus-visible,
.vm-canvas-select:focus-visible,
.vm-node-mini-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
