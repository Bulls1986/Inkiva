import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  extractInstallerSha256,
  generateWingetManifests,
  isMainEntrypoint
} from '../packaging/winget/generate-manifests.ts'

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url))

const loadYamlParser = (): { load: (src: string) => unknown } => {
  const desktopRequire = createRequire(path.join(repositoryRoot, 'packages/desktop/package.json'))
  const builderRequire = createRequire(desktopRequire.resolve('electron-builder'))
  return builderRequire('js-yaml') as { load: (src: string) => unknown }
}

test('CODE_SIGNING_POLICY.md declares GPL-3.0 and SignPath Foundation governance', async() => {
  const policy = await readFile(path.join(repositoryRoot, 'CODE_SIGNING_POLICY.md'), 'utf8')
  assert.match(policy, /GPL-3\.0/)
  assert.match(policy, /SignPath Foundation/)
  assert.match(policy, /Approver/i)
  assert.match(policy, /Submitter/i)
  assert.match(policy, /Reviewer/i)
  assert.match(policy, /zero telemetry/i)
  assert.doesNotMatch(policy, /\bMIT License\b/i)
})

test('release.yml parses cleanly and enforces SignPath v2 artifact isolation, permissions, and smoke gate', async() => {
  const yaml = loadYamlParser()
  const workflowRaw = await readFile(
    path.join(repositoryRoot, '.github/workflows/release.yml'),
    'utf8'
  )
  const parsed = yaml.load(workflowRaw) as {
    permissions?: Record<string, string>
    jobs?: Record<
      string,
      {
        permissions?: Record<string, string>
        steps?: Array<{
          id?: string
          name?: string
          run?: string
          uses?: string
          with?: Record<string, unknown>
        }>
      }
    >
  }
  const buildJob = parsed.jobs?.build
  const releaseJob = parsed.jobs?.release
  const smokeJob = parsed.jobs?.['package-smoke']
  assert.ok(buildJob)
  assert.ok(smokeJob)
  assert.ok(releaseJob)

  // Minimal permissions: workflow keeps contents: read, build adds actions: read for SignPath artifact download.
  assert.equal(parsed.permissions?.contents, 'read')
  assert.equal(buildJob.permissions?.contents, 'read')
  assert.equal(buildJob.permissions?.actions, 'read')

  // Forbid deprecated/unsupported SignPath v1/invalid inputs, GITHUB_OUTPUT secret passthrough, and hardcoded 'default' slug fallback.
  assert.doesNotMatch(workflowRaw, /\binput-artifact-path\b/)
  assert.doesNotMatch(workflowRaw, /\boutput-artifact-path\b/)
  assert.doesNotMatch(workflowRaw, /organization_id=/)
  assert.doesNotMatch(workflowRaw, /\|\|\s*'default'/)

  const buildSteps = buildJob.steps ?? []
  const signpathSteps = buildSteps.filter((step) =>
    step.uses?.startsWith('signpath/github-action-submit-signing-request@c92b958760219087e01f8d67a1669ed57afe2627')
  )
  assert.equal(signpathSteps.length, 2)
  for (const step of signpathSteps) {
    assert.match(
      String(step.with?.['organization-id'] ?? ''),
      /^\$\{\{\s*secrets\.SIGNPATH_ORGANIZATION_ID \|\| vars\.SIGNPATH_ORGANIZATION_ID\s*\}\}$/
    )
    assert.doesNotMatch(String(step.with?.['organization-id'] ?? ''), /steps\.[^.]+\.outputs\./)
    assert.match(
      String(step.with?.['artifact-configuration-slug'] ?? ''),
      /^\$\{\{\s*vars\.SIGNPATH_ARTIFACT_CONFIGURATION_SLUG\s*\}\}$/
    )
    assert.match(String(step.with?.['github-artifact-id'] ?? ''), /^\$\{\{\s*steps\.[^.]+\.outputs\.artifact-id\s*\}\}$/)
    assert.ok(
      typeof step.with?.['output-artifact-directory'] === 'string' &&
        step.with['output-artifact-directory'].length > 0,
      'SignPath step must specify output-artifact-directory'
    )
  }

  const signpathUploads = buildSteps.filter(
    (step) =>
      step.uses === 'actions/upload-artifact@v4.6.2' &&
      typeof step.with?.name === 'string' &&
      step.with.name.startsWith('signpath-')
  )
  assert.equal(signpathUploads.length, 2)
  for (const upload of signpathUploads) {
    assert.equal(upload.with?.['retention-days'], 1)
  }

  const downloadAllStep = (releaseJob.steps ?? []).find(
    (step) => step.name === 'Download all platform artifacts'
  )
  assert.equal(downloadAllStep?.uses, 'actions/download-artifact@v4.3.0')
  assert.equal(downloadAllStep?.with?.pattern, 'inkiva-*')

  const smokeSteps = smokeJob.steps ?? []
  const smokeConfigStep = smokeSteps.find((step) => step.name === 'Check Windows signing configuration')
  assert.match(String(smokeConfigStep?.run ?? ''), /policy_slug=\$policySlug/)
  const smokeWinStep = smokeSteps.find((step) => step.name === 'Smoke Windows installer and ZIP')
  assert.match(String(smokeWinStep?.run ?? ''), /smokeWindowsPackage\.ps1 dist -RequireSigned -AllowTestSigned/)
  assert.match(String(smokeWinStep?.run ?? ''), /policy_slug.*-eq\s*'test-signing'/)

  assert.match(workflowRaw, /refreshWindowsUpdateMetadata\.ts/)
  assert.match(workflowRaw, /smokeWindowsPackage\.ps1 dist -RequireSigned(?:\r?\n|\s|$)/)
  assert.match(workflowRaw, /assembleReleaseArtifacts\.ts/)
})

test('README.md includes SignPath Foundation free code signing acknowledgement', async() => {
  const readme = await readFile(path.join(repositoryRoot, 'README.md'), 'utf8')
  assert.match(readme, /## Acknowledgements/)
  assert.ok(
    readme.includes('Free code signing provided by SignPath.io, certificate by SignPath Foundation'),
    'README.md must include the exact SignPath Foundation acknowledgement'
  )
})

test('smokeWindowsPackage.ps1 exposes -RequireSigned and -AllowTestSigned Authenticode checks', async() => {
  const smokeScript = await readFile(
    path.join(repositoryRoot, 'scripts/smokeWindowsPackage.ps1'),
    'utf8'
  )
  assert.match(smokeScript, /\[switch\]\$RequireSigned/)
  assert.match(smokeScript, /\[switch\]\$AllowTestSigned/)
  assert.match(smokeScript, /Get-AuthenticodeSignature/)
  assert.match(smokeScript, /\$signature\.Status -ne 'Valid'/)
  assert.match(smokeScript, /SignPath Foundation/)
  assert.match(smokeScript, /NotSigned/)
  assert.match(smokeScript, /HashMismatch/)
})

test('WinGet templates and generator produce valid Bulls1986.Inkiva manifests aligned with electron-builder.yml', async() => {
  const yaml = loadYamlParser()
  const templatesDir = path.join(repositoryRoot, 'packaging/winget/templates')
  const tempOut = await mkdtemp(path.join(tmpdir(), 'inkiva-winget-'))

  try {
    const version = '0.11.0'
    const fakeDigest = 'a'.repeat(64)
    const checksums = `${fakeDigest}  inkiva-win-x64-${version}-setup.exe\n`
    const extracted = extractInstallerSha256(checksums, version)
    assert.equal(extracted, 'A'.repeat(64))

    const written = generateWingetManifests({
      version,
      sha256: extracted,
      templatesDir,
      outputDir: tempOut
    })
    assert.equal(written.length, 3)

    const versionDoc = yaml.load(
      await readFile(path.join(tempOut, 'Bulls1986.Inkiva.yaml'), 'utf8')
    ) as Record<string, unknown>
    assert.equal(versionDoc.PackageIdentifier, 'Bulls1986.Inkiva')
    assert.equal(versionDoc.PackageVersion, version)
    assert.equal(versionDoc.ManifestType, 'version')

    const installerDoc = yaml.load(
      await readFile(path.join(tempOut, 'Bulls1986.Inkiva.installer.yaml'), 'utf8')
    ) as Record<string, unknown>
    assert.equal(installerDoc.PackageIdentifier, 'Bulls1986.Inkiva')
    assert.equal(installerDoc.InstallerType, 'nullsoft')
    assert.equal(installerDoc.Scope, 'user')
    assert.deepEqual(installerDoc.InstallerSwitches, {
      Silent: '/S',
      SilentWithProgress: '/S'
    })
    const installers = installerDoc.Installers as Array<Record<string, unknown>>
    assert.equal(installers.length, 1)
    assert.equal(installers[0].Architecture, 'x64')
    assert.equal(
      installers[0].InstallerUrl,
      `https://github.com/Bulls1986/Inkiva/releases/download/v${version}/inkiva-win-x64-${version}-setup.exe`
    )
    assert.equal(installers[0].InstallerSha256, 'A'.repeat(64))

    const localeDoc = yaml.load(
      await readFile(path.join(tempOut, 'Bulls1986.Inkiva.locale.en-US.yaml'), 'utf8')
    ) as Record<string, unknown>
    assert.equal(localeDoc.PackageIdentifier, 'Bulls1986.Inkiva')
    assert.equal(localeDoc.License, 'GPL-3.0')
    assert.equal(localeDoc.PackageName, 'Inkiva')
  } finally {
    await rm(tempOut, { recursive: true, force: true })
  }
})

test('Scoop manifest template is valid JSON and targets portable Windows ZIP', async() => {
  const scoopRaw = await readFile(
    path.join(repositoryRoot, 'packaging/scoop/inkiva.json'),
    'utf8'
  )
  const scoop = JSON.parse(scoopRaw) as {
    version: string
    license: string
    architecture: { '64bit': { url: string; hash: string } }
    bin: string
    shortcuts: string[][]
    checkver: { github: string }
    autoupdate: { architecture: { '64bit': { url: string; hash: { url: string } } } }
  }

  assert.equal(scoop.license, 'GPL-3.0-only')
  assert.match(scoop.architecture['64bit'].url, /inkiva-win-x64-.*\.zip$/)
  assert.equal(scoop.bin, 'inkiva.exe')
  assert.deepEqual(scoop.shortcuts, [['inkiva.exe', 'Inkiva']])
  assert.equal(scoop.checkver.github, 'https://github.com/Bulls1986/Inkiva')
  assert.match(scoop.autoupdate.architecture['64bit'].url, /inkiva-win-x64-\$version\.zip$/)
  assert.equal(scoop.autoupdate.architecture['64bit'].hash.url, '$baseurl/SHA256SUMS.txt')
})

test('generate-manifests.ts handles Windows drive-letter URLs and CLI subprocess invocation', async() => {
  assert.equal(
    isMainEntrypoint(
      'file:///D:/repo/packaging/winget/generate-manifests.ts',
      'D:\\repo\\packaging\\winget\\generate-manifests.ts',
      true
    ),
    true
  )
  assert.equal(
    isMainEntrypoint(
      'file:///D:/repo/packaging/winget/generate-manifests.ts',
      'D:\\repo\\packaging\\winget\\other.ts',
      true
    ),
    false
  )

  const tempRoot = await mkdtemp(path.join(tmpdir(), 'inkiva-winget-cli-'))
  try {
    const version = '0.11.0'
    const digest = 'b'.repeat(64)
    const checksumsFile = path.join(tempRoot, 'SHA256SUMS.txt')
    const outDir = path.join(tempRoot, 'out')
    await writeFile(checksumsFile, `${digest}  inkiva-win-x64-${version}-setup.exe\n`, 'utf8')

    const cli = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'packaging/winget/generate-manifests.ts',
        '--version',
        version,
        '--checksums',
        checksumsFile,
        '--out',
        outDir
      ],
      { cwd: repositoryRoot, encoding: 'utf8' }
    )
    assert.equal(cli.status, 0, `${cli.stdout}\n${cli.stderr}`)
    assert.match(cli.stdout, /Generated 3 WinGet manifest files/)

    const installerYaml = await readFile(
      path.join(outDir, 'Bulls1986.Inkiva.installer.yaml'),
      'utf8'
    )
    assert.match(installerYaml, new RegExp(`InstallerSha256: ${digest.toUpperCase()}`))
  } finally {
    await rm(tempRoot, { recursive: true, force: true })
  }
})
