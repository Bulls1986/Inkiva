import { appendFileSync } from 'node:fs'
import {
  REQUIRED_STABLE_RELEASE,
  fetchLatestPublishedReleaseTag,
  isDeployReleaseReady
} from '../src/lib/release-version'

async function main() {
  const tag =
    process.env.INKIVA_RELEASE_VERSION_LABEL?.trim() ||
    (await fetchLatestPublishedReleaseTag({ token: process.env.GITHUB_TOKEN }))

  const publish = isDeployReleaseReady(tag, REQUIRED_STABLE_RELEASE)
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `publish=${publish ? 'true' : 'false'}\n`)
    appendFileSync(process.env.GITHUB_OUTPUT, `release_tag=${tag}\n`)
    appendFileSync(process.env.GITHUB_OUTPUT, `required_release=${REQUIRED_STABLE_RELEASE}\n`)
  }

  console.log(
    `[deploy-gate] latest=${tag} required>=${REQUIRED_STABLE_RELEASE} publish=${publish}`
  )
}

void main()
