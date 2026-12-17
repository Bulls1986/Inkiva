import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const readDesktop = (relativePath: string): string =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8').replace(/\r\n/g, '\n')

describe('M2 Slice 4 & 5: Sidebar 4 entries, Links/History tabs, Diff Modal, cross-file repair, and unified Recovery Center', () => {
  it('promotes Links & History to the primary 4-entry sidebar strip without a MoreFilled overflow black box', () => {
    const sidebar = readDesktop('src/renderer/src/components/sideBar/index.vue')
    const toc = readDesktop('src/renderer/src/components/sideBar/toc.vue')

    expect(sidebar).not.toContain('MoreFilled')
    expect(sidebar).not.toContain('sidebar-more-button')
    expect(sidebar).toContain("c.id === 'document-intelligence'")
    expect(sidebar).toContain("'sidebar-document-info-button'")
    expect(sidebar).toContain("'sidebar-panel-button'")
    expect(sidebar).toContain('v-for="(c, index) of sideBarIcons"')
    expect(toc).not.toContain("t('sideBar.toc.title')")
  })

  it('implements segmented Links/History sub-tabs, named checkpoints, and non-disabled cross-file repair in documentIntelligence.vue', () => {
    const panel = readDesktop('src/renderer/src/components/sideBar/documentIntelligence.vue')
    const editor = readDesktop('src/renderer/src/components/editorWithTabs/editor.vue')

    expect(panel).not.toContain('<h2>{{ t(\'sideBar.documentIntelligence.title\') }}</h2>')
    expect(panel).toContain('role="tablist"')
    expect(panel).toContain('CREATE_CHECKPOINT')
    expect(panel).toContain('RENAME_CHECKPOINT')
    expect(panel).toContain('DELETE_CHECKPOINT')
    const app = readDesktop('src/renderer/src/pages/app.vue')
    expect(panel).toContain('OPEN_HISTORY_DIFF')
    expect(app).toContain('HistoryDiffDialog')
    expect(panel).not.toContain(':disabled="!isActiveSource(finding)"')
    expect(panel).toContain('SET_PENDING_BROKEN_LINK_REPAIR')
    expect(editor).toContain('pendingBrokenLinkRepair')
  })

  it('provides an accessible Diff viewer dialog using DiffWorkerClient and M2 diff tokens', () => {
    const diffDialog = readDesktop('src/renderer/src/components/sideBar/HistoryDiffDialog.vue')

    expect(diffDialog).toContain('DiffWorkerClient')
    expect(diffDialog).toContain('--diff-add-bg')
    expect(diffDialog).toContain('--diff-del-bg')
    expect(diffDialog).toContain('--diff-add-accent')
    expect(diffDialog).toContain('--diff-del-accent')
    expect(diffDialog).toContain('onlyChanged')
    expect(diffDialog).toContain('tabular-nums')
    expect(diffDialog).toContain('user-select: text')
  })

  it('unifies crash recovery and untitled draft recovery into a single grouped recoveryCenter dialog', () => {
    const app = readDesktop('src/renderer/src/pages/app.vue')
    const recoveryCenter = readDesktop('src/renderer/src/components/recoveryCenter/index.vue')

    expect(app).not.toContain('<untitled-recovery-center')
    expect(recoveryCenter).toContain('recovery-group-header')
    expect(recoveryCenter).toContain('pendingUntitledRecoveries')
    expect(recoveryCenter).toContain('RESTORE_UNTITLED_RECOVERY')
    expect(recoveryCenter).not.toMatch(/[\u4e00-\u9fff]/)
  })
})
