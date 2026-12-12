import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { formatCjkMarkdown } from '@shared/markdown/cjkMarkdownFormatter'

describe('BL-053 CJK/Markdown manual formatter', () => {
  it('inserts spaces between CJK and ASCII letters/numbers and normalizes headings/lists', () => {
    const input = [
      '#标题Title',
      '',
      '',
      '',
      '使用Inkiva2026版本   编辑第1章内容。',
      '-列表项Item1'
    ].join('\n')

    const res = formatCjkMarkdown(input)
    expect(res.changed).toBe(true)
    expect(res.markdown).toBe(
      [
        '# 标题 Title',
        '',
        '使用 Inkiva2026 版本 编辑第 1 章内容。',
        '- 列表项 Item1'
      ].join('\n')
    )

    // Strictly idempotent
    const second = formatCjkMarkdown(res.markdown)
    expect(second.changed).toBe(false)
    expect(second.markdown).toBe(res.markdown)
  })

  it('strictly skips YAML frontmatter, fenced code, inline code, LaTeX math, and URLs', () => {
    const input = [
      '---',
      'title: 测试Test2026',
      '---',
      '',
      '正文`inlineCode测试123`和$x_1+y_2测试$与[文档Link](https://example.com/中文Path?q=a1)以及<https://inkiva.app/v1测试>。',
      '',
      '```ts',
      'const 测试Test = "不要改123";',
      '```',
      '',
      '$$',
      'E = mc^2 // 公式测试123',
      '$$'
    ].join('\n')

    const res = formatCjkMarkdown(input)
    expect(res.markdown).toContain('title: 测试Test2026')
    expect(res.markdown).toContain('`inlineCode测试123`')
    expect(res.markdown).toContain('$x_1+y_2测试$')
    expect(res.markdown).toContain('[文档 Link](https://example.com/中文Path?q=a1)')
    expect(res.markdown).toContain('<https://inkiva.app/v1测试>')
    expect(res.markdown).toContain('const 测试Test = "不要改123";')
    expect(res.markdown).toContain('E = mc^2 // 公式测试123')
  })

  it('is wired as an explicit manual command only and never auto-runs on save', () => {
    const commandsPath = path.resolve(
      import.meta.dirname,
      '../../../src/renderer/src/commands/index.ts'
    )
    const commandsSrc = fs.readFileSync(commandsPath, 'utf8')
    expect(commandsSrc).toContain("id: 'edit.format-cjk-markdown'")

    const editorStorePath = path.resolve(
      import.meta.dirname,
      '../../../src/renderer/src/store/editor.ts'
    )
    const editorStoreSrc = fs.readFileSync(editorStorePath, 'utf8')
    expect(editorStoreSrc).not.toContain('formatCjkMarkdown')
  })

  it('preserves bold/italic, horizontal rules, signed numbers, dates, and unclosed leading ---', () => {
    const input = [
      '正文段落。',
      '---',
      '**加粗Bold**与*斜体Italic*。',
      '***',
      '温度-10℃或+86电话，日期2026.01.01版本。',
      '---'
    ].join('\n')

    const res = formatCjkMarkdown(input)
    expect(res.markdown).toBe(
      [
        '正文段落。',
        '---',
        '**加粗 Bold**与*斜体 Italic*。',
        '***',
        '温度-10℃或+86 电话，日期 2026.01.01 版本。',
        '---'
      ].join('\n')
    )

    // Unclosed leading `---` must not swallow the whole document
    const unclosed = ['---', '第一行Test内容'].join('\n')
    expect(formatCjkMarkdown(unclosed).markdown).toBe(['---', '第一行 Test 内容'].join('\n'))
  })
})
