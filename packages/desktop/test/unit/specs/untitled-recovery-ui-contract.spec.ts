import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const componentPath = resolve(
  here,
  '../../../src/renderer/src/components/recoveryCenter/index.vue'
)
const appPath = resolve(here, '../../../src/renderer/src/pages/app.vue')

describe('US03 + M2 unified recovery UI contract', () => {
  it('unifies saved document recovery and untitled draft recovery inside recoveryCenter without duplicate app modal', () => {
    const component = readFileSync(componentPath, 'utf8')
    const app = readFileSync(appPath, 'utf8')

    expect(app).toContain('<recovery-center />')
    expect(app).not.toContain('<untitled-recovery-center')
    expect(component).toContain('pendingUntitledRecoveries')
    expect(component).toContain('RESTORE_UNTITLED_RECOVERY')
    expect(component).toContain('DISCARD_UNTITLED_RECOVERY')
    expect(component).toContain("t('recovery.untitled.restoreToNewTab')")
    expect(component).toContain('protectedAt')
    expect(component).toContain('--surface-elevated')
    expect(component).toContain('--border-subtle')
  })
})
