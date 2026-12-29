import { appendFileSync } from 'node:fs'
import {
  REQUIRED_STABLE_RELEASE,
  fetchLatestPublishedReleaseTag,
  isDeployReleaseReady
} from '../src/lib/release-version'

const DEFAULT_DOWNLOAD_BASE_URL = 'https://dl.inkiva.net'

const probeDownloadArtifacts = async (
  tag: string,
  baseUrl: string
): Promise<{ ok: boolean; failures: string[] }> => {
  const version = tag.replace(/^v/, '')
  const urls = [
    `${baseUrl}/releases/${tag}/inkiva-win-x64-${version}-setup.exe`,
    `${baseUrl}/releases/${tag}/inkiva-mac-arm64-${version}.dmg`,
    `${baseUrl}/releases/${tag}/inkiva-mac-x64-${version}.dmg`
  ]
  const failures: string[] = []
  for (const url of urls) {
    try {
      const response = await fetch(url, {
        method: 'HEAD',
        signal: AbortSignal.timeout(15_000)
      })
      if (!response.ok) {
        failures.push(`${url} -> HTTP ${response.status}`)
      }
    } catch (error) {
      failures.push(`${url} -> ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { ok: failures.length === 0, failures }
}

async function main() {
  const tag =
    process.env.INKIVA_RELEASE_VERSION_LABEL?.trim() ||
    (await fetchLatestPublishedReleaseTag({ token: process.env.GITHUB_TOKEN }))

  let publish = isDeployReleaseReady(tag, REQUIRED_STABLE_RELEASE)
  const skipR2Probe = process.env.SKIP_R2_DOWNLOAD_PROBE === 'true'
  const downloadBaseUrl = (process.env.R2_PUBLIC_BASE_URL?.trim() || DEFAULT_DOWNLOAD_BASE_URL)
    .replace(/\/+$/, '')

  if (publish && !skipR2Probe) {
    const probe = await probeDownloadArtifacts(tag, downloadBaseUrl)
    if (!probe.ok) {
      console.error(`[deploy-gate] R2 download probe failed: ${probe.failures.join('; ')}`)
      publish = false
    } else {
      console.log(`[deploy-gate] R2 download probe passed for ${tag} (${downloadBaseUrl})`)
    }
  }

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
