import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  const scope = globalThis as unknown as { __static?: string }
  scope.__static ??= `${process.cwd()}/static`
})

import { createPinia, setActivePinia } from 'pinia'
import staticPreferences from '../../../static/preference.json'
import preferenceSchema from '../../../src/main/preferences/schema.json'
import { usePreferencesStore } from '@/store/preferences'
import {
  EXAMPLE_CUSTOM_SNIPPETS,
  detectSnippetQuery,
  expandSnippetTemplate,
  normalizeCustomSnippets,
  validateSnippetTrigger
} from '@shared/snippets/snippetEngine'
import {
  TEXT_TRANSFORM_KINDS,
  transformSelectedText
} from '@shared/snippets/textTransform'
import { getTextTransformSubmenu } from '../../../src/main/contextMenu/editor/menuItems'
import type { CustomSnippet } from '@shared/types/snippets'

describe('BL-080 custom snippets engine', () => {
  it('validates triggers against whitespace, slash conflicts, and duplicates', () => {
    const existing: CustomSnippet[] = [
      { id: '1', trigger: ';sig', template: '-- Inkiva', description: 'Signature' }
    ]

    expect(validateSnippetTrigger('', existing)).toBe('empty')
    expect(validateSnippetTrigger('my sig', existing)).toBe('whitespace')
    expect(validateSnippetTrigger('/todo', existing)).toBe('slash-conflict')
    expect(validateSnippetTrigger(';sig', existing)).toBe('duplicate')
    expect(validateSnippetTrigger(';sig', existing, '1')).toBeNull()
    expect(validateSnippetTrigger('x'.repeat(49), existing)).toBe('too-long')
    expect(validateSnippetTrigger(';note', existing)).toBeNull()
    expect(validateSnippetTrigger('sig', existing)).toBeNull()
  })

  it('expands {{date}}, {{time}}, and $0 cursor placement accurately', () => {
    const fixed = new Date(2026, 11, 17, 9, 5, 0)
    const expanded = expandSnippetTemplate('Date: {{date}} {{time}} -> $0 done', fixed)

    expect(expanded.text).toBe('Date: 2026-12-17 09:05 ->  done')
    expect(expanded.cursorOffset).toBe('Date: 2026-12-17 09:05 -> '.length)

    const noCursor = expandSnippetTemplate('Today is {{date}}', fixed)
    expect(noCursor.text).toBe('Today is 2026-12-17')
    expect(noCursor.cursorOffset).toBe('Today is 2026-12-17'.length)
  })

  it('short-circuits in O(1) when snippets are empty and avoids slash/link conflicts', () => {
    expect(detectSnippetQuery('hello ;sig', [])).toBeNull()

    const snippets: CustomSnippet[] = [
      { id: '1', trigger: ';sig', template: 'Best, $0' },
      { id: '2', trigger: ';s', template: 'Short' },
      { id: '3', trigger: 'addr', template: 'Chengdu' }
    ]

    expect(detectSnippetQuery('/heading', snippets)).toBeNull()
    expect(detectSnippetQuery('[link](;sig', snippets)).toBeNull()
    expect(detectSnippetQuery('[[;sig', snippets)).toBeNull()
    expect(detectSnippetQuery('typing a', snippets)).toBeNull()

    const punctuationMatch = detectSnippetQuery('Regards ;s', snippets)
    expect(punctuationMatch).not.toBeNull()
    expect(punctuationMatch?.replaceStartOffset).toBe('Regards '.length)
    expect(punctuationMatch?.matches.map((item) => item.trigger)).toEqual([';s', ';sig'])

    const wordMatch = detectSnippetQuery('my ad', snippets)
    expect(wordMatch?.matches.map((item) => item.trigger)).toEqual(['addr'])
  })

  it('normalizes snippets into structuredClone-safe plain objects', () => {
    const raw = [
      { id: '1', trigger: ' ;sig ', template: 'Regards', extra: 'ignored' },
      { id: '', trigger: '/bad', template: 'nope' },
      { id: '2', trigger: 'bad space', template: 'nope' }
    ]
    const clean = normalizeCustomSnippets(raw)
    expect(clean).toEqual([
      { id: '1', trigger: ';sig', template: 'Regards', description: '' }
    ])
    expect(() => structuredClone(clean)).not.toThrow()
    expect(() => structuredClone(EXAMPLE_CUSTOM_SNIPPETS)).not.toThrow()
  })
})

describe('BL-080 text transform functions', () => {
  it('supports uppercase, lowercase, title-case, and sentence-case', () => {
    expect(transformSelectedText('hello World', 'uppercase')).toBe('HELLO WORLD')
    expect(transformSelectedText('HELLO World', 'lowercase')).toBe('hello world')
    expect(transformSelectedText("hello world don't STOP", 'title-case')).toBe(
      "Hello World Don't Stop"
    )
    expect(transformSelectedText('hello world. second sentence! third?\nnext line', 'sentence-case')).toBe(
      'Hello world. Second sentence! Third?\nNext line'
    )
  })

  it('merges line breaks cleanly for both Latin and CJK prose', () => {
    expect(transformSelectedText('hello\nworld\r\n\r\nfoo  \n  bar', 'merge-lines')).toBe(
      'hello world foo bar'
    )
    expect(transformSelectedText('第一行\n第二行\n第三行', 'merge-lines')).toBe(
      '第一行第二行第三行'
    )
  })

  it('converts straight quotes to smart curly quotes while preserving contractions', () => {
    expect(transformSelectedText('"hello" and \'it\'s fine\'', 'smart-quotes')).toBe(
      '“hello” and ‘it’s fine’'
    )
  })

  it('converts punctuation between half-width ASCII and full-width CJK safely', () => {
    expect(
      transformSelectedText('你好,世界! 价格3.14元. 参见 https://inkiva.app:8080/a.', 'cjk-fullwidth')
    ).toBe('你好，世界！ 价格3.14元。 参见 https://inkiva.app:8080/a。')

    expect(transformSelectedText('你好，世界！（测试）“引用”', 'cjk-halfwidth')).toBe(
      '你好,世界!(测试)"引用"'
    )
    expect(TEXT_TRANSFORM_KINDS).toHaveLength(8)
  })
})

describe('BL-080 preferences, i18n, and context menu integration', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('aligns customSnippets defaults across static preference.json, schema.json, and store', async() => {
    const store = usePreferencesStore()
    const schemaEntry = (preferenceSchema as Record<string, { default?: unknown }>).customSnippets

    expect((staticPreferences as Record<string, unknown>).customSnippets).toEqual([])
    expect(schemaEntry?.default).toEqual([])
    expect(store.customSnippets).toEqual([])

    const invokeSpy = vi.fn(async(_channel: string, patch: Record<string, unknown>) => {
      structuredClone(patch)
      return { ok: true, applied: patch }
    })
    ;(window as unknown as { electron: unknown }).electron = {
      ipcRenderer: { invoke: invokeSpy }
    }

    const reactiveList = reactive([
      { id: 's1', trigger: ' ;sig ', template: 'Best,\n$0', extra: 'strip-me' }
    ])
    const res = await store.SET_SINGLE_PREFERENCE({
      type: 'customSnippets',
      value: reactiveList
    })
    expect(res.ok).toBe(true)
    expect(invokeSpy).toHaveBeenCalledTimes(1)
    expect(store.customSnippets).toEqual([
      { id: 's1', trigger: ';sig', template: 'Best,\n$0', description: '' }
    ])
  })

  it('builds a context menu submenu covering all text transforms', () => {
    const submenu = getTextTransformSubmenu()
    const subItems = Array.isArray(submenu.submenu) ? submenu.submenu : []
    const actionIds = subItems.filter((item) => item.type !== 'separator').map((item) => item.id)

    expect(submenu.id).toBe('transformTextMenuItem')
    expect(submenu.label).toBeTruthy()
    expect(actionIds).toHaveLength(8)
  })

  it('registers edit.transform-text executable command entry with 8 subcommands', async() => {
    const { getAllExecutableCommandsWithDescriptions } = await import('@/commands')
    const cmds = await getAllExecutableCommandsWithDescriptions()
    const transformCmd = cmds.find((c) => c.id === 'edit.transform-text')

    expect(transformCmd).toBeDefined()
    expect(transformCmd?.subcommands).toHaveLength(8)
    expect(transformCmd?.description).toBeTruthy()
  })

  it('ships complete BL-080 locale keys across all 10 locales', () => {
    const locales = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt', 'tr', 'zh-CN', 'zh-TW']
    for (const code of locales) {
      const json = JSON.parse(
        readFileSync(resolve(process.cwd(), `static/locales/${code}.json`), 'utf8')
      ) as {
        preferences?: { editor?: { snippets?: { title?: string } } }
        contextMenu?: { transformText?: string }
        editor?: { textTransform?: { title?: string } }
      }
      expect(json.preferences?.editor?.snippets?.title).toBeTruthy()
      expect(json.contextMenu?.transformText).toBeTruthy()
      expect(json.editor?.textTransform?.title).toBeTruthy()
    }
  })
})
