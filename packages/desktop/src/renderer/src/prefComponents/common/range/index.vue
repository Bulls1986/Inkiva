<template>
  <section
    class="pref-range-item"
    :class="{ 'ag-underdevelop': disable }"
  >
    <div
      class="description"
      style="display: flex; align-items: center; justify-content: space-between"
    >
      <span>{{ hideColon || /[:：]\s*$/.test(description) ? description : `${description}:` }}</span>
      <div style="display: flex; align-items: center">
        <span
          v-if="selectValue"
          class="value"
        >{{ selectValue }} <span v-if="unit">{{ unit }}</span></span>
        <LinkIcon
          v-if="more"
          :size="14"
          class="link-icon"
          style="margin-left: 4px"
          @click="handleMoreClick"
        />
      </div>
    </div>
    <el-slider
      v-model="selectValue"
      :min="min"
      :max="max"
      :format-tooltip="(value: number) => value + (unit ? unit : '')"
      :step="step"
      @change="select"
    />
    <preference-status
      v-if="!disable && !hideStatus"
      :timing="effectTiming"
      :error="mutationError"
      :pending="mutationSaved"
      :on-retry="retry"
    />
  </section>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import LinkIcon from '@/components/icons/LinkIcon.vue'
import PreferenceStatus from '../preferenceStatus.vue'
import { usePreferenceMutation } from '../usePreferenceMutation'
import type { PrefControlBaseProps, PreferenceChangeHandler } from '../types'

interface RangeProps extends PrefControlBaseProps {
  value: number
  min?: number
  max?: number
  onChange: PreferenceChangeHandler<number>
  unit?: string
  step?: number
}

const props = withDefaults(defineProps<RangeProps>(), {
  description: '',
  more: '',
  unit: '',
  disable: false,
  effectTiming: 'immediate',
  hideColon: false,
  hideStatus: false
})

const selectValue = ref(props.value)
const { error: mutationError, saved: mutationSaved, commit, retry } = usePreferenceMutation<number>(() => props.onChange)

watch(
  () => props.value,
  (value, oldValue) => {
    if (value !== oldValue) {
      selectValue.value = value
    }
  }
)

const handleMoreClick = () => {
  if (typeof props.more === 'string') {
    window.electron.shell.openExternal(props.more)
  }
}

const select = (value: number | number[]) => {
  // el-slider may emit number[] in range mode; this control is single-value only.
  if (typeof value === 'number') {
    commit(value)
  }
}
</script>

<style scoped>
.pref-range-item {
  margin: 0;
  font-size: 14px;
  color: var(--text-secondary);
  width: 100%;
  user-select: none;
}

.pref-range-item .value {
  text-align: right;
  font-style: normal;
  font-variant-numeric: tabular-nums;
  font-weight: var(--font-weight-medium);
  color: var(--text-primary);
}

.pref-range-item :deep(.el-slider) {
  width: 100%;
}

.pref-range-item :deep(.el-slider__runway),
.pref-range-item :deep(.el-slider__bar) {
  height: 4px;
}

.pref-range-item :deep(.el-slider__button) {
  width: 12px;
  height: 12px;
}

.pref-range-item :deep(.el-slider__button-wrapper) {
  width: 20px;
  height: 20px;
  top: -9px;
}

.pref-range-item .description :deep(svg) {
  cursor: pointer;
  opacity: 0.7;
  color: var(--icon-secondary);
}

.pref-range-item .description :deep(svg:hover) {
  color: var(--color-accent);
}
</style>
