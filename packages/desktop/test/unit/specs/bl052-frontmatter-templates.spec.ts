import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@inkiva/kernel'
import {
  addFrontmatterHeader,
  deleteFrontmatterProperty,
  parseFrontmatterProperties,
  updateFrontmatterProperty
} from '@shared/markdown/frontmatterProperties'
import {
  expandTemplateVariables,
  extractTemplateVariables
} from '@shared/templates/templateVariables'
import {
  TemplatesService,
  assertSafeTemplateFileName
} from 'main_renderer/templates/templatesService'
import {
  FRONTMATTER_TEMPLATES_SERVICE_NAME,
  createFrontmatterTemplatesPlugin,
  type FrontmatterTemplatesServiceApi
} from '@/services/frontmatterTemplates/frontmatterTemplatesPlugin'

const tempDirs: string[] = []

afterEach(async() => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true }))
  )
})

describe('BL-052 YAML Frontmatter lossless engine, templates & @inkiva/kernel plugin', () => {
  it('parses and updates YAML frontmatter while preserving comments, key order, and quotes', () => {
    const md = [
      '---',
      '# Keep this comment',
      'title: "Original Title"',
      'draft: false',
      'tags: [inkiva, notes]',
      '---',
      '',
      '# Body Heading'
    ].join('\n')

    const parsed = parseFrontmatterProperties(md)
    expect(parsed.hasFrontmatter).toBe(true)
    expect(parsed.supported).toBe(true)
    expect(parsed.properties.map((p) => p.key)).toEqual(['title', 'draft', 'tags'])

    const updated = updateFrontmatterProperty(md, 'title', 'Updated Title')
    expect(updated.changed).toBe(true)
    expect(updated.markdown).toContain('# Keep this comment')
    expect(updated.markdown).toContain('title: "Updated Title"')
    expect(updated.markdown).toContain('draft: false\ntags: [inkiva, notes]')
    expect(updated.markdown.endsWith('# Body Heading')).toBe(true)

    const added = updateFrontmatterProperty(updated.markdown, 'author', 'Alice')
    expect(added.changed).toBe(true)
    expect(added.markdown).toContain('author: Alice\n---')

    const removed = deleteFrontmatterProperty(added.markdown, 'draft')
    expect(removed.changed).toBe(true)
    expect(removed.markdown).not.toContain('draft:')
    expect(removed.markdown).toContain('# Keep this comment')
  })

  it('degrades complex YAML to unsupported read-only and blocks mutations when readOnly is true', () => {
    const complexMd = [
      '---',
      'meta:',
      '  nested: true',
      '---',
      'Body'
    ].join('\n')

    const parsed = parseFrontmatterProperties(complexMd)
    expect(parsed.hasFrontmatter).toBe(true)
    expect(parsed.supported).toBe(false)

    const blockedComplex = updateFrontmatterProperty(complexMd, 'meta', 'flat')
    expect(blockedComplex.changed).toBe(false)
    expect(blockedComplex.markdown).toBe(complexMd)

    const simpleMd = '---\ntitle: Locked\n---\nBody'
    expect(updateFrontmatterProperty(simpleMd, 'title', 'New', { readOnly: true }).changed).toBe(
      false
    )
    expect(deleteFrontmatterProperty(simpleMd, 'title', { readOnly: true }).changed).toBe(false)
    expect(addFrontmatterHeader('Plain', undefined, { readOnly: true }).changed).toBe(false)
  })

  it('expands {{date}}, {{title}}, {{datetime}}, {{time}} and blocks path traversal / symlink escapes', async() => {
    const fixedDate = new Date(2026, 11, 13, 9, 5, 0)
    const raw = '# {{title}}\nCreated: {{date}} {{time}} ({{datetime}})'
    expect(extractTemplateVariables(raw)).toEqual(['title', 'date', 'time', 'datetime'])
    expect(expandTemplateVariables(raw, { title: 'Weekly Sync', now: fixedDate })).toBe(
      '# Weekly Sync\nCreated: 2026-12-13 09:05 (2026-12-13 09:05)'
    )

    expect(() => assertSafeTemplateFileName('../secret.md')).toThrow()
    expect(() => assertSafeTemplateFileName('sub/note.md')).toThrow()
    expect(() => assertSafeTemplateFileName('note.txt')).toThrow()

    const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-tpl-'))
    const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-outside-'))
    tempDirs.push(userDataDir, outsideDir)

    const templatesDir = path.join(userDataDir, 'templates')
    await fs.mkdir(templatesDir, { recursive: true })
    await fs.writeFile(path.join(templatesDir, 'daily.md'), '# {{date}}\n', 'utf8')
    const outsideFile = path.join(outsideDir, 'escape.md')
    await fs.writeFile(outsideFile, 'SECRET', 'utf8')
    await fs.symlink(outsideFile, path.join(templatesDir, 'escape.md'))

    const service = new TemplatesService(userDataDir)
    const listed = await service.listTemplates()
    expect(listed.map((t) => t.fileName)).toEqual(['daily.md'])
    await expect(service.readTemplate('escape.md')).rejects.toThrow()
  })

  it('mounts and disposes cleanly via @inkiva/kernel Context and ctx.effect()', () => {
    const ctx = new Context()
    const onOpenTemplates = vi.fn()
    const onAddFrontmatter = vi.fn()
    const cleanup = vi.fn()

    const handle = ctx.plugin(
      createFrontmatterTemplatesPlugin({
        onOpenTemplates,
        onAddFrontmatter,
        subscribe: () => cleanup
      })
    )

    const api = ctx.get<FrontmatterTemplatesServiceApi>(FRONTMATTER_TEMPLATES_SERVICE_NAME)
    expect(api).toBeDefined()
    api!.openTemplatePicker()
    api!.addFrontmatter()
    expect(onOpenTemplates).toHaveBeenCalledTimes(1)
    expect(onAddFrontmatter).toHaveBeenCalledTimes(1)

    handle.dispose()
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(ctx.get(FRONTMATTER_TEMPLATES_SERVICE_NAME)).toBeUndefined()
  })

  it('guards unsafe keys, flattens newlines, and quotes empty or ambiguous YAML values for round-trip safety', () => {
    const base = '---\ntitle: Hello\n---\nBody'

    // Invalid keys must be rejected without mutating markdown
    expect(updateFrontmatterProperty(base, 'bad key', 'x').changed).toBe(false)
    expect(updateFrontmatterProperty(base, 'a:b', 'x').changed).toBe(false)
    expect(updateFrontmatterProperty(base, 'k\n---', 'x').changed).toBe(false)

    // Newline injection in value must be flattened so it cannot break YAML fence
    const multiline = updateFrontmatterProperty(base, 'title', 'First\n---\nSecond\r\nThird')
    expect(multiline.changed).toBe(true)
    expect(multiline.markdown).toContain('title: First --- Second Third\n---')
    const reparsedMultiline = parseFrontmatterProperties(multiline.markdown)
    expect(reparsedMultiline.supported).toBe(true)
    expect(reparsedMultiline.properties[0]?.value).toBe('First --- Second Third')

    // Empty and special-prefix values must be quoted so re-parse stays supported: true
    for (const edgeVal of ['', '| block', '> folded', '*alias', '&anchor', 'a: b', '# tag']) {
      const updated = updateFrontmatterProperty(base, 'note', edgeVal)
      expect(updated.changed).toBe(true)
      const reparsed = parseFrontmatterProperties(updated.markdown)
      expect(reparsed.supported).toBe(true)
      expect(reparsed.properties.find((p) => p.key === 'note')?.value).toBe(edgeVal.trim())
    }
  })

  it('wires TemplatePickerModal to preload window.templates bridge rather than window.inkiva?.templates', async() => {
    const modalSource = await fs.readFile(
      path.resolve(__dirname, '../../../src/renderer/src/components/templates/TemplatePickerModal.vue'),
      'utf8'
    )
    expect(modalSource).toContain('window.templates')
    expect(modalSource).not.toContain('window.inkiva?.templates')
  })
})
