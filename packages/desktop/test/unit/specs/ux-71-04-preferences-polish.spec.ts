import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolvePreferenceStatusState } from '@/prefComponents/common/preferenceStatusState'

const readPref = (rel: string): string =>
  readFileSync(resolve(process.cwd(), 'src/renderer/src/prefComponents', rel), 'utf8')

describe('UX-71-04: preferences status pill, switch scoping, range typography, and dead setting removal', () => {
  it('hides status for immediate settings without errors and shows pill states for restart/reopen/error', () => {
    expect(resolvePreferenceStatusState({ timing: 'immediate', error: '', pending: false, isChinese: true })).toEqual({
      visible: false
    })
    expect(resolvePreferenceStatusState({ timing: 'immediate', error: '', pending: true, isChinese: false })).toEqual({
      visible: false
    })

    const restartState = resolvePreferenceStatusState({
      timing: 'app-restart',
      error: '',
      pending: true,
      isChinese: false
    })
    expect(restartState).toMatchObject({
      visible: true,
      variant: 'app-restart',
      pillLabel: 'Applies after restart',
      showRestartAction: true,
      restartActionLabel: 'Quit Inkiva'
    })

    const reopenState = resolvePreferenceStatusState({
      timing: 'window-reopen',
      error: '',
      pending: false,
      isChinese: true
    })
    expect(reopenState).toMatchObject({
      visible: true,
      variant: 'window-reopen',
      pillLabel: '重新打开窗口后生效',
      showRestartAction: false
    })

    const errorState = resolvePreferenceStatusState({
      timing: 'immediate',
      error: 'Permission denied',
      pending: false,
      isChinese: false
    })
    expect(errorState).toMatchObject({
      visible: true,
      variant: 'error',
      pillLabel: 'Not saved',
      showRetryAction: true,
      retryActionLabel: 'Retry',
      errorTitle: 'Permission denied'
    })
  })

  it('wires preferenceStatus.vue with conditional pill rendering and no immediate placeholder', () => {
    const statusSrc = readPref('common/preferenceStatus.vue')
    expect(statusSrc).toContain('v-if="statusView.visible"')
    expect(statusSrc).toContain('pref-status-pill')
    expect(statusSrc).not.toContain('min-height: 18px')
    expect(statusSrc).not.toContain('立即生效')
    expect(statusSrc).not.toContain('Applies immediately')
  })

  it('scopes bool switch styling with solid soft off-track and solid accent on-track', () => {
    const boolSrc = readPref('common/bool/index.vue')
    expect(boolSrc).toContain('<style scoped>')
    expect(boolSrc).toContain(':deep(.el-switch')
    expect(boolSrc).toContain('gap: 6px 8px')
    expect(boolSrc).toContain('padding-right: 16px')
    expect(boolSrc).toContain('--color-accent-solid')
    expect(boolSrc).toContain('var(--switch-off-bg)')
    expect(boolSrc).toContain('var(--switch-off-hover)')
    expect(boolSrc).toContain('var(--switch-off-knob)')
    expect(boolSrc).not.toContain(':global(')
    expect(boolSrc).not.toMatch(/\n<style>\s*\n/)
  })

  it('cleans range slider typography and removes dead preferHeadingStyle UI', () => {
    const rangeSrc = readPref('common/range/index.vue')
    expect(rangeSrc).toContain('<style scoped>')
    expect(rangeSrc).toContain('font-variant-numeric: tabular-nums')
    expect(rangeSrc).not.toContain('font-style: italic')
    expect(rangeSrc).not.toContain('.pref-select-item')

    const markdownSrc = readPref('markdown/index.vue')
    expect(markdownSrc).not.toContain('preferHeadingStyle')
    expect(markdownSrc).not.toContain('getPreferHeadingStyleOptions')
    expect(markdownSrc).not.toContain('preferences.markdown.misc.title')
  })
})
