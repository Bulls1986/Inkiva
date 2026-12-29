import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  IMMUTABLE_CACHE_CONTROL,
  LATEST_METADATA_CACHE_CONTROL,
  VERSIONED_METADATA_CACHE_CONTROL,
  parseArgs,
  parseMetadataVersion,
  planR2UploadOperations,
  selectStaleLatestWindowsKeys
} from './publishReleaseToR2.ts'

const createFixtureDist = (version: string): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'inkiva-r2-test-'))
  const files = [
    `inkiva-win-x64-${version}-setup.exe`,
    `inkiva-win-x64-${version}-setup.exe.blockmap`,
    `inkiva-win-x64-${version}.zip`,
    `inkiva-mac-arm64-${version}.dmg`,
    `inkiva-mac-arm64-${version}.zip`,
    `inkiva-mac-arm64-${version}-delta.json`,
    `inkiva-mac-arm64-${version}-delta.zip`,
    `inkiva-mac-x64-${version}.dmg`,
    `inkiva-mac-x64-${version}.zip`,
    `inkiva-mac-x64-${version}-delta.json`,
    `inkiva-mac-x64-${version}-delta.zip`,
    'SHA256SUMS.txt',
    'latest.yml',
    'latest-mac.yml'
  ]
  for (const name of files) {
    writeFileSync(path.join(dir, name), `fixture:${name}\n`, 'utf8')
  }
  return dir
}

test('planR2UploadOperations orders immutable payloads before latest pointers and avoids copying macOS binaries to latest/', () => {
  const distDir = createFixtureDist('0.17.4')
  try {
    const ops = planR2UploadOperations({ distDir, tag: 'v0.17.4', updateLatest: true })

    // Verify strict phase ordering (1 -> 2 -> 3 -> 4)
    for (let i = 1; i < ops.length; i += 1) {
      assert.ok(ops[i].phase >= ops[i - 1].phase, `phase regressed at index ${i}`)
    }

    const latestOps = ops.filter((op) => op.key.startsWith('releases/latest/'))
    assert.deepEqual(
      latestOps.map((op) => op.key).sort(),
      [
        'releases/latest/inkiva-win-x64-0.17.4-setup.exe',
        'releases/latest/inkiva-win-x64-0.17.4-setup.exe.blockmap',
        'releases/latest/latest-mac.yml',
        'releases/latest/latest.yml'
      ]
    )

    // Verify Cache-Control policies
    const winVersioned = ops.find((op) => op.key === 'releases/v0.17.4/inkiva-win-x64-0.17.4-setup.exe')
    const sumsVersioned = ops.find((op) => op.key === 'releases/v0.17.4/SHA256SUMS.txt')
    const macYmlVersioned = ops.find((op) => op.key === 'releases/v0.17.4/latest-mac.yml')
    const macYmlLatest = ops.find((op) => op.key === 'releases/latest/latest-mac.yml')
    const winYmlLatest = ops.find((op) => op.key === 'releases/latest/latest.yml')

    assert.equal(winVersioned?.cacheControl, IMMUTABLE_CACHE_CONTROL)
    assert.equal(sumsVersioned?.cacheControl, IMMUTABLE_CACHE_CONTROL)
    assert.equal(macYmlVersioned?.cacheControl, VERSIONED_METADATA_CACHE_CONTROL)
    assert.equal(macYmlLatest?.cacheControl, LATEST_METADATA_CACHE_CONTROL)
    assert.equal(macYmlLatest?.contentType, 'text/yaml; charset=utf-8')
    assert.equal(winYmlLatest?.cacheControl, LATEST_METADATA_CACHE_CONTROL)
    assert.equal(winYmlLatest?.contentType, 'text/yaml; charset=utf-8')
    assert.equal(ops[ops.length - 1].phase, 4)
  } finally {
    rmSync(distDir, { recursive: true, force: true })
  }
})

test('planR2UploadOperations skips releases/latest/ when updateLatest is false (prerelease isolation)', () => {
  const distDir = createFixtureDist('0.18.0-beta.1')
  try {
    const ops = planR2UploadOperations({ distDir, tag: 'v0.18.0-beta.1', updateLatest: false })
    assert.equal(ops.filter((op) => op.key.startsWith('releases/latest/')).length, 0)
    assert.ok(ops.every((op) => op.key.startsWith('releases/v0.18.0-beta.1/')))
  } finally {
    rmSync(distDir, { recursive: true, force: true })
  }
})

test('parseArgs forbids updating releases/latest/ for prerelease tags', () => {
  assert.throws(
    () => parseArgs(['--tag', 'v0.18.0-beta.1', '--update-latest']),
    /Refusing to update releases\/latest\//
  )
  const opts = parseArgs(['--tag', 'v0.18.0-beta.1'])
  assert.equal(opts.updateLatest, false)
})

test('selectStaleLatestWindowsKeys keeps the two most recent Windows versions and never touches pointers', () => {
  const keys = [
    'releases/latest/latest.yml',
    'releases/latest/latest-mac.yml',
    'releases/latest/inkiva-win-x64-0.17.2-setup.exe',
    'releases/latest/inkiva-win-x64-0.17.2-setup.exe.blockmap',
    'releases/latest/inkiva-win-x64-0.17.3-setup.exe',
    'releases/latest/inkiva-win-x64-0.17.3-setup.exe.blockmap',
    'releases/latest/inkiva-win-x64-0.17.4-setup.exe',
    'releases/latest/inkiva-win-x64-0.17.4-setup.exe.blockmap'
  ]
  const stale = selectStaleLatestWindowsKeys(keys, '0.17.4', 2)
  assert.deepEqual(stale, [
    'releases/latest/inkiva-win-x64-0.17.2-setup.exe',
    'releases/latest/inkiva-win-x64-0.17.2-setup.exe.blockmap'
  ])
})

test('parseMetadataVersion extracts version from electron-updater YAML', () => {
  assert.equal(parseMetadataVersion('version: 0.17.4\nfiles:\n  - url: a.zip\n'), '0.17.4')
  assert.equal(parseMetadataVersion("version: '0.17.5'\n"), '0.17.5')
  assert.equal(parseMetadataVersion('files:\n  - url: a.zip\n'), null)
})
