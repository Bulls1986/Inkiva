import assert from 'node:assert/strict'
import test from 'node:test'

import {
  REQUIRED_STABLE_RELEASE,
  isDeployReleaseReady,
  selectLatestPublishedReleaseTag
} from '../src/lib/release-version'

test('excludes drafts and prereleases even when tagged >= 0.12.0', () => {
  const releases = [
    {
      tag_name: 'v0.12.0',
      draft: false,
      prerelease: true,
      published_at: '2026-10-05T00:00:00Z'
    },
    {
      tag_name: 'v0.12.0-rc.1',
      draft: true,
      prerelease: false,
      published_at: null
    },
    {
      tag_name: 'v0.11.0',
      draft: false,
      prerelease: false,
      published_at: '2026-12-11T09:01:02Z'
    }
  ]

  assert.equal(selectLatestPublishedReleaseTag(releases), 'v0.11.0')
  assert.equal(isDeployReleaseReady(selectLatestPublishedReleaseTag(releases)), false)
})

test('fails clearly when GitHub only has draft or prerelease releases', () => {
  assert.throws(
    () =>
      selectLatestPublishedReleaseTag([
        {
          tag_name: 'v0.9.0',
          draft: false,
          prerelease: true,
          published_at: '2026-10-05T00:00:00Z'
        },
        {
          tag_name: 'v0.9.1',
          draft: true,
          prerelease: false,
          published_at: null
        }
      ]),
    /No published Inkiva release found/
  )
})

test('accepts a stable release when it is the latest published release', () => {
  const releases = [
    {
      tag_name: 'v0.1.0',
      draft: false,
      prerelease: false,
      published_at: '2026-10-01T00:00:00Z'
    },
    {
      tag_name: 'v0.1.0-beta.4',
      draft: false,
      prerelease: true,
      published_at: '2026-09-10T00:00:00Z'
    }
  ]

  assert.equal(selectLatestPublishedReleaseTag(releases), 'v0.1.0')
})

test('fails clearly when GitHub has no published release', () => {
  assert.throws(
    () =>
      selectLatestPublishedReleaseTag([
        {
          tag_name: 'v0.1.0-beta.4',
          draft: true,
          prerelease: true,
          published_at: null
        }
      ]),
    /No published Inkiva release found/
  )
})

test('deploy gate requires stable release >= REQUIRED_STABLE_RELEASE (0.16.1)', () => {
  assert.equal(REQUIRED_STABLE_RELEASE, '0.16.1')
  assert.equal(isDeployReleaseReady('v0.12.0'), false)
  assert.equal(isDeployReleaseReady('v0.13.0-beta.1'), false)
  assert.equal(isDeployReleaseReady('v0.13.0'), false)
  assert.equal(isDeployReleaseReady('v0.13.1'), false)
  assert.equal(isDeployReleaseReady('v0.14.0'), false)
  assert.equal(isDeployReleaseReady('v0.15.0'), false)
  assert.equal(isDeployReleaseReady('v0.15.1'), false)
  assert.equal(isDeployReleaseReady('v0.16.0'), false)
  assert.equal(isDeployReleaseReady('v0.16.1'), true)
  assert.equal(isDeployReleaseReady('v1.0.0'), true)
})
