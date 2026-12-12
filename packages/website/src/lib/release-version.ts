export interface GitHubRelease {
  tag_name: string
  draft: boolean
  prerelease: boolean
  published_at: string | null
}

const RELEASES_URL = 'https://api.github.com/repos/Bulls1986/Inkiva/releases?per_page=100'

/**
 * Minimum published stable release required before deploying v0.12.0 marketing
 * and comparison updates live to production GitHub Pages.
 */
export const REQUIRED_STABLE_RELEASE = '0.12.0'

function parseStableSemverTuple(rawTag: string): [number, number, number] | null {
  const cleaned = rawTag.trim().replace(/^v/i, '')
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(cleaned)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function isDeployReleaseReady(
  releaseTag: string,
  requiredStableRelease: string = REQUIRED_STABLE_RELEASE
): boolean {
  const current = parseStableSemverTuple(releaseTag)
  const required = parseStableSemverTuple(requiredStableRelease)
  if (!current || !required) return false

  for (let i = 0; i < 3; i += 1) {
    if (current[i] > required[i]) return true
    if (current[i] < required[i]) return false
  }
  return true
}

export function selectLatestPublishedReleaseTag(releases: readonly GitHubRelease[]): string {
  const published = releases
    .filter((release) => !release.draft && !release.prerelease && release.published_at && release.tag_name.trim())
    .sort((left, right) => Date.parse(right.published_at!) - Date.parse(left.published_at!))

  const latest = published[0]
  if (!latest) {
    throw new Error('No published Inkiva release found')
  }

  return latest.tag_name.trim()
}

interface FetchReleaseOptions {
  token?: string
  fetchImpl?: typeof fetch
}

export async function fetchLatestPublishedReleaseTag({
  token,
  fetchImpl = fetch
}: FetchReleaseOptions = {}): Promise<string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  }

  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  const response = await fetchImpl(RELEASES_URL, { headers })
  if (!response.ok) {
    throw new Error(`Failed to fetch Inkiva releases from GitHub: ${response.status} ${response.statusText}`)
  }

  const releases: unknown = await response.json()
  if (!Array.isArray(releases)) {
    throw new Error('GitHub releases response is not an array')
  }

  return selectLatestPublishedReleaseTag(releases as GitHubRelease[])
}
