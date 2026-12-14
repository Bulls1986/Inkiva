import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  loadBundleBudgets,
  verifyInstallerBudgets,
  verifyRendererBudgets
} from './verifyBundleBudgets.js'

const MIB = 1024 * 1024
const repoRoot = fileURLToPath(new URL('../', import.meta.url))
const budgetsPath = path.join(repoRoot, 'scripts', 'bundle-budgets.json')

const writeSparseFile = (filePath: string, sizeBytes: number): void => {
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, '')
  truncateSync(filePath, sizeBytes)
}

test('bundle-budgets.json defines v0.13.0 baseline renderer and installer limits', () => {
  const budgets = loadBundleBudgets(budgetsPath)
  assert.equal(budgets.renderer.totalMaxMiB, 21.0)
  assert.equal(budgets.renderer.appEntryMaxMiB, 3.8)
  assert.equal(budgets.renderer.chunkMaxMiB, 1.6)
  assert.equal(budgets.installers['mac-arm64-dmg']?.maxMiB, 118)
  assert.equal(budgets.installers['mac-arm64-zip']?.maxMiB, 125)
  assert.equal(budgets.installers['mac-x64-dmg']?.maxMiB, 122)
  assert.equal(budgets.installers['mac-x64-zip']?.maxMiB, 130)
  assert.equal(budgets.installers['win-x64-setup']?.maxMiB, 122)
  assert.equal(budgets.installers['win-x64-zip']?.maxMiB, 152)
})

test('verifyRendererBudgets passes within budget and fails on total, appEntry, or chunk overflow', () => {
  const budgets = loadBundleBudgets(budgetsPath)
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'inkiva-bundle-renderer-'))
  try {
    const rendererDir = path.join(tempDir, 'renderer')
    writeSparseFile(path.join(rendererDir, 'index.html'), 4096)
    writeSparseFile(path.join(rendererDir, 'assets', 'appEntry-abc123.js'), Math.floor(3.5 * MIB))
    writeSparseFile(path.join(rendererDir, 'assets', 'vendor-111.js'), Math.floor(1.4 * MIB))
    writeSparseFile(path.join(rendererDir, 'assets', 'worker-222.mjs'), Math.floor(0.5 * MIB))

    const ok = verifyRendererBudgets(rendererDir, budgets)
    assert.equal(ok.passed, true)
    assert.deepEqual(ok.violations, [])

    // Oversized non-entry chunk (> 1.60 MiB)
    writeSparseFile(path.join(rendererDir, 'assets', 'huge-chunk.mjs'), Math.floor(1.7 * MIB))
    const chunkFail = verifyRendererBudgets(rendererDir, budgets)
    assert.equal(chunkFail.passed, false)
    assert.match(chunkFail.violations.join('\n'), /huge-chunk\.mjs/)
    rmSync(path.join(rendererDir, 'assets', 'huge-chunk.mjs'))

    // Oversized appEntry (> 3.80 MiB)
    writeSparseFile(path.join(rendererDir, 'assets', 'appEntry-abc123.js'), Math.floor(3.9 * MIB))
    const entryFail = verifyRendererBudgets(rendererDir, budgets)
    assert.equal(entryFail.passed, false)
    assert.match(entryFail.violations.join('\n'), /appEntry-abc123\.js/)
    writeSparseFile(path.join(rendererDir, 'assets', 'appEntry-abc123.js'), Math.floor(3.5 * MIB))

    // Oversized total out/renderer (> 21.0 MiB)
    writeSparseFile(path.join(rendererDir, 'assets', 'fonts-pack.woff2'), Math.floor(17.0 * MIB))
    const totalFail = verifyRendererBudgets(rendererDir, budgets)
    assert.equal(totalFail.passed, false)
    assert.match(totalFail.violations.join('\n'), /out\/renderer/)
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
})

test('verifyInstallerBudgets passes within budget and fails on missing or oversized installers', () => {
  const budgets = loadBundleBudgets(budgetsPath)
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'inkiva-bundle-installers-'))
  try {
    const version = '0.13.0'
    writeSparseFile(path.join(tempDir, `inkiva-mac-arm64-${version}.dmg`), 111 * MIB)
    writeSparseFile(path.join(tempDir, `inkiva-mac-arm64-${version}.zip`), 118 * MIB)
    writeSparseFile(path.join(tempDir, `inkiva-mac-x64-${version}.dmg`), 115 * MIB)
    writeSparseFile(path.join(tempDir, `inkiva-mac-x64-${version}.zip`), 120 * MIB)
    writeSparseFile(path.join(tempDir, `inkiva-win-x64-${version}-setup.exe`), 115 * MIB)
    writeSparseFile(path.join(tempDir, `inkiva-win-x64-${version}.zip`), 144 * MIB)

    const ok = verifyInstallerBudgets(tempDir, budgets)
    assert.equal(ok.passed, true)
    assert.deepEqual(ok.violations, [])

    // Oversized win-x64-setup (> 122 MiB)
    writeSparseFile(path.join(tempDir, `inkiva-win-x64-${version}-setup.exe`), 123 * MIB)
    const sizeFail = verifyInstallerBudgets(tempDir, budgets)
    assert.equal(sizeFail.passed, false)
    assert.match(sizeFail.violations.join('\n'), /win-x64-setup/)

    // Missing artifact fails closed
    rmSync(path.join(tempDir, `inkiva-mac-arm64-${version}.dmg`))
    const missingFail = verifyInstallerBudgets(tempDir, budgets)
    assert.equal(missingFail.passed, false)
    assert.match(missingFail.violations.join('\n'), /mac-arm64-dmg/)
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
})

test('verifyBundleBudgets CLI exits non-zero on violation and zero when passing', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'inkiva-bundle-cli-'))
  try {
    const rendererDir = path.join(tempDir, 'renderer')
    writeSparseFile(path.join(rendererDir, 'assets', 'appEntry-cli.js'), 1024)
    const passRun = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/verifyBundleBudgets.ts', '--mode', 'renderer', '--dir', rendererDir],
      { cwd: repoRoot, encoding: 'utf8' }
    )
    assert.equal(passRun.status, 0, passRun.stderr)

    writeSparseFile(path.join(rendererDir, 'assets', 'appEntry-cli.js'), 4 * MIB)
    const failRun = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/verifyBundleBudgets.ts', '--mode', 'renderer', '--dir', rendererDir],
      { cwd: repoRoot, encoding: 'utf8' }
    )
    assert.notEqual(failRun.status, 0)
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
})
