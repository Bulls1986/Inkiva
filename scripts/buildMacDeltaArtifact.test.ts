import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { crc32 } from 'node:zlib'
import {
  buildMacDeltaArtifact,
  computeAppBaseFingerprint,
  type MacDeltaManifest
} from './buildMacDeltaArtifact.ts'

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url))

const sha256 = (value: Buffer | string): string =>
  createHash('sha256').update(value).digest('hex')

const createStoredZip = (
  entries: Array<{ name: string; data?: Buffer; isDir?: boolean }>
): Buffer => {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const isDir = entry.isDir === true || entry.name.endsWith('/')
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const data = isDir ? Buffer.alloc(0) : (entry.data ?? Buffer.alloc(0))
    const crc = isDir ? 0 : crc32(data)
    const externalAttrs = isDir ? 0o040755 << 16 : 0o100644 << 16

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0x0800, 6)
    localHeader.writeUInt16LE(0, 8)
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(0, 12)
    localHeader.writeUInt32LE(crc >>> 0, 14)
    localHeader.writeUInt32LE(data.length, 18)
    localHeader.writeUInt32LE(data.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)

    localParts.push(localHeader, nameBuf, data)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE((3 << 8) | 20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0x0800, 8)
    centralHeader.writeUInt16LE(0, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(crc >>> 0, 16)
    centralHeader.writeUInt32LE(data.length, 20)
    centralHeader.writeUInt32LE(data.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(externalAttrs >>> 0, 38)
    centralHeader.writeUInt32LE(offset, 42)

    centralParts.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + data.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDir, eocd])
}

const listZipEntryNames = (zipBytes: Buffer): string[] => {
  const eocdOffset = zipBytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  assert.ok(eocdOffset >= 0, 'expected ZIP EOCD')
  const totalEntries = zipBytes.readUInt16LE(eocdOffset + 10)
  const cdOffset = zipBytes.readUInt32LE(eocdOffset + 16)

  const names: string[] = []
  let cursor = cdOffset
  for (let index = 0; index < totalEntries; index += 1) {
    assert.equal(zipBytes.readUInt32LE(cursor), 0x02014b50)
    const nameLen = zipBytes.readUInt16LE(cursor + 28)
    const extraLen = zipBytes.readUInt16LE(cursor + 30)
    const commentLen = zipBytes.readUInt16LE(cursor + 32)
    names.push(zipBytes.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8'))
    cursor += 46 + nameLen + extraLen + commentLen
  }
  return names
}

const createSampleAppBundle = async(rootDir: string, version: string): Promise<string> => {
  const appPath = path.join(rootDir, 'Inkiva.app')
  const contents = path.join(appPath, 'Contents')
  await mkdir(path.join(contents, 'MacOS'), { recursive: true })
  await mkdir(
    path.join(contents, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Resources'),
    { recursive: true }
  )
  await mkdir(path.join(contents, 'Resources', 'app.asar.unpacked', 'node_modules', 'ced', 'build', 'Release'), {
    recursive: true
  })
  await mkdir(
    path.join(contents, 'Resources', 'app.asar.unpacked', 'node_modules', '@vscode', 'ripgrep-darwin-arm64', 'bin'),
    { recursive: true }
  )
  await mkdir(path.join(contents, 'Resources', 'static', 'locales'), { recursive: true })
  await mkdir(path.join(contents, 'Resources', 'icons'), { recursive: true })
  await mkdir(path.join(contents, '_CodeSignature'), { recursive: true })

  await writeFile(
    path.join(contents, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleShortVersionString</key>
  <string>${version}</string>
</dict></plist>`,
    'utf8'
  )
  await writeFile(path.join(contents, 'MacOS', 'Inkiva'), 'binary-executable', 'utf8')
  await writeFile(
    path.join(contents, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Electron Framework'),
    'electron-framework-binary',
    'utf8'
  )
  await writeFile(
    path.join(
      contents,
      'Frameworks',
      'Electron Framework.framework',
      'Versions',
      'A',
      'Resources',
      'Info.plist'
    ),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleVersion</key>
  <string>45.6.1</string>
</dict></plist>`,
    'utf8'
  )
  await writeFile(path.join(contents, '_CodeSignature', 'CodeResources'), 'old-signature', 'utf8')
  await writeFile(path.join(contents, 'Resources', 'app.asar'), 'asar-payload-bytes', 'utf8')
  await writeFile(
    path.join(contents, 'Resources', 'app.asar.unpacked', 'node_modules', 'ced', 'build', 'Release', 'ced.node'),
    'native-ced-addon',
    'utf8'
  )
  const rgPath = path.join(
    contents,
    'Resources',
    'app.asar.unpacked',
    'node_modules',
    '@vscode',
    'ripgrep-darwin-arm64',
    'bin',
    'rg'
  )
  await writeFile(rgPath, '#!/bin/sh\necho rg\n', 'utf8')
  await chmod(rgPath, 0o755)
  await writeFile(path.join(contents, 'Resources', 'static', 'locales', 'en.min.json'), '{"ok":true}', 'utf8')
  await writeFile(path.join(contents, 'Resources', 'icons', 'md.ico'), 'ico-bytes', 'utf8')

  return appPath
}

test('buildMacDeltaArtifact generates schemaVersion 2 manifest and delta.zip with app.asar.unpacked and without Frameworks', async() => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'inkiva-delta-builder-'))
  try {
    const fixtureRoot = path.join(rootDir, 'fixture')
    const distDir = path.join(rootDir, 'dist')
    await mkdir(fixtureRoot, { recursive: true })
    await mkdir(distDir, { recursive: true })

    const appPath = await createSampleAppBundle(fixtureRoot, '0.15.0')
    const fullZipPath = path.join(distDir, 'inkiva-mac-arm64-0.15.0.zip')
    await writeFile(fullZipPath, 'placeholder-full-zip', 'utf8')

    let packagedEntries: Array<{ name: string; data: Buffer }> = []
    const walkFiles = async(baseDir: string, currentDir = baseDir): Promise<Array<{ name: string; data: Buffer }>> => {
      const { readdir } = await import('node:fs/promises')
      const out: Array<{ name: string; data: Buffer }> = []
      for (const entry of await readdir(currentDir, { withFileTypes: true })) {
        const full = path.join(currentDir, entry.name)
        if (entry.isDirectory()) {
          out.push(...await walkFiles(baseDir, full))
        } else {
          const rel = path.relative(baseDir, full).split(path.sep).join('/')
          out.push({ name: rel, data: await readFile(full) })
        }
      }
      return out
    }

    const result = await buildMacDeltaArtifact({
      distDir,
      arch: 'arm64',
      version: '0.15.0',
      electronVersion: '45.6.1',
      extractZip: async(_zipPath, targetDir) => {
        const { cp } = await import('node:fs/promises')
        await cp(appPath, path.join(targetDir, 'Inkiva.app'), { recursive: true })
      },
      createZip: async(sourceAppPath, outZipPath) => {
        const stageParent = path.dirname(sourceAppPath)
        packagedEntries = await walkFiles(stageParent, sourceAppPath)
        await writeFile(outZipPath, createStoredZip(packagedEntries))
      }
    })

    const manifest = JSON.parse(await readFile(result.manifestPath, 'utf8')) as MacDeltaManifest
    const deltaZipBytes = await readFile(result.deltaZipPath)
    const entryNames = listZipEntryNames(deltaZipBytes)

    assert.equal(manifest.schemaVersion, 2)
    assert.equal(manifest.version, '0.15.0')
    assert.equal(manifest.arch, 'arm64')
    assert.equal(manifest.electronVersion, '45.6.1')
    assert.equal(manifest.payload.file, 'inkiva-mac-arm64-0.15.0-delta.zip')
    assert.equal(manifest.payload.sha256, sha256(deltaZipBytes))
    assert.equal(manifest.payload.size, deltaZipBytes.length)

    const expectedFingerprint = await computeAppBaseFingerprint(appPath)
    assert.deepEqual(manifest.baseFingerprint, expectedFingerprint)
    assert.deepEqual(Object.keys(manifest.baseFingerprint).sort(), [
      'executableSha256',
      'frameworkSha256'
    ])

    assert.ok(manifest.replaceDirs.includes('Contents/Resources/static'))
    assert.ok(manifest.replaceDirs.includes('Contents/Resources/app.asar.unpacked'))
    assert.ok(entryNames.includes('Inkiva.app/Contents/Info.plist'))
    assert.ok(entryNames.includes('Inkiva.app/Contents/Resources/app.asar'))
    assert.ok(
      entryNames.includes(
        'Inkiva.app/Contents/Resources/app.asar.unpacked/node_modules/ced/build/Release/ced.node'
      )
    )
    assert.ok(
      entryNames.includes(
        'Inkiva.app/Contents/Resources/app.asar.unpacked/node_modules/@vscode/ripgrep-darwin-arm64/bin/rg'
      )
    )
    assert.ok(entryNames.includes('Inkiva.app/Contents/Resources/static/locales/en.min.json'))
    assert.ok(entryNames.includes('Inkiva.app/Contents/Resources/icons/md.ico'))

    for (const forbidden of [
      'Contents/Frameworks/',
      'Contents/MacOS/',
      'Contents/_CodeSignature/'
    ]) {
      assert.equal(
        entryNames.some((name) => name.includes(forbidden)),
        false,
        `delta.zip must not contain ${forbidden}`
      )
    }

    assert.deepEqual(
      manifest.files.map((item) => item.path),
      [
        'Contents/Info.plist',
        'Contents/Resources/app.asar',
        'Contents/Resources/app.asar.unpacked/node_modules/@vscode/ripgrep-darwin-arm64/bin/rg',
        'Contents/Resources/app.asar.unpacked/node_modules/ced/build/Release/ced.node',
        'Contents/Resources/icons/md.ico',
        'Contents/Resources/static/locales/en.min.json'
      ]
    )
    assert.equal(
      manifest.files.find((item) => item.path === 'Contents/Resources/app.asar')?.sha256,
      sha256('asar-payload-bytes')
    )
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('baseFingerprint remains identical across independent builds when app.asar.unpacked .node bytes differ', async() => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'inkiva-delta-fp-'))
  try {
    const buildA = path.join(rootDir, 'build-a')
    const buildB = path.join(rootDir, 'build-b')
    const distA = path.join(rootDir, 'dist-a')
    const distB = path.join(rootDir, 'dist-b')
    await Promise.all([buildA, buildB, distA, distB].map((dir) => mkdir(dir, { recursive: true })))

    const appA = await createSampleAppBundle(buildA, '0.15.1')
    const appB = await createSampleAppBundle(buildB, '0.15.2')
    const cedPathB = path.join(
      appB,
      'Contents',
      'Resources',
      'app.asar.unpacked',
      'node_modules',
      'ced',
      'build',
      'Release',
      'ced.node'
    )
    await writeFile(cedPathB, 'recompiled-macho-ced-addon-different-bytes', 'utf8')
    await writeFile(path.join(distA, 'inkiva-mac-arm64-0.15.1.zip'), 'placeholder-a', 'utf8')
    await writeFile(path.join(distB, 'inkiva-mac-arm64-0.15.2.zip'), 'placeholder-b', 'utf8')

    const makeBuilderOpts = (distDir: string, version: string, srcApp: string) => ({
      distDir,
      arch: 'arm64' as const,
      version,
      electronVersion: '45.6.1',
      extractZip: async(_zipPath: string, targetDir: string) => {
        const { cp } = await import('node:fs/promises')
        await cp(srcApp, path.join(targetDir, 'Inkiva.app'), { recursive: true })
      },
      createZip: async(_sourceAppPath: string, outZipPath: string) => {
        await writeFile(outZipPath, createStoredZip([{ name: 'Inkiva.app/Contents/Info.plist', data: Buffer.from('ok') }]))
      }
    })

    const resA = await buildMacDeltaArtifact(makeBuilderOpts(distA, '0.15.1', appA))
    const resB = await buildMacDeltaArtifact(makeBuilderOpts(distB, '0.15.2', appB))

    assert.deepEqual(resA.manifest.baseFingerprint, resB.manifest.baseFingerprint)
    assert.deepEqual(Object.keys(resA.manifest.baseFingerprint).sort(), [
      'executableSha256',
      'frameworkSha256'
    ])
    assert.notEqual(
      resA.manifest.files.find((f) => f.path.endsWith('ced.node'))?.sha256,
      resB.manifest.files.find((f) => f.path.endsWith('ced.node'))?.sha256
    )
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

if (process.platform === 'darwin') {
  test('CLI buildMacDeltaArtifact.ts works end-to-end with ditto on macOS', async() => {
    const rootDir = await mkdtemp(path.join(tmpdir(), 'inkiva-delta-cli-'))
    try {
      const fixtureRoot = path.join(rootDir, 'fixture')
      const distDir = path.join(rootDir, 'dist')
      await mkdir(fixtureRoot, { recursive: true })
      await mkdir(distDir, { recursive: true })

      const appPath = await createSampleAppBundle(fixtureRoot, '0.15.0')
      const fullZipPath = path.join(distDir, 'inkiva-mac-x64-0.15.0.zip')
      const packFull = spawnSync('ditto', ['-c', '-k', '--norsrc', '--keepParent', appPath, fullZipPath], {
        encoding: 'utf8'
      })
      assert.equal(packFull.status, 0, packFull.stderr)

      const cli = spawnSync(
        process.execPath,
        ['--import', 'tsx', 'scripts/buildMacDeltaArtifact.ts', distDir, 'x64', '0.15.0'],
        { cwd: repositoryRoot, encoding: 'utf8' }
      )
      assert.equal(cli.status, 0, `${cli.stdout}\n${cli.stderr}`)

      const deltaZipPath = path.join(distDir, 'inkiva-mac-x64-0.15.0-delta.zip')
      const manifestPath = path.join(distDir, 'inkiva-mac-x64-0.15.0-delta.json')
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as MacDeltaManifest
      const deltaZipBytes = await readFile(deltaZipPath)
      assert.equal(manifest.schemaVersion, 2)
      assert.equal(manifest.arch, 'x64')
      assert.equal(manifest.payload.sha256, sha256(deltaZipBytes))
      assert.equal(manifest.electronVersion, '45.6.1')
      assert.ok(manifest.replaceDirs.includes('Contents/Resources/app.asar.unpacked'))

      const extractDir = path.join(rootDir, 'extracted-delta')
      await mkdir(extractDir, { recursive: true })
      const unpack = spawnSync('ditto', ['-xk', deltaZipPath, extractDir], { encoding: 'utf8' })
      assert.equal(unpack.status, 0, unpack.stderr)
      const unpackedRgStat = await stat(
        path.join(
          extractDir,
          'Inkiva.app',
          'Contents',
          'Resources',
          'app.asar.unpacked',
          'node_modules',
          '@vscode',
          'ripgrep-darwin-arm64',
          'bin',
          'rg'
        )
      )
      assert.equal(unpackedRgStat.mode & 0o777, 0o755)
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })
}
