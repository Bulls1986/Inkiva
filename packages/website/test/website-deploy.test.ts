import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const workflowUrl = new URL('../../../.github/workflows/website-deploy.yml', import.meta.url)

test('website deployment reruns when a GitHub release is published', async () => {
  const workflow = await readFile(workflowUrl, 'utf8')

  assert.match(workflow, /release:\s*\n\s+types:\s*\[published\]/)
})

test('website build receives a GitHub token for release API requests', async () => {
  const workflow = await readFile(workflowUrl, 'utf8')

  assert.match(workflow, /GITHUB_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/)
})

test('website deploy push trigger excludes root package manifests', async () => {
  const workflow = await readFile(workflowUrl, 'utf8')
  const pushBlock = workflow.slice(workflow.indexOf('on:'), workflow.indexOf('concurrency:'))

  assert.doesNotMatch(pushBlock, /'package\.json'/)
  assert.doesNotMatch(pushBlock, /'pnpm-lock\.yaml'/)
})

test('website deploy verifies SEO output and enforces REQUIRED_STABLE_RELEASE (0.9.0) gate before publishing', async () => {
  const workflow = await readFile(workflowUrl, 'utf8')

  assert.match(workflow, /verify:seo/)
  assert.match(workflow, /0\.9\.0/)
  assert.match(workflow, /if:\s*steps\.release_gate\.outputs\.publish\s*==\s*'true'/)
})
