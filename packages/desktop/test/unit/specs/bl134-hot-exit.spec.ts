import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import staticPreferences from '../../../static/preference.json'
import preferenceSchema from '../../../src/main/preferences/schema.json'
import enLocale from '../../../static/locales/en.json'
import zhLocale from '../../../static/locales/zh-CN.json'
import { usePreferencesStore } from '@/store/preferences'
import { useEditorStore } from '@/store/editor'
import {
  deriveScratchDraftFilename,
  validateScratchDirectory,
  writeScratchDraftFile,
  flushHotExitUntitledDrafts
} from '../../../src/main/session/hotExitScratch'
import { formatEncryptedEnvelope } from '@shared/encryption/documentEncryptionFormat'

const defaultEntries = preferenceSchema as Record<string, { default?: unknown }>

describe('BL-134: Hot Exit preferences & i18n defaults', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('defaults hotExitEnabled to false and hotExitScratchDirectory to empty string across all sources', () => {
    const prefs = usePreferencesStore()
    expect(staticPreferences.hotExitEnabled).toBe(false)
    expect(defaultEntries.hotExitEnabled?.default).toBe(false)
    expect(prefs.hotExitEnabled).toBe(false)

    expect(staticPreferences.hotExitScratchDirectory).toBe('')
    expect(defaultEntries.hotExitScratchDirectory?.default).toBe('')
    expect(prefs.hotExitScratchDirectory).toBe('')
  })

  it('ships complete en and zh-CN copy for Hot Exit without missing keys', () => {
    const enAutoSave = enLocale.preferences.general.autoSave as Record<string, string>
    const zhAutoSave = zhLocale.preferences.general.autoSave as Record<string, string>
    for (const key of [
      'hotExitEnabled',
      'hotExitEnabledNotes',
      'hotExitScratchDirectory',
      'hotExitScratchDirectoryNotes',
      'hotExitScratchChoose',
      'hotExitScratchClear',
      'hotExitScratchUnset',
      'hotExitScratchNotWritable'
    ]) {
      expect(enAutoSave[key], `en.${key}`).toBeTruthy()
      expect(zhAutoSave[key], `zh-CN.${key}`).toBeTruthy()
    }
  })
})

describe('BL-134: hotExitScratch safe filename, validation & anti-overwrite rules', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-hot-exit-'))
  })

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true })
  })

  it('derives timestamped .md filename from first heading and neutralizes traversal/reserved chars', () => {
    const fixed = new Date(2026, 11, 24, 9, 5, 3)
    const name1 = deriveScratchDraftFilename('# ../../Secret: Plan?*\nBody', 'Untitled-1', fixed)
    expect(name1).toMatch(/^20261224-090503-.+\.md$/)
    expect(name1).not.toContain('..')
    expect(name1).not.toContain('/')
    expect(name1).not.toContain('\\')
    expect(path.basename(name1)).toBe(name1)

    const reserved = deriveScratchDraftFilename('# CON\nBody', 'Untitled-2', fixed)
    expect(reserved).toBe('20261224-090503-draft-CON.md')

    const fallback = deriveScratchDraftFilename('   \n   ', 'Untitled-3', fixed)
    expect(fallback).toBe('20261224-090503-Untitled-3.md')
  })

  it('validates directory existence, absoluteness, and type', async() => {
    expect((await validateScratchDirectory('')).ok).toBe(false)
    expect((await validateScratchDirectory('./relative')).ok).toBe(false)
    expect((await validateScratchDirectory(path.join(tempDir, 'missing'))).ok).toBe(false)

    const filePath = path.join(tempDir, 'not-a-dir.md')
    fs.writeFileSync(filePath, 'hi', 'utf8')
    expect((await validateScratchDirectory(filePath)).ok).toBe(false)

    const ok = await validateScratchDirectory(tempDir)
    expect(ok.ok).toBe(true)
  })

  it('writes standard .md files without overwriting existing files', async() => {
    const fixed = new Date(2026, 11, 24, 11, 20, 30)
    const first = await writeScratchDraftFile(
      tempDir,
      { id: 't1', filename: 'Untitled-1', pathname: '', markdown: '# Quick Note\nHello' },
      { now: fixed }
    )
    const second = await writeScratchDraftFile(
      tempDir,
      { id: 't2', filename: 'Untitled-2', pathname: '', markdown: '# Quick Note\nSecond' },
      { now: fixed }
    )
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    if (first.ok && second.ok) {
      expect(first.pathname).not.toBe(second.pathname)
      expect(fs.readFileSync(first.pathname, 'utf8')).toBe('# Quick Note\nHello')
      expect(fs.readFileSync(second.pathname, 'utf8')).toBe('# Quick Note\nSecond')
    }
  })

  it('refuses to write encrypted, locked, or envelope-encrypted drafts in plaintext', async() => {
    const envelope = formatEncryptedEnvelope({
      salt: Buffer.alloc(16, 1),
      iv: Buffer.alloc(12, 2),
      tag: Buffer.alloc(16, 3),
      ciphertext: Buffer.from('secret-bytes')
    })
    const res = await flushHotExitUntitledDrafts(tempDir, [
      { id: 'enc1', filename: 'Untitled-1', pathname: '', markdown: '# Secret', isEncrypted: true },
      { id: 'lock1', filename: 'Untitled-2', pathname: '', markdown: '# Locked', isLocked: true },
      { id: 'env1', filename: 'Untitled-3', pathname: '', markdown: envelope },
      { id: 'empty1', filename: 'Untitled-4', pathname: '', markdown: '   \n' },
      { id: 'disk1', filename: 'a.md', pathname: path.join(tempDir, 'a.md'), markdown: '# Saved' }
    ])
    expect(res.saved).toHaveLength(0)
    expect(res.skipped).toHaveLength(5)
    expect(fs.readdirSync(tempDir)).toHaveLength(0)
  })
})

describe('BL-134: editor store Hot Exit close flow', () => {
  const listeners = new Map<string, (...args: unknown[]) => unknown>()
  const send = vi.fn()
  const invoke = vi.fn()

  beforeEach(() => {
    setActivePinia(createPinia())
    listeners.clear()
    send.mockReset()
    invoke.mockReset()
    ;(globalThis as unknown as { window: unknown }).window = {
      electron: {
        ipcRenderer: {
          on: vi.fn((channel: string, cb: (...args: unknown[]) => unknown) => {
            listeners.set(channel, cb)
            return () => listeners.delete(channel)
          }),
          send,
          invoke
        }
      },
      path: {
        dirname: (p: string) => path.dirname(p)
      },
      fileUtils: {
        isSamePathSync: (a: string, b: string) => a === b
      }
    }
  })

  it('keeps traditional close-window-confirm dialog when hotExitEnabled is false', async() => {
    const prefs = usePreferencesStore()
    prefs.hotExitEnabled = false
    const editor = useEditorStore()
    editor.tabs = [
      {
        id: 'tab-1',
        filename: 'Untitled-1',
        pathname: '',
        markdown: 'hello stdin draft',
        isSaved: false
      } as never
    ]
    editor.LISTEN_FOR_CLOSE()
    listeners.get('mt::ask-for-close')?.()
    await Promise.resolve()

    expect(send).toHaveBeenCalledWith('mt::close-window-confirm', expect.any(Array))
    expect(send).not.toHaveBeenCalledWith('mt::close-window')
  })

  it('closes silently and persists recovery buffer when hotExitEnabled is true (default cache-only)', async() => {
    invoke.mockImplementation((channel: string) => {
      if (channel === 'update-buffer-state') return Promise.resolve(true)
      return Promise.resolve(undefined)
    })
    const prefs = usePreferencesStore()
    prefs.hotExitEnabled = true
    prefs.hotExitScratchDirectory = ''

    const editor = useEditorStore()
    editor.tabs = [
      {
        id: 'tab-1',
        filename: 'Untitled-1',
        pathname: '',
        markdown: 'stdin draft from BL-042',
        isSaved: false
      } as never,
      {
        id: 'tab-2',
        filename: 'note.md',
        pathname: '/tmp/project/note.md',
        markdown: '# Dirty project file',
        isSaved: false
      } as never
    ]
    editor.LISTEN_FOR_CLOSE()
    listeners.get('mt::ask-for-close')?.()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(send).not.toHaveBeenCalledWith('mt::close-window-confirm', expect.anything())
    expect(invoke).not.toHaveBeenCalledWith('mt::hot-exit-flush-untitled-drafts', expect.anything())
    expect(invoke).toHaveBeenCalledWith('update-buffer-state', expect.any(Object))
    expect(send).toHaveBeenCalledWith('mt::close-window')
  })

  it('flushes only non-encrypted untitled drafts to scratch dir when configured, then saves buffer and closes', async() => {
    invoke.mockImplementation((channel: string, payload?: { drafts?: Array<{ id: string }> }) => {
      if (channel === 'mt::hot-exit-flush-untitled-drafts') {
        expect(payload?.drafts?.map((d) => d.id)).toEqual(['tab-draft'])
        return Promise.resolve({
          saved: [
            {
              id: 'tab-draft',
              pathname: '/tmp/scratch/20261224-110000-idea.md',
              filename: '20261224-110000-idea.md'
            }
          ],
          skipped: [],
          errors: []
        })
      }
      if (channel === 'update-buffer-state') return Promise.resolve(true)
      return Promise.resolve(undefined)
    })

    const prefs = usePreferencesStore()
    prefs.hotExitEnabled = true
    prefs.hotExitScratchDirectory = '/tmp/scratch'

    const editor = useEditorStore()
    editor.tabs = [
      {
        id: 'tab-draft',
        filename: 'Untitled-1',
        pathname: '',
        markdown: '# Idea\ncontent',
        isSaved: false
      } as never,
      {
        id: 'tab-enc',
        filename: 'Untitled-2',
        pathname: '',
        markdown: '# Secret',
        isSaved: false,
        isEncrypted: true
      } as never,
      {
        id: 'tab-disk',
        filename: 'doc.md',
        pathname: '/tmp/project/doc.md',
        markdown: '# Edited disk file',
        isSaved: false
      } as never
    ]
    editor.LISTEN_FOR_CLOSE()
    listeners.get('mt::ask-for-close')?.()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(invoke).toHaveBeenCalledWith('mt::hot-exit-flush-untitled-drafts', expect.any(Object))
    expect(editor.tabs[0].pathname).toBe('/tmp/scratch/20261224-110000-idea.md')
    expect(editor.tabs[0].isSaved).toBe(true)
    expect(editor.tabs[2].isSaved).toBe(false)
    expect(send).toHaveBeenCalledWith('mt::close-window')
  })

  it('falls back to close-window-confirm if recovery cache persistence fails during Hot Exit', async() => {
    invoke.mockImplementation((channel: string) => {
      if (channel === 'update-buffer-state') return Promise.resolve(false)
      return Promise.resolve(undefined)
    })
    const prefs = usePreferencesStore()
    prefs.hotExitEnabled = true
    const editor = useEditorStore()
    editor.tabs = [
      {
        id: 'tab-1',
        filename: 'Untitled-1',
        pathname: '',
        markdown: 'must not lose this',
        isSaved: false
      } as never
    ]
    editor.LISTEN_FOR_CLOSE()
    listeners.get('mt::ask-for-close')?.()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(send).toHaveBeenCalledWith('mt::close-window-confirm', expect.any(Array))
    expect(send).not.toHaveBeenCalledWith('mt::close-window')
  })
})
