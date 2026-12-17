import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() }
}))
vi.mock('ced', () => ({ default: vi.fn(() => 'UTF-8') }))

const { loadMarkdownFile, writeMarkdownFile } = await import('main_renderer/filesystem/markdown')
const { writeFile } = await import('main_renderer/filesystem')
const { classifySaveError, createSaveFailureError } = await import('main_renderer/filesystem/saveError')

const isPOSIX = process.platform !== 'win32'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl058-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    // Restore fixture permissions before removal so read-only dirs/files can
    // be deleted; these chmod calls only ever touch os.tmpdir() fixtures.
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        try {
          fs.chmodSync(path.join(dir, entry.name), entry.isDirectory() ? 0o755 : 0o644)
        } catch {
          // best effort
        }
      }
      fs.chmodSync(dir, 0o755)
    } catch {
      // best effort
    }
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('BL-058 loadMarkdownFile read-only probe', () => {
  it('reports a writable file as not read-only', async() => {
    const dir = makeTempDir()
    const filePath = path.join(dir, 'writable.md')
    fs.writeFileSync(filePath, '# Hello\n')

    const loaded = await loadMarkdownFile(filePath, 'lf', true, 0, true)

    expect(loaded.markdown).toBe('# Hello\n')
    expect(loaded.isFileReadOnly).toBe(false)
    expect(loaded.readOnlySource).toBe('none')
    expect(loaded.readOnlyReason).toBeUndefined()
  })

  it.skipIf(!isPOSIX)('flags a chmod-444 file as fs-readonly while still loading content', async() => {
    const dir = makeTempDir()
    const filePath = path.join(dir, 'locked.md')
    fs.writeFileSync(filePath, '# Locked\n')
    fs.chmodSync(filePath, 0o444)
    try {
      const loaded = await loadMarkdownFile(filePath, 'lf', true, 0, true)

      expect(loaded.markdown).toBe('# Locked\n')
      expect(loaded.isFileReadOnly).toBe(true)
      expect(loaded.readOnlySource).toBe('os-readonly')
      expect(loaded.readOnlyReason).toBe('fs-readonly')
    } finally {
      fs.chmodSync(filePath, 0o644)
    }
  })

  it.skipIf(!isPOSIX)('flags a writable file inside a read-only directory as dir-readonly', async() => {
    const dir = makeTempDir()
    const filePath = path.join(dir, 'in-ro-dir.md')
    fs.writeFileSync(filePath, '# In ro dir\n')
    fs.chmodSync(dir, 0o555)
    try {
      const loaded = await loadMarkdownFile(filePath, 'lf', true, 0, true)

      expect(loaded.markdown).toBe('# In ro dir\n')
      expect(loaded.isFileReadOnly).toBe(true)
      expect(loaded.readOnlySource).toBe('os-readonly')
      expect(loaded.readOnlyReason).toBe('dir-readonly')
    } finally {
      fs.chmodSync(dir, 0o755)
    }
  })

  it.skipIf(!isPOSIX)('prefers fs-readonly when both file and parent directory are read-only', async() => {
    const dir = makeTempDir()
    const filePath = path.join(dir, 'both-ro.md')
    fs.writeFileSync(filePath, '# Both ro\n')
    fs.chmodSync(filePath, 0o444)
    fs.chmodSync(dir, 0o555)
    try {
      const loaded = await loadMarkdownFile(filePath, 'lf', true, 0, true)

      expect(loaded.isFileReadOnly).toBe(true)
      expect(loaded.readOnlyReason).toBe('fs-readonly')
    } finally {
      fs.chmodSync(filePath, 0o644)
      fs.chmodSync(dir, 0o755)
    }
  })
})

describe('BL-058 writeFile read-only guard', () => {
  it.skipIf(!isPOSIX)('refuses to overwrite a chmod-444 file under a writable directory', async() => {
    const dir = makeTempDir()
    const filePath = path.join(dir, 'target.md')
    fs.writeFileSync(filePath, 'original\n')
    fs.chmodSync(filePath, 0o444)
    try {
      await expect(writeFile(filePath, 'replaced\n', '.md')).rejects.toMatchObject({
        code: 'EACCES'
      })

      // Original content must survive untouched...
      expect(fs.readFileSync(filePath, 'utf-8')).toBe('original\n')
      // ...and the guard must reject before any atomic-write temp file exists.
      expect(fs.readdirSync(dir)).toEqual(['target.md'])
    } finally {
      fs.chmodSync(filePath, 0o644)
    }
  })

  it('creates a new file when the target does not exist', async() => {
    const dir = makeTempDir()
    const filePath = path.join(dir, 'new-file.md')

    await writeFile(filePath, 'fresh\n', '.md')

    expect(fs.readFileSync(filePath, 'utf-8')).toBe('fresh\n')
  })

  it('overwrites an existing writable file without regression', async() => {
    const dir = makeTempDir()
    const filePath = path.join(dir, 'existing.md')
    fs.writeFileSync(filePath, 'old\n')

    await writeFile(filePath, 'new\n', '.md')

    expect(fs.readFileSync(filePath, 'utf-8')).toBe('new\n')
  })

  it.skipIf(!isPOSIX)('writeMarkdownFile also rejects a read-only target with EACCES', async() => {
    const dir = makeTempDir()
    const filePath = path.join(dir, 'md-locked.md')
    fs.writeFileSync(filePath, 'original\n')
    fs.chmodSync(filePath, 0o444)
    try {
      await expect(
        writeMarkdownFile(filePath, 'replaced\n', {
          adjustLineEndingOnSave: true,
          lineEnding: 'lf',
          encoding: { encoding: 'utf-8', isBom: false }
        })
      ).rejects.toMatchObject({ code: 'EACCES' })

      expect(fs.readFileSync(filePath, 'utf-8')).toBe('original\n')
    } finally {
      fs.chmodSync(filePath, 0o644)
    }
  })
})

describe('BL-058 classifySaveError', () => {
  const errnoError = (code: string, message = 'boom'): NodeJS.ErrnoException => {
    const err = new Error(message) as NodeJS.ErrnoException
    err.code = code
    return err
  }

  it.each(['EACCES', 'EPERM', 'EROFS', 'EBUSY', 'ENOSPC'] as const)(
    'maps %s to the same structured code with a sanitized summary',
    (code) => {
      const detail = classifySaveError(errnoError(code, `write ${os.tmpdir()}/secret.md denied`))

      expect(detail.code).toBe(code)
      expect(detail.summary.length).toBeGreaterThan(0)
      // Sanitized: never echo raw error text or filesystem paths.
      expect(detail.summary).not.toContain(os.tmpdir())
      expect(detail.summary).not.toContain('secret.md')
    }
  )

  it('falls back to UNKNOWN for unknown error shapes', () => {
    expect(classifySaveError(new Error('boom')).code).toBe('UNKNOWN')
    expect(classifySaveError('oops').code).toBe('UNKNOWN')
    expect(classifySaveError(null).code).toBe('UNKNOWN')
    expect(classifySaveError(undefined).code).toBe('UNKNOWN')
    expect(classifySaveError(errnoError('EILSEQ')).code).toBe('UNKNOWN')
  })

  it('createSaveFailureError produces a classifiable structured error', () => {
    const err = createSaveFailureError('EACCES')

    expect(err.code).toBe('EACCES')
    expect(err.message.length).toBeGreaterThan(0)
    expect(classifySaveError(err).code).toBe('EACCES')
  })
})
