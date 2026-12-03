<template>
  <section
    class="pref-switch-item"
    :class="{ 'ag-underdevelop': disable }"
  >
    <div class="description">
      <span>{{ hideColon || /[:：]\s*$/.test(description) ? description : `${description}:` }}</span>
      <LinkIcon
        v-if="more"
        :size="14"
        class="link-icon"
        @click="handleMoreClick"
      />
      <el-tooltip
        v-else-if="detailedDescription"
        :content="detailedDescription"
        class="item"
        effect="dark"
        placement="top-start"
      >
        <InfoFilled
          width="16"
          height="16"
        />
      </el-tooltip>
      <span
        v-if="notes"
        class="notes"
      >
        {{ notes }}
      </span>
      <preference-status
        v-if="!disable && !hideStatus"
        :timing="effectTiming"
        :error="mutationError"
        :pending="mutationSaved"
        :on-retry="retry"
      />
    </div>
    <el-switch
      v-model="status"
      @change="handleSwitchChange"
    />
  </section>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { InfoFilled } from '@element-plus/icons-vue'
import LinkIcon from '@/components/icons/LinkIcon.vue'
import PreferenceStatus from '../preferenceStatus.vue'
import { usePreferenceMutation } from '../usePreferenceMutation'
import type { PrefControlBaseProps, PreferenceChangeHandler } from '../types'

interface BoolProps extends PrefControlBaseProps {
  notes?: string
  bool: boolean
  onChange: PreferenceChangeHandler<boolean>
  detailedDescription?: string
}

const props = withDefaults(defineProps<BoolProps>(), {
  description: '',
  notes: '',
  more: '',
  detailedDescription: '',
  disable: false,
  effectTiming: 'immediate',
  hideColon: false,
  hideStatus: false
})

const status = ref(props.bool)
const { error: mutationError, saved: mutationSaved, commit, retry } = usePreferenceMutation<boolean>(() => props.onChange)

watch(
  () => props.bool,
  (value, oldValue) => {
    if (value !== oldValue) {
      status.value = value
    }
  }
)

const handleMoreClick = () => {
  if (typeof props.more === 'string') {
    window.electron.shell.openExternal(props.more)
  }
}

const handleSwitchChange = (value: boolean | string | number) => {
  commit(Boolean(value))
}
</script>

<style scoped>
.pref-switch-item {
  font-size: var(--font-size-ui);
  user-select: none;
  margin: 0;
  min-height: 32px;
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.pref-switch-item .description {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 8px;
  padding-right: 16px;
  line-height: 1.45;
}

.pref-switch-item .description :deep(svg) {
  cursor: pointer;
  opacity: 0.7;
  color: var(--icon-secondary);
}

.pref-switch-item .description :deep(svg:hover) {
  color: var(--color-accent);
}

.pref-switch-item .description > .notes {
  display: inline;
  margin: 0;
}

.pref-switch-item .description :deep(.pref-effect-status) {
  margin-top: 0;
}

.pref-switch-item :deep(.el-switch) {
  flex-shrink: 0;
  --el-switch-on-color: var(--color-accent-solid);
  --el-switch-off-color: #C4CCD4;
  --switch-off-hover: #AEB8C2;
  --switch-off-knob: #ffffff;
}

:global(:root[data-inkiva-appearance='paper']) .pref-switch-item :deep(.el-switch) {
  --el-switch-off-color: #C2C6C1;
  --switch-off-hover: #AEB3AD;
}

:global(:root[data-inkiva-appearance='dark']) .pref-switch-item :deep(.el-switch) {
  --el-switch-off-color: #454C56;
  --switch-off-hover: #545D6A;
  --switch-off-knob: #E8EBF0;
}

.pref-switch-item :deep(.el-switch__core) {
  width: 36px;
  min-width: 36px;
  height: 20px;
  border-radius: 10px;
  border: 1px solid transparent;
  background-color: var(--el-switch-off-color);
  box-sizing: border-box;
  transition: background-color var(--motion-normal) ease, box-shadow var(--motion-fast) ease;
}

.pref-switch-item :deep(.el-switch:not(.is-checked):not(.is-disabled):hover .el-switch__core) {
  background-color: var(--switch-off-hover);
}

.pref-switch-item :deep(.el-switch__core .el-switch__action) {
  width: 14px;
  height: 14px;
  top: 2px;
  left: 2px;
  background-color: var(--switch-off-knob);
  box-shadow: 0 1px 2px rgb(0 0 0 / 16%);
  transition: left var(--motion-fast) ease, background-color var(--motion-fast) ease;
}

.pref-switch-item :deep(.el-switch.is-checked .el-switch__core) {
  border-color: transparent;
  background-color: var(--color-accent-solid);
}

.pref-switch-item :deep(.el-switch.is-checked .el-switch__core .el-switch__action) {
  left: calc(100% - 16px);
  background-color: #ffffff;
}

.pref-switch-item :deep(.el-switch__input:focus-visible ~ .el-switch__core) {
  outline: none;
  box-shadow: var(--focus-ring);
}

.pref-switch-item :deep(.el-switch.is-disabled) {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
