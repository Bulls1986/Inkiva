import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const workflowUrl = new URL('../../../.github/workflows/release.yml', import.meta.url)

test('release job initializes the repository and package manager before artifact verification', async () => {
  const workflow = (await readFile(workflowUrl, 'utf8')).replace(/\r\n/g, '\n')
  const releaseStart = workflow.indexOf('\n  release:\n')

  assert.notEqual(releaseStart, -1, 'release job must exist')

  const releaseJob = workflow.slice(releaseStart)
  const checkoutIndex = releaseJob.indexOf('uses: actions/checkout@v4')
  const setupIndex = releaseJob.indexOf('uses: ./.github/actions/setup')
  const verificationIndex = releaseJob.indexOf('run: pnpm verify-update-artifacts')

  assert.notEqual(checkoutIndex, -1, 'release job must check out the repository')
  assert.notEqual(setupIndex, -1, 'release job must install Node, pnpm, and dependencies')
  assert.notEqual(verificationIndex, -1, 'release job must verify update artifacts')
  assert.ok(checkoutIndex < setupIndex, 'checkout must happen before project setup')
  assert.ok(
    setupIndex < verificationIndex,
    'project setup must happen before artifact verification'
  )
})

test('published release notes disclose unsigned macOS builds and safe Gatekeeper guidance', async () => {
  const workflow = (await readFile(workflowUrl, 'utf8')).replace(/\r\n/g, '\n')
  const notesStart = workflow.indexOf('- name: Compose release notes body')
  const publishIndex = workflow.indexOf('- name: Create draft release with assets')

  assert.notEqual(notesStart, -1, 'release workflow must compose a public release-notes body')
  assert.notEqual(publishIndex, -1, 'release workflow must publish the composed notes')
  assert.ok(notesStart < publishIndex, 'release notes must be composed before publication')

  const notesStep = workflow.slice(notesStart, publishIndex)
  assert.match(notesStep, /macOS builds are unsigned and not notarized \(no Developer ID\)/i)
  assert.match(notesStep, /sudo xattr -r -d com\.apple\.quarantine \/Applications\/Inkiva\.app/)
  assert.match(notesStep, /Do not disable Gatekeeper globally/i)
})

test('release workflow calls website-deploy for stable releases with explicit PAGES_DEPLOY_TOKEN', async () => {
  const workflow = (await readFile(workflowUrl, 'utf8')).replace(/\r\n/g, '\n')
  const deployStart = workflow.indexOf('\n  deploy-website:\n')

  assert.notEqual(deployStart, -1, 'release workflow must define deploy-website job')

  const deployJob = workflow.slice(deployStart)
  assert.match(deployJob, /needs:\s*\[release,\s*publish-r2\]/)
  assert.match(deployJob, /if:\s*\$\{\{\s*!contains\(github\.ref_name,\s*'-'\)\s*\}\}/)
  assert.match(deployJob, /uses:\s*\.\/\.github\/workflows\/website-deploy\.yml/)
  assert.match(deployJob, /expected_release_tag:\s*\$\{\{\s*github\.ref_name\s*\}\}/)
  assert.match(deployJob, /strict_release_gate:\s*true/)
  assert.match(deployJob, /PAGES_DEPLOY_TOKEN:\s*\$\{\{\s*secrets\.PAGES_DEPLOY_TOKEN\s*\}\}/)
  assert.doesNotMatch(deployJob, /secrets:\s*inherit/)
})
