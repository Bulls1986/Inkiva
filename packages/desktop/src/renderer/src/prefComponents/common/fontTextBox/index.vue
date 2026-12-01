<template>
  <section
    class="pref-font-input-item"
    :class="{ 'ag-underdevelop': disable }"
  >
    <div class="description">
      <span>{{ hideColon || /[:：]\s*$/.test(description) ? description : `${description}:` }}</span>
      <LinkIcon
        v-if="more"
        :size="14"
        class="link-icon"
        style="margin-left: 4px"
        @click="handleMoreClick"
      />
    </div>
    <el-autocomplete
      v-model="selectValue"
      class="font-autocomplete"
      popper-class="font-autocomplete-popper"
      :fetch-suggestions="querySearch"
      :placeholder="t('preferences.selectFont')"
      @select="handleSelect"
    >
      <template #suffix>
        <ArrowDown
          width="16"
          height="16"
          class="el-input__icon"
        />
      </template>
      <template #default="{ item }">
        <div class="family">
          {{ item.value }}
        </div>
      </template>
    </el-autocomplete>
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
import { ref, watch, onMounted } from 'vue'
import { ArrowDown } from '@element-plus/icons-vue'
import LinkIcon from '@/components/icons/LinkIcon.vue'
import { useI18n } from 'vue-i18n'
import type { PrefControlProps } from '../types'
import PreferenceStatus from '../preferenceStatus.vue'
import { usePreferenceMutation } from '../usePreferenceMutation'
import { withBundledFonts } from './bundledFonts'

const { t } = useI18n()

interface FontTextBoxProps extends PrefControlProps<string> {
  onlyMonospace?: boolean
}

const props = withDefaults(defineProps<FontTextBoxProps>(), {
  description: '',
  more: '',
  disable: false,
  onlyMonospace: false,
  effectTiming: 'immediate',
  hideColon: false,
  hideStatus: false
})

let defaultValue = props.value
// Bundled fonts are always available to Inkiva itself. Seed them synchronously so
// a fast user interaction cannot race the native system-font enumeration.
const fontFamilies = ref<string[]>(withBundledFonts([], props.onlyMonospace))
const selectValue = ref(props.value)
const { error: mutationError, saved: mutationSaved, commit, retry } = usePreferenceMutation<string>(() => props.onChange)

watch(
  () => props.value,
  (value, oldValue) => {
    if (value !== oldValue) {
      defaultValue = value
      selectValue.value = value
    }
  }
)

type FontSuggestion = { value: string }

const querySearch = (queryString: string, callback: (items: FontSuggestion[]) => void) => {
  const results =
    queryString && defaultValue !== queryString
      ? fontFamilies.value.filter((f) => f.toLowerCase().indexOf(queryString.toLowerCase()) === 0)
      : fontFamilies.value
  callback(results.map(value => ({ value })))
}

const handleSelect = (selection: { value?: string } | string) => {
  const value = typeof selection === 'string' ? selection : (selection?.value ?? '')
  if (/^[^\s]+((-|\s)*[^\s])*$/.test(value)) {
    selectValue.value = value
    commit(value)
  }
}

const handleMoreClick = () => {
  if (typeof props.more === 'string') {
    window.electron.shell.openExternal(props.more)
  }
}

onMounted(async () => {
  // font-list is a native module; it runs in the main process and is reached via IPC.
  const fonts = await window.fonts.list()
  const systemFonts = [...new Set((fonts || []).map((f) => f.replace(/"/g, '').trim()).filter(Boolean))]
  // System fonts don't include the bundled defaults (Open Sans / DejaVu Sans
  // Mono), so surface them in the picker too (#3021).
  fontFamilies.value = withBundledFonts(systemFonts, props.onlyMonospace)
})
</script>

<style>
.el-autocomplete-suggestion {
  border: 1px solid var(--border-subtle);
  background-color: var(--surface-elevated);
  border-radius: var(--radius-lg);
  box-shadow: var(--elevation-floating);
}
.el-popper[x-placement^='top'] .popper__arrow {
  border-top-color: var(--border-subtle);
}
.el-popper[x-placement^='bottom'] .popper__arrow {
  border-bottom-color: var(--border-subtle);
}
.el-popper[x-placement^='top'] .popper__arrow::after {
  border-top-color: var(--surface-elevated);
}
.el-popper[x-placement^='bottom'] .popper__arrow::after {
  border-bottom-color: var(--surface-elevated);
}

.el-autocomplete-suggestion li {
  color: var(--text-secondary);
  transition: color var(--motion-fast), background-color var(--motion-fast);
}
.el-autocomplete-suggestion li.highlighted,
.el-autocomplete-suggestion li:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.pref-font-input-item {
  margin: 0;
  font-size: var(--font-size-ui);
  color: var(--text-secondary);
  & .font-autocomplete {
    width: 100%;
  }
  & input.el-input__inner {
    height: var(--control-height-md);
    background: transparent;
    color: var(--text-primary);
    border-color: var(--border-default);
  }
  & .el-input.is-active .el-input__inner,
  & .el-input__inner:focus {
    border-color: var(--border-focus);
  }
  & .el-input__icon,
  & .el-input__inner {
    line-height: var(--control-height-md);
  }
}
.pref-font-input-item .description {
  margin-bottom: 10px;
  & svg {
    cursor: pointer;
    opacity: 0.7;
    color: var(--icon-secondary);
  }
  & svg:hover {
    color: var(--color-accent);
  }
}
.pref-font-input-item .font-autocomplete-popper {
  li {
    line-height: normal;
    padding: 7px;
    .value {
      text-overflow: ellipsis;
      overflow: hidden;
    }
    .link {
      font-size: 12px;
      color: #b4b4b4;
    }
  }
}
</style>
