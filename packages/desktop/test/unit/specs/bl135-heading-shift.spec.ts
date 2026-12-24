import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import COMMANDS from 'common/commands/constants'
import staticCommands from '@/commands'
import { getCommandTranslationKeyById } from '@/commands/descriptions'
import { useCommandCenterStore } from '@/store/commandCenter'
import bus from '@/bus'
import enLocale from '../../../static/locales/en.json'
import zhLocale from '../../../static/locales/zh-CN.json'
import { shiftMarkdownHeadings, shiftHeadingsInRange } from '@shared/markdown/headingShift'

describe('BL-135: shiftMarkdownHeadings', () => {
  it('promotes and demotes ATX headings by one level across the document', () => {
    const input = ['# Title', '## Section', '### Sub', 'Paragraph', '##### Deep'].join('\n')
    const demoted = shiftMarkdownHeadings(input, 'demote')
    expect(demoted.changed).toBe(true)
    expect(demoted.shiftedCount).toBe(4)
    expect(demoted.clampedCount).toBe(0)
    expect(demoted.markdown).toBe(
      ['## Title', '### Section', '#### Sub', 'Paragraph', '###### Deep'].join('\n')
    )

    const promoted = shiftMarkdownHeadings(demoted.markdown, 'promote')
    expect(promoted.changed).toBe(true)
    expect(promoted.shiftedCount).toBe(4)
    expect(promoted.markdown).toBe(input)
  })

  it('clamps H1 on promote and H6 on demote without truncating or overflowing', () => {
    const h1 = '# Top\n## Child'
    const promoted = shiftMarkdownHeadings(h1, 'promote')
    expect(promoted.markdown).toBe('# Top\n# Child')
    expect(promoted.shiftedCount).toBe(1)
    expect(promoted.clampedCount).toBe(1)

    const h6 = '##### Five\n###### Six'
    const demoted = shiftMarkdownHeadings(h6, 'demote')
    expect(demoted.markdown).toBe('###### Five\n###### Six')
    expect(demoted.shiftedCount).toBe(1)
    expect(demoted.clampedCount).toBe(1)

    const noop = shiftMarkdownHeadings('# Only H1', 'promote')
    expect(noop.changed).toBe(false)
    expect(noop.shiftedCount).toBe(0)
    expect(noop.clampedCount).toBe(1)
  })

  it('skips code fences (backticks and tildes, nested lengths) and YAML/TOML frontmatter', () => {
    const input = [
      '---',
      '# yaml comment',
      'title: Demo',
      '---',
      '## Real Heading',
      '```bash',
      '# bash comment',
      'echo hi',
      '```',
      '~~~python',
      '# python comment',
      '~~~',
      '````markdown',
      '```',
      '## inside outer fence',
      '```',
      '````',
      '#tag-not-heading',
      '####### seven-hashes-not-heading',
      '### Final Heading'
    ].join('\n')

    const res = shiftMarkdownHeadings(input, 'demote')
    expect(res.shiftedCount).toBe(2)
    expect(res.markdown).toBe(
      [
        '---',
        '# yaml comment',
        'title: Demo',
        '---',
        '### Real Heading',
        '```bash',
        '# bash comment',
        'echo hi',
        '```',
        '~~~python',
        '# python comment',
        '~~~',
        '````markdown',
        '```',
        '## inside outer fence',
        '```',
        '````',
        '#tag-not-heading',
        '####### seven-hashes-not-heading',
        '#### Final Heading'
      ].join('\n')
    )
  })

  it('preserves BL-018 formatting fidelity: CRLF, leading spaces, closing hashes, trailing spaces', () => {
    const input = '  ## Title ##  \r\nBody line  \r\n\r\n### Next'
    const res = shiftMarkdownHeadings(input, 'demote')
    expect(res.markdown).toBe('  ### Title ##  \r\nBody line  \r\n\r\n#### Next')
  })
})

describe('BL-135: shiftHeadingsInRange', () => {
  it('shifts only headings inside the selected line range', () => {
    const input = ['# Keep Top', '## Shift A', 'Text', '### Shift B', '## Keep Bottom'].join('\n')
    const start = input.indexOf('Shift A')
    const end = input.indexOf('Shift B') + 3
    const res = shiftHeadingsInRange(input, start, end, 'demote')
    expect(res.shiftedCount).toBe(2)
    expect(res.markdown).toBe(
      ['# Keep Top', '### Shift A', 'Text', '#### Shift B', '## Keep Bottom'].join('\n')
    )
  })

  it('respects an enclosing code fence opened before the selection', () => {
    const input = ['# Outside', '```sh', '# inside comment', 'echo ok', '```'].join('\n')
    const start = input.indexOf('# inside comment')
    const end = start + '# inside comment'.length
    const res = shiftHeadingsInRange(input, start, end, 'demote')
    expect(res.changed).toBe(false)
    expect(res.shiftedCount).toBe(0)
    expect(res.markdown).toBe(input)
  })

  it('shifts the entire document when selection is collapsed', () => {
    const input = '## One\n### Two'
    const res = shiftHeadingsInRange(input, 3, 3, 'promote')
    expect(res.shiftedCount).toBe(2)
    expect(res.markdown).toBe('# One\n## Two')
  })
})

describe('BL-135: commands and i18n registration', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('registers bulk heading shift commands and descriptions in en and zh-CN', () => {
    expect(COMMANDS.PARAGRAPH_BULK_SHIFT_HEADINGS).toBe('paragraph.bulk-shift-headings')
    expect(COMMANDS.PARAGRAPH_BULK_PROMOTE_HEADINGS).toBe('paragraph.bulk-promote-headings')
    expect(COMMANDS.PARAGRAPH_BULK_DEMOTE_HEADINGS).toBe('paragraph.bulk-demote-headings')
    expect(getCommandTranslationKeyById('paragraph.bulk-shift-headings')).toBeTruthy()
    expect(getCommandTranslationKeyById('paragraph.bulk-promote-headings')).toBeTruthy()
    expect(getCommandTranslationKeyById('paragraph.bulk-demote-headings')).toBeTruthy()

    const enCmd = (enLocale.commands as { paragraph: Record<string, string> }).paragraph
    const zhCmd = (zhLocale.commands as { paragraph: Record<string, string> }).paragraph
    expect(enCmd.bulkShiftHeadings).toBeTruthy()
    expect(enCmd.bulkPromoteHeadings).toBeTruthy()
    expect(enCmd.bulkDemoteHeadings).toBeTruthy()
    expect(zhCmd.bulkShiftHeadings).toBeTruthy()
    expect(zhCmd.bulkPromoteHeadings).toBeTruthy()
    expect(zhCmd.bulkDemoteHeadings).toBeTruthy()

    const enToc = (enLocale.sideBar as { toc: Record<string, string> }).toc
    const zhToc = (zhLocale.sideBar as { toc: Record<string, string> }).toc
    expect(enToc.promoteAllHeadings).toBeTruthy()
    expect(enToc.demoteAllHeadings).toBeTruthy()
    expect(zhToc.promoteAllHeadings).toBeTruthy()
    expect(zhToc.demoteAllHeadings).toBeTruthy()
  })

  it('exposes bulk heading shift in the Command Palette within the <= 70 command budget and executes both subcommands', async() => {
    expect(staticCommands.length).toBeLessThanOrEqual(70)
    const commandCenter = useCommandCenterStore()
    const entry = commandCenter.rootCommand.subcommands.find(
      (cmd) => cmd.id === 'paragraph.bulk-shift-headings'
    )
    expect(entry, 'paragraph.bulk-shift-headings must be visible in Command Palette').toBeTruthy()
    const subIds = entry?.subcommands?.map((s) => s.id) ?? []
    expect(subIds).toEqual(['paragraph.bulk-promote-headings', 'paragraph.bulk-demote-headings'])

    const received: Array<{ direction: string }> = []
    const handler = (payload: { direction: string }) => {
      received.push(payload)
    }
    const readinessHandler = ({ resolve }: { resolve: (ready: boolean) => void }) => {
      resolve(true)
    }
    bus.on('editor-command-readiness', readinessHandler)
    bus.on('editor:shift-headings', handler)
    try {
      await entry?.executeSubcommand?.('paragraph.bulk-promote-headings', 'promote')
      await entry?.executeSubcommand?.('paragraph.bulk-demote-headings', 'demote')
      expect(received).toEqual([{ direction: 'promote' }, { direction: 'demote' }])
    } finally {
      bus.off('editor-command-readiness', readinessHandler)
      bus.off('editor:shift-headings', handler)
    }
  })
})
