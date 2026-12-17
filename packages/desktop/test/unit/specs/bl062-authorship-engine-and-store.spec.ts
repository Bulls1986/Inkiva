import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const tempDirs: string[] = []

const makeTempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl062-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('BL-062 authorship engine & zero-pollution sidecar persistence', () => {
  it('splits, merges, shifts, reconciles, and summarizes human/paste/ai segments accurately', async() => {
    const {
      applyAttributionDiff,
      approveAllSegmentsAsHuman,
      computeAuthorshipSummary,
      reconcileAuthorshipWithMarkdown
    } = await import('../../../src/shared/authorship/authorshipEngine')

    // Start from empty doc with human typing 2 paragraphs
    const doc1 = '# Title\n\nHuman intro line.'
    let segments = applyAttributionDiff([], '', doc1, 'human', { now: 1000 })
    expect(segments).toHaveLength(1)
    expect(segments[0]).toMatchObject({ source: 'human', startLine: 1, endLine: 3 })

    // Insert AI block in the middle between line 2 and line 3
    const doc2 = '# Title\n\nAI generated paragraph one\nAI generated paragraph two\n\nHuman intro line.'
    segments = applyAttributionDiff(segments, doc1, doc2, 'ai', { now: 2000, note: 'ai-paste-clean' })

    expect(segments.map((s) => `${s.source}:${s.startLine}-${s.endLine}`)).toEqual([
      'human:1-2',
      'ai:3-4',
      'human:5-6'
    ])

    // Adjacent edit with same source ('human') on line 6 merges with trailing human segment
    const doc3 = `${doc2}\nHuman trailing line.`
    segments = applyAttributionDiff(segments, doc2, doc3, 'human', { now: 3000 })
    expect(segments.map((s) => `${s.source}:${s.startLine}-${s.endLine}`)).toEqual([
      'human:1-2',
      'ai:3-4',
      'human:5-7'
    ])

    // External paste appended shifts/adds paste segment
    const doc4 = `${doc3}\nExternal pasted spec line`
    segments = applyAttributionDiff(segments, doc3, doc4, 'paste', { now: 4000, note: 'clipboard-paste' })
    expect(segments.map((s) => `${s.source}:${s.startLine}-${s.endLine}`)).toEqual([
      'human:1-2',
      'ai:3-4',
      'human:5-7',
      'paste:8-8'
    ])

    const summary = computeAuthorshipSummary(doc4, segments)
    expect(summary.hasTrackedEdits).toBe(true)
    expect(summary.aiChars).toBeGreaterThan(0)
    expect(summary.pasteChars).toBeGreaterThan(0)
    expect(summary.humanChars).toBeGreaterThan(0)
    expect(summary.humanPct + summary.pastePct + summary.aiPct).toBe(100)

    // External file modification between sessions preserves matching hashes and marks new lines as paste
    const docReopened = '# Title\n\nAI generated paragraph one\nAI generated paragraph two\n\nHuman intro line.\nAgent added line\nExternal pasted spec line'
    const reconciled = reconcileAuthorshipWithMarkdown(segments, docReopened, 'paste', 5000)
    const aiSeg = reconciled.find((s) => s.source === 'ai')
    expect(aiSeg).toMatchObject({ startLine: 3, endLine: 4 })
    expect(reconciled.some((s) => s.source === 'paste' && s.startLine <= 7 && s.endLine >= 7)).toBe(true)

    // Approve all as human merges cleanly into human baseline
    const approved = approveAllSegmentsAsHuman(docReopened, 6000)
    expect(approved.map((s) => s.source)).toEqual(['human'])
    const approvedSummary = computeAuthorshipSummary(docReopened, approved)
    expect(approvedSummary.humanPct).toBe(100)
    expect(approvedSummary.aiChars).toBe(0)
    expect(approvedSummary.pasteChars).toBe(0)
  })

  it('persists exclusively in userData sidecar by default with zero .md pollution and supports opt-in companion & report export', async() => {
    const {
      buildProvenanceReport,
      createAuthorshipStore,
      isValidAuthorshipRecord
    } = await import('main_renderer/documentState/authorshipStore')
    const { createAtomicUserDataSidecarStore } = await import(
      'main_renderer/documentState/sidecarMetadataStore'
    )

    const userDataDir = makeTempDir()
    const docDir = makeTempDir()
    const mdPath = path.join(docDir, 'article.md')
    const originalMarkdown = '# Original\r\n\r\n untouched bytes <!-- preserve -->\r\n'
    fs.writeFileSync(mdPath, originalMarkdown, 'utf8')

    const sidecarPath = path.join(userDataDir, 'authorship-v1.json')
    const sidecar = createAtomicUserDataSidecarStore({
      filePath: sidecarPath,
      version: 1,
      maxEntries: 200,
      validateEntry: isValidAuthorshipRecord
    })
    const store = createAuthorshipStore({ store: sidecar, now: () => 123456 })

    const sampleSegments = [
      {
        id: 'seg-1',
        source: 'ai' as const,
        startLine: 3,
        endLine: 3,
        charCount: 30,
        lineHashes: ['abcd1234'],
        updatedAt: 123456,
        note: 'ai-paste-clean'
      }
    ]

    await store.save(mdPath, {
      segments: sampleSegments,
      companionEnabled: false
    })

    // Zero .md byte modification AND zero .inkiva-authorship.json pollution in docDir by default
    expect(fs.readFileSync(mdPath, 'utf8')).toBe(originalMarkdown)
    expect(fs.existsSync(path.join(docDir, '.inkiva-authorship.json'))).toBe(false)
    expect(fs.readdirSync(docDir)).toEqual(['article.md'])

    const loaded = await store.load(mdPath)
    expect(loaded?.segments).toHaveLength(1)
    expect(loaded?.segments[0]?.source).toBe('ai')

    // Explicit opt-in companion export writes .inkiva-authorship.json cleanly without touching .md
    await store.save(mdPath, {
      segments: sampleSegments,
      companionEnabled: true
    })
    const companionFile = path.join(docDir, '.inkiva-authorship.json')
    expect(fs.existsSync(companionFile)).toBe(true)
    expect(fs.readFileSync(mdPath, 'utf8')).toBe(originalMarkdown)

    // Export provenance summary report without modifying original .md
    const mdReport = buildProvenanceReport({
      filePath: mdPath,
      markdown: originalMarkdown,
      segments: sampleSegments,
      format: 'markdown',
      generatedAt: 1700000000000
    })
    expect(mdReport.format).toBe('markdown')
    expect(mdReport.content).toContain('article.md')
    expect(mdReport.content).toContain('AI')
    expect(fs.readFileSync(mdPath, 'utf8')).toBe(originalMarkdown)

    const jsonReport = buildProvenanceReport({
      filePath: mdPath,
      markdown: originalMarkdown,
      segments: sampleSegments,
      format: 'json',
      generatedAt: 1700000000000
    })
    const parsedJson = JSON.parse(jsonReport.content) as { summary: { aiChars: number } }
    expect(parsedJson.summary.aiChars).toBeGreaterThan(0)
  })

  it('isolates BL-075 encrypted paths from reading or writing authorship sidecars', async() => {
    const { createAuthorshipStore, isValidAuthorshipRecord } = await import(
      'main_renderer/documentState/authorshipStore'
    )
    const { createAtomicUserDataSidecarStore } = await import(
      'main_renderer/documentState/sidecarMetadataStore'
    )
    const { documentEncryptionSessions } = await import(
      'main_renderer/encryption/encryptionSessionStore'
    )

    const userDataDir = makeTempDir()
    const docDir = makeTempDir()
    const secretPath = path.join(docDir, 'secret.md')
    fs.writeFileSync(secretPath, 'INKIVA-ENC-v1\n', 'utf8')
    const resolvedSecretPath = fs.realpathSync(secretPath)
    documentEncryptionSessions.markEncryptedPath(resolvedSecretPath)

    try {
      const sidecar = createAtomicUserDataSidecarStore({
        filePath: path.join(userDataDir, 'authorship-v1.json'),
        version: 1,
        maxEntries: 200,
        validateEntry: isValidAuthorshipRecord
      })
      const store = createAuthorshipStore({ store: sidecar, now: () => 999 })
      const segments = [
        {
          id: 'enc-1',
          source: 'ai' as const,
          startLine: 1,
          endLine: 1,
          charCount: 10,
          lineHashes: ['hash'],
          updatedAt: 999
        }
      ]
      expect(await store.save(secretPath, { segments, companionEnabled: true })).toBeNull()
      expect(store.saveSync(secretPath, { segments, companionEnabled: true })).toBe(false)
      expect(await store.load(secretPath)).toBeNull()
      expect(fs.existsSync(path.join(docDir, '.inkiva-authorship.json'))).toBe(false)
    } finally {
      documentEncryptionSessions.unmarkEncryptedPath(resolvedSecretPath)
    }
  })
})
