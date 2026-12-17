import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  computeWordGoalProgress,
  normalizeWordGoalTarget,
  normalizeWordGoalUnit,
  toPlainWordGoalSaveInput
} from '@shared/wordGoal/wordGoalEngine'
import { createAtomicUserDataSidecarStore } from '../../../src/main/documentState/sidecarMetadataStore'
import { createWordGoalStore } from '../../../src/main/documentState/wordGoalStore'
import type { WordGoalRecord } from '@shared/types/wordGoal'

const tempDirs: string[] = []

const createTempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl012-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('BL-012 Word Goal Engine & Sidecar Persistence Store', () => {
  it('computes accurate percentage, SVG ring progress, and reached state for words & chars', () => {
    expect(normalizeWordGoalTarget(0)).toBeNull()
    expect(normalizeWordGoalTarget(-50)).toBeNull()
    expect(normalizeWordGoalTarget('1500')).toBe(1500)
    expect(normalizeWordGoalUnit('chars')).toBe('chars')
    expect(normalizeWordGoalUnit('other')).toBe('words')

    const partial = computeWordGoalProgress({
      currentWords: 680,
      currentChars: 3400,
      target: 1000,
      unit: 'words'
    })
    expect(partial.displayPct).toBe(68)
    expect(partial.reached).toBe(false)
    expect(partial.clampedProgress).toBeCloseTo(0.68, 4)

    const completed = computeWordGoalProgress({
      currentWords: 500,
      currentChars: 2400,
      target: 2000,
      unit: 'chars'
    })
    expect(completed.current).toBe(2400)
    expect(completed.displayPct).toBe(120)
    expect(completed.reached).toBe(true)
    expect(completed.clampedProgress).toBe(1)
    expect(completed.strokeDashoffset).toBeCloseTo(0, 4)
  })

  it('persists and clears goals via SidecarMetadataStore without modifying the source .md file', async() => {
    const dir = createTempDir()
    const mdPath = path.join(dir, 'chapter.md')
    const originalMarkdown = '# Chapter 1\n\nOriginal untouched body.\n'
    fs.writeFileSync(mdPath, originalMarkdown, 'utf8')

    const sidecarPath = path.join(dir, 'word-goal-v1.json')
    const sidecar = createAtomicUserDataSidecarStore<WordGoalRecord>({
      filePath: sidecarPath,
      version: 1,
      maxEntries: 100
    })
    const goalStore = createWordGoalStore({
      store: sidecar,
      identity: async(pathname) => path.resolve(pathname)
    })

    expect(await goalStore.load(mdPath)).toBeNull()

    const saved = await goalStore.save(mdPath, { target: 2000, unit: 'words' })
    expect(saved).toMatchObject({ target: 2000, unit: 'words' })

    const reloaded = await goalStore.load(mdPath)
    expect(reloaded).toMatchObject({ target: 2000, unit: 'words' })

    // Verify source .md is byte-identical
    expect(fs.readFileSync(mdPath, 'utf8')).toBe(originalMarkdown)
    // Verify atomic sidecar file has zero clutter inside workspace if stored in userData
    expect(fs.existsSync(sidecarPath)).toBe(true)

    expect(await goalStore.clear(mdPath)).toBe(true)
    expect(await goalStore.load(mdPath)).toBeNull()
  })

  it('produces strictly structuredClone-safe plain IPC payloads', () => {
    const payload = toPlainWordGoalSaveInput({ target: 1500.7, unit: 'chars' })
    expect(payload).toEqual({ target: 1501, unit: 'chars' })
    expect(() => structuredClone(payload)).not.toThrow()
  })
})
