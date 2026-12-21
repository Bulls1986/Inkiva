import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))
const desktopRoot = path.resolve(here, '../../..')

let mockUserDataDir = os.tmpdir()

vi.mock('electron', () => ({
  app: { getPath: () => mockUserDataDir },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  nativeTheme: { shouldUseDarkColors: false }
}))

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

vi.mock('electron-store', () => ({
  default: class FileBackedMockStore {
    private filePath: string
    private data: Record<string, unknown>

    constructor(opts: { name?: string; schema?: Record<string, { default?: unknown }> }) {
      const name = opts?.name ?? 'config'
      this.filePath = path.join(mockUserDataDir, `${name}.json`)
      if (fs.existsSync(this.filePath)) {
        this.data = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Record<string, unknown>
      } else {
        this.data = {}
      }
      if (opts?.schema) {
        for (const [key, def] of Object.entries(opts.schema)) {
          if (!Object.prototype.hasOwnProperty.call(this.data, key) && def && 'default' in def) {
            this.data[key] = def.default
          }
        }
      }
    }

    private persist() {
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8')
    }

    get store() {
      return { ...this.data }
    }

    set store(next: Record<string, unknown>) {
      this.data = { ...next }
      this.persist()
    }

    get(key: string) {
      return this.data[key]
    }

    set(key: string | Record<string, unknown>, value?: unknown) {
      if (typeof key === 'string') {
        this.data[key] = value
      } else {
        Object.assign(this.data, key)
      }
      this.persist()
    }
  }
}))

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('BL-017a / BL-017b preferences defaults, migration boundary, and design tokens', () => {
  it('sets footnote: true and wordCountExcludeFrontmatter: true for fresh installs without overwriting existing user preferences', async() => {
    const bundledPrefs = JSON.parse(
      fs.readFileSync(path.join(desktopRoot, 'static/preference.json'), 'utf8')
    ) as Record<string, unknown>
    expect(bundledPrefs.footnote).toBe(true)
    expect(bundledPrefs.wordCountExcludeFrontmatter).toBe(true)

    const schema = JSON.parse(
      fs.readFileSync(path.join(desktopRoot, 'src/main/preferences/schema.json'), 'utf8')
    ) as Record<string, { default?: unknown }>
    expect(schema.footnote?.default).toBe(true)
    expect(schema.wordCountExcludeFrontmatter?.default).toBe(true)

    const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-m2-pref-'))
    tempDirs.push(userDir)
    mockUserDataDir = userDir
    fs.writeFileSync(
      path.join(userDir, 'preferences.json'),
      JSON.stringify({ footnote: false, fontSize: 16 }),
      'utf8'
    )

    const { default: Preference } = await import('../../../src/main/preferences/index')
    const pref = new Preference({ preferencesPath: userDir })
    const all = pref.getAll() as unknown as Record<string, unknown>
    // Existing user preference must NOT be forced to true
    expect(all.footnote).toBe(false)
    // Newly introduced preference key gets its default true
    expect(all.wordCountExcludeFrontmatter).toBe(true)
  })

  it('defines --color-important, --color-important-text, and --color-important-soft across Light, Paper, and Dark themes', () => {
    const tokensCss = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/assets/styles/design-tokens.css'),
      'utf8'
    )
    expect(tokensCss).toContain('--color-important: #6B46C1')
    expect(tokensCss).toContain('--color-important-text: #5B35B2')
    expect(tokensCss).toContain('--color-important: #6445A8')
    expect(tokensCss).toContain('--color-important-text: #553896')
    expect(tokensCss).toContain('--color-important: #B899F0')
    expect(tokensCss).toContain('--color-important-text: #C9B2F6')
    expect(tokensCss).toContain('--color-important-soft:')
  })

  it('sourceCode.vue renumbers numeric footnotes with replaceRange (+renumberFootnotes) instead of setValue so CodeMirror undo history stays intact', () => {
    const sourceVue = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/components/editorWithTabs/sourceCode.vue'),
      'utf8'
    )
    const blockStart = sourceVue.indexOf('const handleRenumberFootnotes')
    const blockEnd = sourceVue.indexOf('interface ImageActionPayload')
    expect(blockStart).toBeGreaterThan(-1)
    expect(blockEnd).toBeGreaterThan(blockStart)
    const fnBody = sourceVue.slice(blockStart, blockEnd)
    expect(fnBody).not.toContain('.setValue(')
    expect(fnBody).toContain('replaceRange(')
    expect(fnBody).toContain("'+renumberFootnotes'")
  })

  it('adds :focus-visible outlines on callout and frontmatter interactive buttons and wires footnote tool', () => {
    const blockSyntaxCss = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/assets/styles/blockSyntax.css'),
      'utf8'
    )
    const floatToolsTs = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/editor/inkivayaFloatTools.ts'),
      'utf8'
    )
    expect(blockSyntaxCss).toContain('.mu-callout-toggle:focus-visible')
    expect(blockSyntaxCss).toContain('.mu-frontmatter-toggle:focus-visible')
    expect(floatToolsTs).toContain('mu-footnote-tool')
  })
})
