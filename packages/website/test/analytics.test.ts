import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'

import { UMAMI_SCRIPT_URL, getUmamiScriptConfig } from '../src/lib/analytics'

const WEBSITE_ROOT = path.resolve(import.meta.dirname, '..')

test('getUmamiScriptConfig returns null when NEXT_PUBLIC_UMAMI_WEBSITE_ID is empty or unset', () => {
  assert.equal(getUmamiScriptConfig(undefined), null)
  assert.equal(getUmamiScriptConfig(''), null)
  assert.equal(getUmamiScriptConfig('   '), null)
})

test('getUmamiScriptConfig returns zero-cookie DNT config when website ID is provided', () => {
  const config = getUmamiScriptConfig('umami-site-123')
  assert.deepEqual(config, {
    src: UMAMI_SCRIPT_URL,
    websiteId: 'umami-site-123',
    doNotTrack: 'true'
  })
})

test('RootLayout gates Umami script on getUmamiScriptConfig with data-do-not-track', async () => {
  const layoutSrc = await readFile(path.join(WEBSITE_ROOT, 'src/app/layout.tsx'), 'utf8')
  assert.match(layoutSrc, /getUmamiScriptConfig/)
  assert.match(layoutSrc, /data-website-id=\{umami\.websiteId\}/)
  assert.match(layoutSrc, /data-do-not-track=\{umami\.doNotTrack\}/)
})
