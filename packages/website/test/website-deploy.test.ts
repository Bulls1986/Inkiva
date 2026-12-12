import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const workflowUrl = new URL('../../../.github/workflows/website-deploy.yml', import.meta.url)

test('website deployment reruns when a GitHub release is published or called by release workflow', async () => {
  const workflow = (await readFile(workflowUrl, 'utf8')).replace(/\r\n/g, '\n')

  assert.match(workflow, /release:\s*\n\s+types:\s*\[published\]/)
  assert.match(workflow, /workflow_call:/)
  assert.match(workflow, /expected_release_tag:/)
  assert.match(workflow, /strict_release_gate:/)
  assert.match(workflow, /secrets:\s*\n\s+PAGES_DEPLOY_TOKEN:\s*\n\s+required:\s*true/)
})

test('website deploy places concurrency at job level and preserves release publication', async () => {
  const workflow = (await readFile(workflowUrl, 'utf8')).replace(/\r\n/g, '\n')
  const beforeJobs = workflow.slice(0, workflow.indexOf('\njobs:\n'))
  const jobBlock = workflow.slice(workflow.indexOf('\njobs:\n'))

  assert.doesNotMatch(beforeJobs, /^concurrency:/m)
  assert.match(jobBlock, /\n  build-and-deploy:\n[\s\S]*?\n    concurrency:\n\s+group:\s*website-pages\n\s+cancel-in-progress:/)
  // Guard against simplifying to `github.event_name == 'push'`: workflow_call from push:tags inherits event_name=push
  assert.match(
    jobBlock,
    /cancel-in-progress:\s*\$\{\{\s*github\.event_name == 'push' && github\.ref_type == 'branch' && inputs\.expected_release_tag == ''\s*\}\}/
  )
})

test('website build receives a GitHub token for release API requests', async () => {
  const workflow = await readFile(workflowUrl, 'utf8')

  assert.match(workflow, /GITHUB_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/)
})

test('website deploy push trigger excludes root package manifests', async () => {
  const workflow = (await readFile(workflowUrl, 'utf8')).replace(/\r\n/g, '\n')
  const pushBlock = workflow.slice(workflow.indexOf('on:'), workflow.indexOf('\njobs:\n'))

  assert.doesNotMatch(pushBlock, /'package\.json'/)
  assert.doesNotMatch(pushBlock, /'pnpm-lock\.yaml'/)
})

test('website deploy verifies SEO output and enforces REQUIRED_STABLE_RELEASE (0.12.0) gate before publishing', async () => {
  const workflow = (await readFile(workflowUrl, 'utf8')).replace(/\r\n/g, '\n')

  assert.match(workflow, /verify:seo/)
  assert.match(workflow, /0\.12\.0/)
  assert.match(workflow, /if:\s*steps\.release_gate\.outputs\.publish\s*==\s*'true'/)
})

test('website deploy surfaces explicit warning on push and hard error on strict release/call/dispatch when publish=false', async () => {
  const workflow = (await readFile(workflowUrl, 'utf8')).replace(/\r\n/g, '\n')

  assert.match(workflow, /if:\s*steps\.release_gate\.outputs\.publish\s*!=\s*'true'/)
  // Guard against branching on EVENT_NAME == 'push': workflow_call from push:tags inherits event_name=push
  assert.match(
    workflow,
    /STRICT_GATE:\s*\$\{\{\s*github\.event_name == 'release' \|\| inputs\.strict_release_gate == true\s*\}\}/
  )
  assert.match(workflow, /if \[\[ "\$STRICT_GATE" == "true" \]\]/)
  assert.match(workflow, /::warning::/)
  assert.match(workflow, /::error::/)
  assert.match(workflow, /NOT PUBLISHED/)
  assert.match(workflow, /GITHUB_STEP_SUMMARY/)
  assert.match(workflow, /exit 1/)
})
