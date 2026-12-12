export const UMAMI_SCRIPT_URL = 'https://cloud.umami.is/script.js'

export interface UmamiScriptConfig {
  src: string
  websiteId: string
  doNotTrack: 'true'
}

/**
 * Return Umami Cloud script configuration only when NEXT_PUBLIC_UMAMI_WEBSITE_ID
 * is explicitly set. Leaves static HTML completely free of analytics scripts
 * and external requests when unconfigured.
 */
export function getUmamiScriptConfig(
  websiteId: string | undefined = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID
): UmamiScriptConfig | null {
  const trimmed = websiteId?.trim()
  if (!trimmed) return null
  return {
    src: UMAMI_SCRIPT_URL,
    websiteId: trimmed,
    doNotTrack: 'true'
  }
}
