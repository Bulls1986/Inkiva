// Pure policy helper used by `.github/workflows/build.yml` (detect-mode)
// and unit-tested by `packages/desktop/test/unit/specs/ci-build-mode.spec.ts`.

const SENSITIVE_PACKAGING_PATTERNS = [
  /^packages\/desktop\/electron-builder[^/]*$/,
  /^packages\/desktop\/build\//,
  /^packages\/desktop\/patches\//,
  /^scripts\/.*Package/,
  /^scripts\/.*Release/,
  /^scripts\/verifyUpdateArtifacts/,
  /^scripts\/postinstall(?:\.ts)?$/,
  /^scripts\/buildModePolicy\.mjs$/,
  /^\.github\/workflows\/build\.yml$/,
  /^\.github\/workflows\/release\.yml$/
]

const TEST_FILE_PATTERN = /\.(?:test|spec)\.[cm]?[jt]sx?$/

/**
 * Return true when `filePath` touches packaging, native rebuild, or release scripts/configs.
 * @param {string} filePath
 * @returns {boolean}
 */
export const isSensitivePackagingPath = (filePath) => {
  if (typeof filePath !== 'string' || filePath.length === 0) return false
  const normalized = filePath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (TEST_FILE_PATTERN.test(normalized)) return false
  return SENSITIVE_PACKAGING_PATTERNS.some((pattern) => pattern.test(normalized))
}

/**
 * Decide whether PR Build should execute full installer packaging and smoke jobs.
 * @param {{ eventName?: string; labels?: string[]; changedFiles?: string[] }} input
 * @returns {{ fullPackage: boolean; reason: string }}
 */
export const decideBuildMode = ({ eventName = '', labels = [], changedFiles = [] } = {}) => {
  if (eventName === 'push' || eventName === 'workflow_dispatch') {
    return { fullPackage: true, reason: `event:${eventName}` }
  }

  if (Array.isArray(labels) && labels.includes('build-installers')) {
    return { fullPackage: true, reason: 'label:build-installers' }
  }

  if (Array.isArray(changedFiles)) {
    const matched = changedFiles.find((file) => isSensitivePackagingPath(file))
    if (matched) {
      return { fullPackage: true, reason: `path:${matched}` }
    }
  }

  return { fullPackage: false, reason: 'compile-only-pr' }
}
