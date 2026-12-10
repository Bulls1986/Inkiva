export type CliInstallState = 'not-installed' | 'installed' | 'broken-path' | 'conflict'

export type MacLaunchRestriction = 'dmg-mounted' | 'app-translocation'

export type CliTargetScope = 'user' | 'system'

export interface CliInstallStatus {
  platform: NodeJS.Platform
  status: CliInstallState
  targetPath: string
  execPath: string
  resolvedTarget?: string
  restriction?: MacLaunchRestriction | null
}

export interface CliInstallOptions {
  targetScope?: CliTargetScope
  confirmShellProfileUpdate?: boolean
}

export interface CliActionResult {
  ok: boolean
  status: CliInstallState
  targetPath: string
  code?: 'dmg-mounted' | 'app-translocation' | 'conflict' | 'permission-required' | 'unsupported'
  message: string
  manualCommand?: string
  profileUpdated?: boolean
}
