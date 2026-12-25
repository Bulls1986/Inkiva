import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parse as parseSfc, compileTemplate } from 'vue/compiler-sfc'
import { describe, expect, it } from 'vitest'

const desktopRoot = resolve(__dirname, '../../..')
const repoRoot = resolve(desktopRoot, '../..')
const localesDir = resolve(desktopRoot, 'static/locales')
const syncScriptPath = resolve(repoRoot, 'scripts/sync-locales-min.mjs')

const SUPPORTED_LOCALES = [
  'de',
  'en',
  'es',
  'fr',
  'ja',
  'ko',
  'pt',
  'tr',
  'zh-CN',
  'zh-TW'
] as const

const HIDDEN_DEAD_PREFS = [
  'superSubScript',
  'footnote',
  'isHtmlEnabled',
  'isGitlabCompatibilityEnabled',
  'preferLooseListItem',
  'bulletListMarker',
  'orderListDelimiter',
  'listIndentation',
  'frontmatterType',
  'trimUnnecessaryCodeBlockEmptyLines',
  'sequenceTheme'
] as const

const REQUIRED_NEW_KEYS = [
  'encryption.hotExitNotice',
  'encryption.unsupportedParams',
  'preferences.editor.fileRepresentation.tabWidthNotes'
] as const

const flattenLocale = (
  obj: Record<string, unknown>,
  prefix = '',
  out = new Map<string, unknown>()
): Map<string, unknown> => {
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      flattenLocale(value as Record<string, unknown>, fullKey, out)
    } else {
      out.set(fullKey, value)
    }
  }
  return out
}

const extractPlaceholders = (value: string): string[] =>
  Array.from(value.matchAll(/(?<!\{)\{([a-zA-Z0-9_]+)\}(?!\})/g), (m) => m[1]).sort()

const readJson = (filePath: string): Record<string, unknown> =>
  JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>

const collectTemplateElements = (sfcRelPath: string) => {
  const fullPath = resolve(desktopRoot, sfcRelPath)
  const raw = readFileSync(fullPath, 'utf8')
  const { descriptor, errors } = parseSfc(raw, { filename: fullPath })
  expect(errors, `SFC parse errors in ${sfcRelPath}`).toEqual([])
  const templateContent = descriptor.template?.content ?? ''
  const compiled = compileTemplate({ source: templateContent, filename: fullPath, id: sfcRelPath })
  expect(compiled.errors, `Template compile errors in ${sfcRelPath}`).toEqual([])

  const nodes: Array<{ tag: string; props: Record<string, string> }> = []
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    const n = node as {
      type?: number
      tag?: string
      props?: Array<{ name: string; arg?: { content?: string }; exp?: { content?: string }; value?: { content?: string } }>
      children?: unknown[]
    }
    if (n.type === 1 && n.tag) {
      const props: Record<string, string> = {}
      for (const p of n.props ?? []) {
        if (p.name === 'bind' && p.arg?.content) {
          props[`:${p.arg.content}`] = p.exp?.content ?? ''
        } else if (p.value?.content !== undefined) {
          props[p.name] = p.value.content
        }
      }
      nodes.push({ tag: n.tag, props })
    }
    for (const child of n.children ?? []) visit(child)
  }
  visit(descriptor.template?.ast)
  return { raw, templateContent, nodes }
}

describe('v0.17.0 R3 Batch 2 Stream D: locales, dead prefs UI convergence, and docs', () => {
  it('aligns all 10 locale source JSON files with en.json (keys, non-empty, placeholders, required new keys)', () => {
    const enMap = flattenLocale(readJson(resolve(localesDir, 'en.json')))
    const issues: string[] = []

    for (const locale of SUPPORTED_LOCALES) {
      const jsonPath = resolve(localesDir, `${locale}.json`)
      expect(existsSync(jsonPath), `${locale}.json should exist`).toBe(true)
      const locMap = flattenLocale(readJson(jsonPath))

      const missing = [...enMap.keys()].filter((key) => !locMap.has(key))
      const extra = [...locMap.keys()].filter((key) => !enMap.has(key))
      if (missing.length > 0) issues.push(`${locale}: missing ${missing.length} keys (first: ${missing[0]})`)
      if (extra.length > 0) issues.push(`${locale}: extra ${extra.length} keys (first: ${extra[0]})`)

      for (const reqKey of REQUIRED_NEW_KEYS) {
        const val = locMap.get(reqKey)
        if (typeof val !== 'string' || val.trim().length === 0) {
          issues.push(`${locale}: missing/empty required key ${reqKey}`)
        }
      }

      for (const [key, val] of locMap.entries()) {
        if (typeof val !== 'string' || val.trim().length === 0) {
          issues.push(`${locale}: empty/non-string key ${key}`)
          continue
        }
        const enVal = enMap.get(key)
        if (typeof enVal === 'string') {
          const enPh = extractPlaceholders(enVal)
          const locPh = extractPlaceholders(val)
          if (enPh.join(',') !== locPh.join(',')) {
            issues.push(`${locale}: placeholder mismatch on ${key} (en=${enPh.join(',')} vs ${locale}=${locPh.join(',')})`)
          }
        }
      }
    }

    expect(issues).toEqual([])
  })

  it('generates and validates all 10 *.min.json files in an isolated temp dir (and checks existing disk copies when present)', () => {
    expect(existsSync(syncScriptPath), 'scripts/sync-locales-min.mjs must exist').toBe(true)

    const dir = mkdtempSync(join(tmpdir(), 'inkiva-locale-sync-'))
    try {
      for (const locale of SUPPORTED_LOCALES) {
        copyFileSync(resolve(localesDir, `${locale}.json`), join(dir, `${locale}.json`))
      }

      const genOut = execFileSync(process.execPath, [syncScriptPath, '--dir', dir], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 15000
      })
      expect(genOut).toContain(`Generated ${SUPPORTED_LOCALES.length}`)

      for (const locale of SUPPORTED_LOCALES) {
        const srcObj = readJson(join(dir, `${locale}.json`))
        const minPath = join(dir, `${locale}.min.json`)
        expect(existsSync(minPath), `${locale}.min.json must be generated`).toBe(true)

        const minRaw = readFileSync(minPath, 'utf8')
        expect(minRaw.includes('\n'), `${locale}.min.json must be single-line minified`).toBe(false)
        const minObj = JSON.parse(minRaw) as Record<string, unknown>
        expect(minObj, `${locale}.min.json deep equality`).toEqual(srcObj)
        expect(minRaw, `${locale}.min.json exact minified serialization`).toBe(JSON.stringify(srcObj))
      }

      const checkOut = execFileSync(process.execPath, [syncScriptPath, '--check', '--dir', dir], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 15000
      })
      expect(checkOut).toContain('OK')

      writeFileSync(join(dir, `${SUPPORTED_LOCALES[0]}.min.json`), '{"tampered":true}', 'utf8')
      let tamperExitCode = 0
      try {
        execFileSync(process.execPath, [syncScriptPath, '--check', '--dir', dir], {
          cwd: repoRoot,
          encoding: 'utf8',
          stdio: 'pipe',
          timeout: 15000
        })
      } catch (err) {
        tamperExitCode = (err as { status?: number }).status ?? -1
      }
      expect(tamperExitCode).not.toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }

    let existingCount = 0
    for (const locale of SUPPORTED_LOCALES) {
      const minPath = resolve(localesDir, `${locale}.min.json`)
      if (!existsSync(minPath)) continue
      existingCount += 1
      const srcObj = readJson(resolve(localesDir, `${locale}.json`))
      const minRaw = readFileSync(minPath, 'utf8')
      const minObj = JSON.parse(minRaw) as Record<string, unknown>
      expect(minObj, `${locale}.min.json deep equality`).toEqual(srcObj)
      expect(minRaw, `${locale}.min.json exact minified serialization`).toBe(JSON.stringify(srcObj))
    }

    if (existingCount === SUPPORTED_LOCALES.length) {
      const diskCheckOut = execFileSync(process.execPath, [syncScriptPath, '--check'], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 15000
      })
      expect(diskCheckOut).toContain('OK')
    }
  })

  it('makes sync-locales-min.mjs --check fail with exit 1 on stale or missing *.min.json', () => {
    expect(existsSync(syncScriptPath), 'scripts/sync-locales-min.mjs must exist').toBe(true)
    const dir = mkdtempSync(join(tmpdir(), 'inkiva-locale-check-'))
    try {
      writeFileSync(join(dir, 'en.json'), JSON.stringify({ hello: 'world' }, null, 2), 'utf8')
      writeFileSync(join(dir, 'en.min.json'), '{"hello":"stale"}', 'utf8')

      let exitCode = 0
      try {
        execFileSync(process.execPath, [syncScriptPath, '--check', '--dir', dir], {
          cwd: repoRoot,
          encoding: 'utf8',
          stdio: 'pipe',
          timeout: 15000
        })
      } catch (err) {
        exitCode = (err as { status?: number }).status ?? -1
      }
      expect(exitCode).toBe(1)

      rmSync(join(dir, 'en.min.json'))
      let missingExitCode = 0
      try {
        execFileSync(process.execPath, [syncScriptPath, '--check', '--dir', dir], {
          cwd: repoRoot,
          encoding: 'utf8',
          stdio: 'pipe',
          timeout: 15000
        })
      } catch (err) {
        missingExitCode = (err as { status?: number }).status ?? -1
      }
      expect(missingExitCode).toBe(1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('hides the 11 legacy dead preferences from UI AST, drops empty Markdown groups, and annotates tabSize as Source Code mode only', () => {
    const editor = collectTemplateElements('src/renderer/src/prefComponents/editor/index.vue')
    const markdown = collectTemplateElements('src/renderer/src/prefComponents/markdown/index.vue')

    const exposedEditorKeys = editor.nodes
      .map((n) => n.props[':on-change'] ?? '')
      .filter(Boolean)
    const exposedMarkdownKeys = markdown.nodes
      .map((n) => n.props[':on-change'] ?? '')
      .filter(Boolean)

    for (const key of HIDDEN_DEAD_PREFS) {
      expect(
        exposedEditorKeys.some((expr) => expr.includes(`'${key}'`)),
        `editor/index.vue must not render control for ${key}`
      ).toBe(false)
      expect(
        exposedMarkdownKeys.some((expr) => expr.includes(`'${key}'`)),
        `markdown/index.vue must not render control for ${key}`
      ).toBe(false)
    }

    // Empty Markdown groups (Lists, Compatibility) must be removed
    expect(markdown.templateContent).not.toContain('preferences.markdown.lists.title')
    expect(markdown.templateContent).not.toContain('preferences.markdown.compatibility.title')
    // Diagrams group remains because plantumlServer is still active
    expect(markdown.templateContent).toContain('preferences.markdown.diagrams.title')
    expect(markdown.templateContent).toContain('preferences.markdown.diagrams.plantumlServer.title')
    expect(markdown.templateContent).not.toContain('preferences.markdown.diagrams.sequenceTheme.title')

    // tabSize stays visible and carries the i18n Source Code mode only note
    const tabNode = editor.nodes.find((n) => (n.props[':on-change'] ?? '').includes("'tabSize'"))
    expect(tabNode, 'tabSize control must stay visible').toBeDefined()
    expect(tabNode?.props[':notes']).toBe("t('preferences.editor.fileRepresentation.tabWidthNotes')")

    // Check en & zh-CN notes text clearly state Source Code mode only
    const enJson = readJson(resolve(localesDir, 'en.json')) as {
      preferences: { editor: { fileRepresentation: { tabWidthNotes?: string } } }
    }
    const zhJson = readJson(resolve(localesDir, 'zh-CN.json')) as {
      preferences: { editor: { fileRepresentation: { tabWidthNotes?: string } } }
    }
    expect(enJson.preferences.editor.fileRepresentation.tabWidthNotes ?? '').toMatch(/source code/i)
    expect(zhJson.preferences.editor.fileRepresentation.tabWidthNotes ?? '').toMatch(/仅源码模式生效/)
  })

  it('retains all 12 legacy keys in preference.json and schema.json for backward compatibility', () => {
    const staticPrefs = readJson(resolve(desktopRoot, 'static/preference.json'))
    const schema = readJson(resolve(desktopRoot, 'src/main/preferences/schema.json'))

    for (const key of [...HIDDEN_DEAD_PREFS, 'tabSize']) {
      expect(key in staticPrefs, `preference.json must retain ${key}`).toBe(true)
      expect(key in schema, `schema.json must retain ${key}`).toBe(true)
    }
  })

  it('documents tabSize as Source Code mode only and lists the 11 hidden legacy keys in EN/ZH preference docs', () => {
    const enDoc = readFileSync(resolve(repoRoot, 'packages/website/content/docs/end-user/PREFERENCES.md'), 'utf8')
    const zhDoc = readFileSync(resolve(repoRoot, 'packages/website/content/docs/zh-CN/preferences.md'), 'utf8')

    expect(enDoc).toMatch(/tabSize[\s\S]{0,160}Source Code mode only/i)
    expect(zhDoc).toMatch(/tabSize[\s\S]{0,160}仅源码模式生效/)

    for (const key of HIDDEN_DEAD_PREFS) {
      expect(enDoc, `PREFERENCES.md should document hidden compatibility key ${key}`).toContain(key)
      expect(zhDoc, `zh-CN/preferences.md should document hidden compatibility key ${key}`).toContain(key)
    }
  })
})
