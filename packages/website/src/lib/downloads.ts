import { INKIVA_RELEASE_VERSION, INKIVA_RELEASE_VERSION_LABEL } from './version'

export const DOWNLOAD_BASE_URL = 'https://dl.inkiva.net'

const releaseTag = INKIVA_RELEASE_VERSION_LABEL
const releaseVersion = INKIVA_RELEASE_VERSION
const releaseAssetBase = `${DOWNLOAD_BASE_URL}/releases/${releaseTag}`

export const DOWNLOAD = {
  baseUrl: DOWNLOAD_BASE_URL,
  releases: 'https://github.com/Bulls1986/Inkiva/releases',
  checksums: `${releaseAssetBase}/SHA256SUMS.txt`,
  repo: 'https://github.com/Bulls1986/Inkiva',
  contributing: 'https://github.com/Bulls1986/Inkiva/blob/develop/.github/CONTRIBUTING.md',
  issues: 'https://github.com/Bulls1986/Inkiva/issues'
} as const

export const DOWNLOAD_TARGETS = [
  {
    id: 'windows-x64',
    label: 'Windows x64',
    detail: '64-bit installer (.exe)',
    detailZh: '64 位安装程序（.exe）',
    href: `${releaseAssetBase}/inkiva-win-x64-${releaseVersion}-setup.exe`
  },
  {
    id: 'macos-x64',
    label: 'macOS Intel',
    detail: 'Installer for Intel Macs (.dmg)',
    detailZh: 'Intel 芯片安装包（.dmg）',
    href: `${releaseAssetBase}/inkiva-mac-x64-${releaseVersion}.dmg`
  },
  {
    id: 'macos-arm64',
    label: 'macOS Apple Silicon',
    detail: 'Installer for Apple silicon (.dmg)',
    detailZh: 'Apple 芯片安装包（.dmg）',
    href: `${releaseAssetBase}/inkiva-mac-arm64-${releaseVersion}.dmg`
  }
] as const
