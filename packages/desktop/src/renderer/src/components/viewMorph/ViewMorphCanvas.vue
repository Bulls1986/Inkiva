<template>
  <section
    class="view-morph-canvas-host"
    data-testid="view-morph-canvas-host"
    :aria-label="t('viewMorph.canvasRegionLabel')"
  >
    <ViewMorphTable v-if="viewMode === 'table'" />
    <ViewMorphKanban v-else-if="viewMode === 'kanban'" />
    <ViewMorphGantt v-else-if="viewMode === 'gantt'" />
    <ViewMorphJsonCanvas v-else-if="viewMode === 'canvas'" />
  </section>
</template>

<script setup lang="ts">
import { defineAsyncComponent } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useViewMorphStore } from '@/store/viewMorph'

const ViewMorphTable = defineAsyncComponent(() => import('./ViewMorphTable.vue'))
const ViewMorphKanban = defineAsyncComponent(() => import('./ViewMorphKanban.vue'))
const ViewMorphGantt = defineAsyncComponent(() => import('./ViewMorphGantt.vue'))
const ViewMorphJsonCanvas = defineAsyncComponent(() => import('./ViewMorphJsonCanvas.vue'))

const { t } = useI18n()
const viewMorphStore = useViewMorphStore()
const { viewMode } = storeToRefs(viewMorphStore)
</script>

<style scoped>
.view-morph-canvas-host {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: 16px 20px;
  background: var(--surface-editor);
}
</style>
