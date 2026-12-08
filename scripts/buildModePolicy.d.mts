export function isSensitivePackagingPath(filePath: string): boolean
export function decideBuildMode(input?: {
  eventName?: string
  labels?: string[]
  changedFiles?: string[]
}): { fullPackage: boolean; reason: string }
