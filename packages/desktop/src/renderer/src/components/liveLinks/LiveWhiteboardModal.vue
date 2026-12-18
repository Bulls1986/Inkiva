<template>
  <div
    class="wb-backdrop"
    data-testid="whiteboard-modal"
    role="dialog"
    aria-modal="true"
    :aria-label="t('liveLinks.whiteboard.title')"
    @click.self="liveStore.closeWhiteboard()"
  >
    <div class="wb-dialog">
      <header class="wb-head">
        <div class="wb-title-group">
          <strong>{{ t('liveLinks.whiteboard.title') }}</strong>
          <span
            v-if="whiteboardTargetPath"
            class="wb-path"
          >{{ whiteboardTargetPath }}</span>
        </div>
        <button
          type="button"
          class="wb-close-btn"
          data-testid="whiteboard-close-btn"
          :aria-label="t('liveLinks.common.close')"
          @click="liveStore.closeWhiteboard()"
        >
          ×
        </button>
      </header>

      <div
        v-if="whiteboardStrippedVectors.length > 0"
        class="wb-warn"
        data-testid="whiteboard-sanitized-warn"
      >
        {{ t('liveLinks.whiteboard.sanitizedNotice', { count: whiteboardStrippedVectors.length }) }}
      </div>

      <div
        v-if="whiteboardError"
        class="wb-warn"
        data-testid="whiteboard-error"
      >
        {{ whiteboardError }}
      </div>

      <div class="wb-toolbar">
        <button
          v-for="tool in toolKinds"
          :key="tool.kind"
          type="button"
          class="wb-tool-btn"
          :class="{ 'is-active': whiteboardTool === tool.kind }"
          :data-testid="`whiteboard-tool-${tool.kind}`"
          @click="liveStore.setWhiteboardTool(tool.kind)"
        >
          {{ tool.label }}
        </button>

        <span class="wb-sep" />

        <button
          type="button"
          class="wb-tool-btn"
          :disabled="isReadOnly || isEncrypted"
          data-testid="whiteboard-add-element-btn"
          @click="handleAddSampleElement"
        >
          + {{ t('liveLinks.whiteboard.addShape') }}
        </button>
        <button
          type="button"
          class="wb-tool-btn"
          :disabled="!whiteboardCanUndo || isReadOnly || isEncrypted"
          data-testid="whiteboard-undo-btn"
          @click="liveStore.undoWhiteboard()"
        >
          {{ t('liveLinks.whiteboard.undo') }}
        </button>
        <button
          type="button"
          class="wb-tool-btn"
          :disabled="!whiteboardCanRedo || isReadOnly || isEncrypted"
          data-testid="whiteboard-redo-btn"
          @click="liveStore.redoWhiteboard()"
        >
          {{ t('liveLinks.whiteboard.redo') }}
        </button>
        <label class="wb-snap-label">
          <input
            type="checkbox"
            :checked="whiteboardDoc.snapToGrid"
            data-testid="whiteboard-snap-toggle"
            @change="liveStore.toggleWhiteboardSnap()"
          >
          <span>{{ t('liveLinks.whiteboard.gridSnap') }}</span>
        </label>
      </div>

      <div class="wb-canvas-wrap">
        <svg
          class="wb-svg-canvas"
          :viewBox="`0 0 ${whiteboardDoc.width} ${whiteboardDoc.height}`"
          data-testid="whiteboard-svg-canvas"
          @click="handleCanvasClick"
        >
          <defs>
            <marker
              id="wb-preview-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path
                d="M 0 1 L 10 5 L 0 9 z"
                fill="currentColor"
              />
            </marker>
          </defs>
          <g v-for="el in whiteboardDoc.elements" :key="el.id">
            <rect
              v-if="el.kind === 'rect' || el.kind === 'rounded-rect'"
              :x="el.x"
              :y="el.y"
              :width="el.width"
              :height="el.height"
              :rx="el.kind === 'rounded-rect' ? el.rx ?? 8 : 0"
              fill="none"
              stroke="currentColor"
              :stroke-width="el.strokeWidth ?? 2"
            />
            <ellipse
              v-else-if="el.kind === 'ellipse'"
              :cx="el.x + Math.round(el.width / 2)"
              :cy="el.y + Math.round(el.height / 2)"
              :rx="Math.max(1, Math.round(el.width / 2))"
              :ry="Math.max(1, Math.round(el.height / 2))"
              fill="none"
              stroke="currentColor"
              :stroke-width="el.strokeWidth ?? 2"
            />
            <line
              v-else-if="el.kind === 'arrow'"
              :x1="el.x"
              :y1="el.y"
              :x2="el.x2 ?? el.x + el.width"
              :y2="el.y2 ?? el.y + el.height"
              stroke="currentColor"
              :stroke-width="el.strokeWidth ?? 2"
              marker-end="url(#wb-preview-arrow)"
            />
            <text
              v-else
              :x="el.x"
              :y="el.y + (el.fontSize ?? 14)"
              :font-size="el.fontSize ?? 14"
              fill="currentColor"
            >
              {{ el.text || t('liveLinks.whiteboard.defaultText') }}
            </text>
          </g>
        </svg>
      </div>

      <footer class="wb-foot">
        <span class="wb-count tabular-nums">
          {{ t('liveLinks.whiteboard.elementsCount', { count: whiteboardDoc.elements.length }) }}
        </span>
        <div class="wb-foot-actions">
          <button
            type="button"
            class="wb-btn is-primary"
            :disabled="isEncrypted"
            data-testid="whiteboard-export-svg-btn"
            @click="handleExportSvg"
          >
            {{ copied ? t('liveLinks.common.copied') : t('liveLinks.whiteboard.copySvg') }}
          </button>
        </div>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useLiveLinksStore } from '@/store/liveLinks'
import type { WhiteboardElementKind } from '@shared/types/whiteboardHttp'

const { t } = useI18n()
const liveStore = useLiveLinksStore()
const {
  isReadOnly,
  isEncrypted,
  whiteboardDoc,
  whiteboardTool,
  whiteboardCanUndo,
  whiteboardCanRedo,
  whiteboardTargetPath,
  whiteboardStrippedVectors,
  whiteboardError
} = storeToRefs(liveStore)

const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | undefined
let elementSeq = 0

const toolKinds = computed<Array<{ kind: WhiteboardElementKind; label: string }>>(() => [
  { kind: 'rect', label: t('liveLinks.whiteboard.tools.rect') },
  { kind: 'rounded-rect', label: t('liveLinks.whiteboard.tools.roundedRect') },
  { kind: 'ellipse', label: t('liveLinks.whiteboard.tools.ellipse') },
  { kind: 'arrow', label: t('liveLinks.whiteboard.tools.arrow') },
  { kind: 'text', label: t('liveLinks.whiteboard.tools.text') }
])

const addElementAt = (x: number, y: number): void => {
  elementSeq += 1
  const id = `wb-${Date.now()}-${elementSeq}`
  const kind = whiteboardTool.value
  liveStore.executeWhiteboardCommand({
    type: 'add',
    element: {
      id,
      kind,
      x,
      y,
      width: 144,
      height: 72,
      ...(kind === 'arrow' ? { x2: x + 144, y2: y + 48 } : {}),
      ...(kind === 'text' ? { text: t('liveLinks.whiteboard.defaultText') } : {})
    }
  })
}

const handleAddSampleElement = (): void => {
  const offset = (whiteboardDoc.value.elements.length % 5) * 32
  addElementAt(64 + offset, 64 + offset)
}

const handleCanvasClick = (event: MouseEvent): void => {
  if (isReadOnly.value || isEncrypted.value) return
  const svg = event.currentTarget as SVGSVGElement | null
  if (!svg) return
  const rect = svg.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const x = Math.round(((event.clientX - rect.left) / rect.width) * whiteboardDoc.value.width)
  const y = Math.round(((event.clientY - rect.top) / rect.height) * whiteboardDoc.value.height)
  addElementAt(x, y)
}

const handleExportSvg = async (): Promise<void> => {
  const res = liveStore.exportWhiteboardSvg()
  if (!res.ok) return
  if (window.electron?.clipboard?.writeText) {
    window.electron.clipboard.writeText(res.svg)
  } else if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(res.svg)
  }
  copied.value = true
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    copied.value = false
  }, 1800)
}

const handleKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') {
    liveStore.closeWhiteboard()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown, false)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown, false)
  if (copyTimer) clearTimeout(copyTimer)
})
</script>

<style scoped>
.wb-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  background: var(--overlay-backdrop, rgba(0, 0, 0, 0.42));
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.wb-dialog {
  width: min(760px, 94vw);
  max-height: 88vh;
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  box-shadow: var(--elevation-floating);
  display: flex;
  flex-direction: column;
  color: var(--text-primary);
  font-size: 12px;
  overflow: hidden;
}

.wb-head {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.wb-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.wb-path {
  font-family: var(--font-family-mono);
  font-size: 11px;
  color: var(--text-secondary);
}

.wb-close-btn {
  width: 24px;
  height: 24px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 16px;
}

.wb-warn {
  margin: 8px 14px 0;
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-warning-soft);
  border: 1px solid var(--color-warning);
  color: var(--color-warning-text);
}

.wb-toolbar {
  padding: 8px 14px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.wb-tool-btn {
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  cursor: pointer;
  font-size: 11px;
}

.wb-tool-btn.is-active {
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
  color: var(--color-accent-text);
}

.wb-tool-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.wb-sep {
  width: 1px;
  height: 16px;
  background: var(--border-subtle);
}

.wb-snap-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  font-size: 11px;
  color: var(--text-secondary);
  cursor: pointer;
}

.wb-canvas-wrap {
  padding: 12px 14px;
  flex: 1;
  min-height: 280px;
  overflow: auto;
  background: var(--surface-editor);
}

.wb-svg-canvas {
  width: 100%;
  height: 360px;
  display: block;
  border: 1px dashed var(--border-default);
  border-radius: var(--radius-md);
  color: var(--text-primary);
  cursor: crosshair;
}

.wb-foot {
  padding: 10px 14px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.wb-count {
  font-size: 11px;
  color: var(--text-secondary);
}

.wb-btn {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  cursor: pointer;
  font-size: 12px;
}

.wb-btn.is-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--capsule-text, #ffffff);
}

.wb-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
