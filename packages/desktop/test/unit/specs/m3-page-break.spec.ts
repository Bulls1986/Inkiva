import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import COMMANDS from 'common/commands/constants'
import getCommandDescription from '@/commands/descriptions'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../../../..')
const read = (relPath: string): string => readFileSync(resolve(repoRoot, relPath), 'utf8')

describe('M3 BL-001 paragraph menu, commands, and three-theme .mu-page-break contract', () => {
  it('registers paragraph.page-break command, description, menu item, and bilingual locale strings', () => {
    expect((COMMANDS as Record<string, string>).PARAGRAPH_PAGE_BREAK).toBe('paragraph.page-break')
    expect(getCommandDescription('paragraph.page-break')).toBe('Insert Page Break')

    const paragraphTemplate = read('packages/desktop/src/main/menu/templates/paragraph.ts')
    const paragraphActions = read('packages/desktop/src/main/menu/actions/paragraph.ts')
    const commandsIndex = read('packages/desktop/src/renderer/src/commands/index.ts')
    const enLocale = JSON.parse(read('packages/desktop/static/locales/en.json')) as {
      menu?: { paragraph?: Record<string, string> }
      commands?: { paragraph?: Record<string, string> }
    }
    const zhLocale = JSON.parse(read('packages/desktop/static/locales/zh-CN.json')) as {
      menu?: { paragraph?: Record<string, string> }
      commands?: { paragraph?: Record<string, string> }
    }

    expect(paragraphTemplate).toContain('pageBreakMenuItem')
    expect(paragraphTemplate).toContain("t('menu.paragraph.pageBreak')")
    expect(paragraphActions).toContain("transformEditorElement(win, 'page-break')")
    expect(paragraphActions).toContain('COMMANDS.PARAGRAPH_PAGE_BREAK')
    expect(commandsIndex).toContain("id: 'paragraph.page-break'")
    expect(commandsIndex).toContain("bus.emit('paragraph', 'page-break')")
    expect(enLocale.menu?.paragraph?.pageBreak).toBeTruthy()
    expect(zhLocale.menu?.paragraph?.pageBreak).toBeTruthy()
    expect(enLocale.commands?.paragraph?.pageBreak).toBeTruthy()
    expect(zhLocale.commands?.paragraph?.pageBreak).toBeTruthy()
  })

  it('defines 28px atomic .mu-page-break three-theme editor tokens and print zero-height break rules', () => {
    const blockSyntax = read('packages/desktop/src/renderer/src/assets/styles/blockSyntax.css')
    const exportStyle = read('packages/export-renderer/src/styles/exportBase.css.ts')
    const tokens = read('packages/desktop/src/renderer/src/assets/styles/design-tokens.css')
    const academicTheme = read('packages/desktop/src/renderer/src/assets/themes/export/academic.theme.css')
    const liberTheme = read('packages/desktop/src/renderer/src/assets/themes/export/liber.theme.css')

    expect(blockSyntax).toContain('.mu-page-break')
    expect(blockSyntax).toContain('height: 28px')
    expect(blockSyntax).toContain('cursor: pointer')
    expect(blockSyntax).toContain('dashed')
    expect(blockSyntax).toContain('var(--text-secondary')
    expect(blockSyntax).toContain('.mu-page-break.mu-active')
    expect(blockSyntax).toContain('linear-gradient')
    expect(blockSyntax).toContain('var(--surface-editor')
    expect(blockSyntax).toContain('break-after: page')
    expect(blockSyntax).toContain('page-break-after: always')
    expect(exportStyle).toContain('.mu-page-break')
    expect(exportStyle).toContain('break-after: page')
    expect(exportStyle).toContain('page-break-after: always')
    expect(exportStyle).toContain('height: 0')
    expect(tokens).toContain('--border-default:')
    expect(tokens).toContain('--surface-chrome:')
    expect(tokens).toContain('--surface-editor:')
    expect(tokens).toContain('--text-secondary:')
    expect(tokens).toContain('--color-accent')
    expect(academicTheme).not.toContain('.hf-container')
    expect(academicTheme).not.toContain('.page-header')
    expect(academicTheme).toContain('--footerHeaderBorderColor')
    expect(liberTheme).not.toContain('.hf-container')
    expect(liberTheme).not.toContain('.page-header')
    expect(liberTheme).toContain('--footerHeaderBorderColor')
  })
})
