<template>
  <InkModal
    :open="modal.visible"
    size="sm"
    :title="t('imageGuide.migrateTitle', { count: modal.count })"
    :close-aria-label="t('imageGuide.migrateCancelBtn')"
    data-testid="untitled-images-migrate-modal"
    @close="imageInsertionCoordinator.cancelUntitledMigrateModal()"
  >
    <div
      class="img-guide-migrate-list"
      role="radiogroup"
      :aria-label="t('imageGuide.migrateTitle', { count: modal.count })"
    >
      <button
        type="button"
        role="radio"
        class="img-guide-migrate-card"
        :class="{ 'is-selected': modal.selectedStrategy === 'assets' }"
        :aria-checked="modal.selectedStrategy === 'assets'"
        @click="modal.selectedStrategy = 'assets'"
      >
        <span class="img-guide-migrate-title">{{ t('imageGuide.migrateAssetsOption') }}</span>
      </button>
      <button
        type="button"
        role="radio"
        class="img-guide-migrate-card"
        :class="{ 'is-selected': modal.selectedStrategy === 'global' }"
        :aria-checked="modal.selectedStrategy === 'global'"
        @click="modal.selectedStrategy = 'global'"
      >
        <span class="img-guide-migrate-title">{{ t('imageGuide.migrateGlobalOption') }}</span>
      </button>
    </div>

    <template #footer>
      <div class="img-guide-migrate-footer">
        <button
          type="button"
          class="img-guide-migrate-btn"
          @click="imageInsertionCoordinator.cancelUntitledMigrateModal()"
        >
          {{ t('imageGuide.migrateCancelBtn') }}
        </button>
        <button
          ref="confirmBtnRef"
          type="button"
          class="img-guide-migrate-btn img-guide-migrate-btn--primary"
          @click="imageInsertionCoordinator.confirmUntitledMigrateModal()"
        >
          {{ t('imageGuide.migrateConfirmBtn') }}
        </button>
      </div>
    </template>
  </InkModal>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import InkModal from '@/components/common/InkModal.vue'
import { imageInsertionCoordinator } from '@/services/imageInsertionCoordinator'

const { t } = useI18n()
const confirmBtnRef = ref<HTMLButtonElement | null>(null)
const modal = computed(() => imageInsertionCoordinator.state.untitledMigrateModal)

watch(
  () => modal.value.visible,
  (open) => {
    if (open) {
      nextTick(() => confirmBtnRef.value?.focus()).catch(() => undefined)
    }
  }
)
</script>

<style scoped>
.img-guide-migrate-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.img-guide-migrate-card {
  width: 100%;
  min-height: 44px;
  padding: 10px 14px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
}

.img-guide-migrate-card.is-selected {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.img-guide-migrate-card:focus-visible,
.img-guide-migrate-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.img-guide-migrate-title {
  font-size: 13px;
  font-weight: 500;
}

.img-guide-migrate-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.img-guide-migrate-btn {
  min-height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

.img-guide-migrate-btn--primary {
  background: var(--color-accent-solid);
  border-color: transparent;
  color: var(--text-on-accent);
  font-weight: 600;
}
</style>
