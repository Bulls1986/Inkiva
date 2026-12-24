import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { encryptDocumentEnvelope } from '../../../src/main/encryption/documentEncryption'
import { documentEncryptionSessions } from '../../../src/main/encryption/encryptionSessionStore'
import {
  executeBatchRefactor,
  rollbackBatchRefactor
} from '../../../src/main/workspaceExt/batchRefactorService'
import { toPlainBatchRefactorRequest } from '../../../src/shared/types/workspaceExt'

const tempDirs: string[] = []
const makeTempDir = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

beforeEach(() => {
  documentEncryptionSessions.clearAll()
})

afterEach(() => {
  documentEncryptionSessions.clearAll()
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('BL-138 Notion export repair preset and atomic rename rollback', () => {
  it('strips 32-char hex ID suffixes with collision disambiguation, rewrites relative links, fixes %25 double-encoded local links only, audits/repairs broken images, and rolls back completely', async() => {
    const ws = makeTempDir('inkiva-bl138-ws-')
    const snapDir = makeTempDir('inkiva-bl138-snap-')
    const outsideDir = makeTempDir('inkiva-bl138-out-')

    const idA = '0123456789abcdef0123456789abcdef'
    const idB = 'fedcba9876543210fedcba9876543210'
    const idC = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const idD = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'

    const subDir = path.join(ws, `Project Docs ${idA}`)
    const assetsDir = path.join(subDir, 'assets')
    fs.mkdirSync(assetsDir, { recursive: true })
    fs.mkdirSync(path.join(ws, 'ignored-dir'), { recursive: true })
    fs.writeFileSync(path.join(ws, '.inkivaignore'), 'ignored-dir/\n', 'utf8')

    // Two notes whose stripped names collide
    const subNote1 = path.join(subDir, `Roadmap ${idB}.md`)
    const subNote2 = path.join(subDir, `Roadmap ${idC}.md`)
    const rootNote = path.join(ws, `Index ${idD}.md`)
    const doubleEncTarget = path.join(ws, 'My Page.md')
    const imgFile = path.join(assetsDir, 'cover.png')
    const encNote = path.join(ws, `Secret ${'cccccccccccccccccccccccccccccccc'}.md`)
    const ignoredNote = path.join(ws, 'ignored-dir', `Skip ${idD}.md`)
    const outsideFile = path.join(outsideDir, `Escape ${idD}.md`)

    const { envelope } = await encryptDocumentEnvelope('# Encrypted', 'pw-bl138')

    fs.writeFileSync(imgFile, Buffer.from('png-bytes'))
    fs.writeFileSync(doubleEncTarget, '# My Page\n', 'utf8')
    fs.writeFileSync(subNote1, '# Roadmap 1\n\n![cover](./assets/cover.png)\n', 'utf8')
    fs.writeFileSync(subNote2, '# Roadmap 2\n', 'utf8')
    const originalRootContent = [
      '# Index',
      `- [R1](./Project%20Docs%20${idA}/Roadmap%20${idB}.md)`,
      `- [R2](./Project%20Docs%20${idA}/Roadmap%20${idC}.md)`,
      '- [DoubleValid](./My%2520Page.md)',
      '- [DoubleMissing](./Does%2520Not%2520Exist.md)',
      '- [External](https://example.com/path%2520keep)',
      '- ![BrokenImg](./wrong/path/cover.png)',
      '- ![MissingImg](./wrong/missing-forever.png)',
      '```md',
      '- [CodeFence](./My%2520Page.md)',
      '```',
      ''
    ].join('\n')
    fs.writeFileSync(rootNote, originalRootContent, 'utf8')
    fs.writeFileSync(encNote, envelope, 'utf8')
    fs.writeFileSync(ignoredNote, '# Ignored\n', 'utf8')
    fs.writeFileSync(outsideFile, '# Outside\n', 'utf8')
    fs.symlinkSync(outsideFile, path.join(ws, `Symlink ${idA}.md`))

    // Snapshot failure MUST abort before any rename or content write
    const aborted = await executeBatchRefactor({
      workspaceRoot: ws,
      snapshotBaseDir: snapDir,
      rules: [
        { kind: 'notion-strip-hex-id' },
        { kind: 'fix-double-encoded-links' },
        { kind: 'repair-broken-image-links' }
      ],
      createSnapshotHook: async() => {
        throw new Error('Disk full')
      }
    })
    expect(aborted.ok).toBe(false)
    expect(aborted.errorCode).toBe('SNAPSHOT_FAILED')
    expect(fs.existsSync(rootNote)).toBe(true)
    expect(fs.existsSync(subDir)).toBe(true)
    expect(fs.readFileSync(rootNote, 'utf8')).toBe(originalRootContent)

    // Execute Notion repair preset
    const exec = await executeBatchRefactor({
      workspaceRoot: ws,
      snapshotBaseDir: snapDir,
      rules: [
        { kind: 'notion-strip-hex-id' },
        { kind: 'fix-double-encoded-links' },
        { kind: 'repair-broken-image-links' }
      ]
    })
    expect(exec.ok).toBe(true)
    expect(exec.snapshotId).toBeTruthy()
    expect(exec.skippedEncryption).toContain(fs.realpathSync(encNote))
    // Encrypted, ignored, and symlink targets stay untouched
    expect(fs.existsSync(encNote)).toBe(true)
    expect(fs.existsSync(ignoredNote)).toBe(true)
    expect(fs.existsSync(outsideFile)).toBe(true)

    const cleanDir = path.join(ws, 'Project Docs')
    const cleanRoot = path.join(ws, 'Index.md')
    expect(fs.existsSync(cleanDir)).toBe(true)
    expect(fs.existsSync(cleanRoot)).toBe(true)
    expect(fs.existsSync(path.join(cleanDir, 'Roadmap.md'))).toBe(true)
    expect(fs.existsSync(path.join(cleanDir, 'Roadmap (2).md'))).toBe(true)

    const updatedRoot = fs.readFileSync(cleanRoot, 'utf8')
    expect(updatedRoot).toContain('(./Project%20Docs/Roadmap.md)')
    expect(updatedRoot).toContain('(./Project%20Docs/Roadmap%20(2).md)')
    expect(updatedRoot).toContain('(./My%20Page.md)')
    expect(updatedRoot).toContain('(./Does%2520Not%2520Exist.md)')
    expect(updatedRoot).toContain('(https://example.com/path%2520keep)')
    expect(updatedRoot).toContain('(./Project%20Docs/assets/cover.png)')
    expect(updatedRoot).toContain('(./wrong/missing-forever.png)')
    expect(updatedRoot).toContain('[CodeFence](./My%2520Page.md)')
    expect(exec.brokenImageLinks?.some((item) => item.destination.includes('missing-forever.png'))).toBe(true)

    // Rollback restores both renames (dirs + files) and exact preimage contents
    const rb = await rollbackBatchRefactor({
      workspaceRoot: ws,
      snapshotBaseDir: snapDir,
      snapshotId: exec.snapshotId!
    })
    expect(rb.ok).toBe(true)
    expect(fs.existsSync(subDir)).toBe(true)
    expect(fs.existsSync(subNote1)).toBe(true)
    expect(fs.existsSync(subNote2)).toBe(true)
    expect(fs.existsSync(rootNote)).toBe(true)
    expect(fs.readFileSync(rootNote, 'utf8')).toBe(originalRootContent)
  })

  it('sanitizes new Notion rule kinds cleanly in toPlainBatchRefactorRequest and keeps UI/i18n contracts', () => {
    const plain = toPlainBatchRefactorRequest({
      rules: [
        { kind: 'notion-strip-hex-id' },
        { kind: 'fix-double-encoded-links' },
        { kind: 'repair-broken-image-links' }
      ]
    })
    expect(plain.rules).toEqual([
      { kind: 'notion-strip-hex-id' },
      { kind: 'fix-double-encoded-links' },
      { kind: 'repair-broken-image-links' }
    ])
    expect(() => structuredClone(plain)).not.toThrow()

    const dialogSrc = fs.readFileSync(
      path.resolve(
        __dirname,
        '../../../src/renderer/src/components/viewMorph/BatchRefactorDialog.vue'
      ),
      'utf8'
    )
    expect(dialogSrc).toContain('data-testid="batch-refactor-preset-bar"')
    expect(dialogSrc).toContain('data-testid="preset-chip-notion"')
    expect(dialogSrc).toContain('tabular-nums')
    expect(dialogSrc).not.toMatch(/[\u4e00-\u9fff]/)
    expect(dialogSrc).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)

    const importSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/components/import/index.vue'),
      'utf8'
    )
    expect(importSrc).toContain('data-testid="import-clean-notion"')
    expect(importSrc).toContain('openBatchRefactor')
  })
})
