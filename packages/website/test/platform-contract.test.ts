import assert from 'node:assert/strict'
import test from 'node:test'

process.env.NEXT_PUBLIC_INKIVA_RELEASE_VERSION_LABEL ??= 'v0.17.4'

test('website exposes exactly the three supported desktop download targets', async () => {
  const { DOWNLOAD_TARGETS } = await import('../src/lib/downloads')
  assert.deepEqual(
    DOWNLOAD_TARGETS.map((target) => target.id),
    ['windows-x64', 'macos-x64', 'macos-arm64']
  )
  assert.equal(new Set(DOWNLOAD_TARGETS.map((target) => target.id)).size, 3)
})

test('download targets link to dl.inkiva.net primary installers and preserve GitHub Releases fallback', async () => {
  const { DOWNLOAD, DOWNLOAD_TARGETS } = await import('../src/lib/downloads')
  assert.match(DOWNLOAD.releases, /github\.com\/Bulls1986\/Inkiva\/releases$/)
  assert.match(DOWNLOAD.checksums, /^https:\/\/dl\.inkiva\.net\/releases\/v[^/]+\/SHA256SUMS\.txt$/)
  for (const target of DOWNLOAD_TARGETS) {
    assert.match(target.href, /^https:\/\/dl\.inkiva\.net\/releases\/v[^/]+\/inkiva-(?:win-x64|mac-x64|mac-arm64)-/)
    assert.doesNotMatch(target.label, /linux/i)
    assert.doesNotMatch(target.detail, /linux/i)
    assert.doesNotMatch(target.detail, /cloudflare|r2|cdn|object storage/i)
    assert.doesNotMatch(target.detailZh, /cloudflare|r2|cdn|对象存储/i)
  }
})
