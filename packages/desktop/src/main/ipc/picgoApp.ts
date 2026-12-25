import http from 'http'
import https from 'https'
import path from 'path'
import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs-extra'
import type { PicListStatusResult } from '@shared/types/uploader'

export const PICGO_SERVER_HOST = '127.0.0.1'
export const PICGO_SERVER_PORT = 36677
export const PICGO_SERVER_URL = `http://${PICGO_SERVER_HOST}:${PICGO_SERVER_PORT}`
export const PICLIST_DEFAULT_PORT = 36677
export const PICLIST_DEFAULT_SERVER_URL = `http://${PICGO_SERVER_HOST}:${PICLIST_DEFAULT_PORT}`

const REQUEST_TIMEOUT_MS = 10000
const MAX_PICGO_RESPONSE_BYTES = 1024 * 1024
const STARTUP_TIMEOUT_MS = 10000
const STARTUP_POLL_INTERVAL_MS = 250

const normalizePathForComparison = (value: string): string => {
  return value.trim().replace(/[\\/]+$/, '').replaceAll('\\', '/').toLowerCase()
}

const uniquePaths = (paths: string[]): string[] => {
  const seen = new Set<string>()
  return paths.filter((value) => {
    if (!value) return false
    const normalized = normalizePathForComparison(value)
    if (seen.has(normalized)) return false
    seen.add(normalized)
    return true
  })
}

export const buildLocalPiclistServerUrl = (port: number | string = PICLIST_DEFAULT_PORT): string => {
  const numeric = typeof port === 'number' ? port : Number(String(port).trim())
  if (!Number.isInteger(numeric) || numeric < 1 || numeric > 65535) {
    throw new Error(`Invalid PicList local port: ${String(port)} (expected 1-65535).`)
  }
  return `http://${PICGO_SERVER_HOST}:${numeric}`
}

/**
 * The path shown by default in the settings page follows the path used by the
 * standard PicGo desktop installation. The actual launcher also probes the
 * per-user Windows location because PicGo's installer allows users to change
 * the installation directory.
 */
export const getDefaultPicgoAppPath = (platform: NodeJS.Platform = process.platform): string => {
  if (platform === 'win32') return String.raw`C:\Program Files\PicGo\PicGo.exe`
  if (platform === 'darwin') return '/Applications/PicGo.app/Contents/MacOS/PicGo'
  return ''
}

export const getDefaultPiclistAppPath = (platform: NodeJS.Platform = process.platform): string => {
  if (platform === 'win32') return String.raw`C:\Program Files\PicList\PicList.exe`
  if (platform === 'darwin') return '/Applications/PicList.app/Contents/MacOS/PicList'
  return ''
}

interface DesktopAppCandidateSpec {
  appName: 'PicGo' | 'PicList'
  exeName: string
  macBundleName: string
  getDefaultPath: (platform?: NodeJS.Platform) => string
}

const PICGO_APP_SPEC: DesktopAppCandidateSpec = {
  appName: 'PicGo',
  exeName: 'PicGo.exe',
  macBundleName: 'PicGo.app',
  getDefaultPath: getDefaultPicgoAppPath
}

const PICLIST_APP_SPEC: DesktopAppCandidateSpec = {
  appName: 'PicList',
  exeName: 'PicList.exe',
  macBundleName: 'PicList.app',
  getDefaultPath: getDefaultPiclistAppPath
}

const getDesktopAppPathCandidates = (
  configuredPath: string,
  spec: DesktopAppCandidateSpec
): string[] => {
  const configured = configuredPath.trim()
  const candidates = configured ? [configured] : []
  const defaultPath = spec.getDefaultPath()

  // A non-default user path is authoritative. Do not silently launch another
  // installation when that explicitly configured path is unavailable.
  if (configured && normalizePathForComparison(configured) !== normalizePathForComparison(defaultPath)) {
    return uniquePaths(candidates)
  }

  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles
    const programFilesX86 = process.env['ProgramFiles(x86)']
    const localAppData = process.env.LOCALAPPDATA
    const programW6432 = process.env.ProgramW6432

    candidates.push(defaultPath)
    if (programFiles) candidates.push(path.join(programFiles, spec.appName, spec.exeName))
    if (programW6432) candidates.push(path.join(programW6432, spec.appName, spec.exeName))
    if (programFilesX86) candidates.push(path.join(programFilesX86, spec.appName, spec.exeName))
    if (localAppData) {
      candidates.push(path.join(localAppData, 'Programs', spec.appName, spec.exeName))
      candidates.push(path.join(localAppData, spec.appName, spec.exeName))
    }
  } else if (process.platform === 'darwin') {
    const bundleStem = spec.macBundleName.replace(/\.app$/i, '')
    candidates.push(defaultPath)
    if (process.env.HOME) {
      candidates.push(path.join(process.env.HOME, 'Applications', spec.macBundleName, 'Contents', 'MacOS', bundleStem))
    }
    // Allow the macOS application bundle itself to be selected from the
    // settings page; launchDesktopApp converts it to an `open -a` invocation.
    candidates.push(path.join('/Applications', spec.macBundleName))
  }

  return uniquePaths(candidates)
}

const getErrorMessage = (value: unknown, fallback: string): string => {
  if (value instanceof Error && value.message) return value.message
  if (typeof value === 'string' && value.trim()) return value.trim()
  return fallback
}

const requestPicgoServer = async(
  serverUrl: string,
  endpoint: string,
  method: 'GET' | 'POST',
  body?: string
): Promise<unknown> => {
  const url = new URL(endpoint, serverUrl.endsWith('/') ? serverUrl : `${serverUrl}/`)
  const transport = url.protocol === 'https:' ? https : http

  return new Promise((resolve, reject) => {
    const request = transport.request(
      url,
      {
        method,
        headers: {
          Accept: 'application/json',
          ...(body
            ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(body)
            }
            : {})
        }
      },
      (response) => {
        let raw = ''
        let receivedBytes = 0
        let aborted = false
        response.setEncoding('utf8')
        response.on('data', (chunk: string) => {
          if (aborted) return
          receivedBytes += Buffer.byteLength(chunk, 'utf8')
          if (receivedBytes > MAX_PICGO_RESPONSE_BYTES) {
            aborted = true
            request.destroy(new Error('PicGo Server response exceeded 1 MB limit'))
            return
          }
          raw += chunk
        })
        response.once('end', () => {
          if (aborted) return
          const statusCode = response.statusCode || 0
          if (statusCode < 200 || statusCode >= 300) {
            let detail = raw.trim()
            try {
              const parsed = JSON.parse(detail) as { message?: unknown }
              detail = getErrorMessage(parsed.message, detail)
            } catch {
              // Keep the raw response when the server did not return JSON.
            }
            detail = detail ? `: ${detail.slice(0, 300)}` : ''
            reject(new Error(`PicGo Server returned HTTP ${statusCode}${detail}`))
            return
          }

          if (!raw.trim()) {
            resolve(null)
            return
          }

          try {
            resolve(JSON.parse(raw))
          } catch {
            resolve(raw)
          }
        })
      }
    )

    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      request.destroy(new Error('PicGo Server request timed out'))
    })
    request.once('error', reject)
    if (body) request.write(body)
    request.end()
  })
}

export const isPicgoServerAvailable = async(serverUrl: string = PICGO_SERVER_URL): Promise<boolean> => {
  try {
    await requestPicgoServer(serverUrl, '/heartbeat', 'POST')
    return true
  } catch {
    return false
  }
}

const launchDesktopApp = async(appPath: string): Promise<void> => {
  const isMacApplicationBundle = process.platform === 'darwin' && appPath.toLowerCase().endsWith('.app')
  const command = isMacApplicationBundle ? 'open' : appPath
  const args = isMacApplicationBundle ? ['-a', appPath] : []

  await new Promise<void>((resolve, reject) => {
    let settled = false
    let child: ChildProcess
    try {
      // Passing the executable and arguments separately with shell: false
      // avoids invoking a shell with a user-controlled path.
      child = spawn(command, args, { detached: true, stdio: 'ignore', shell: false })
    } catch (error) {
      reject(error)
      return
    }

    child.once('error', (error) => {
      if (!settled) {
        settled = true
        reject(error)
      }
    })
    child.once('spawn', () => {
      settled = true
      child.unref()
      resolve()
    })
  })
}

const resolveDesktopAppPath = (
  configuredPath: string,
  spec: DesktopAppCandidateSpec
): string | null => {
  for (const candidate of getDesktopAppPathCandidates(configuredPath, spec)) {
    try {
      if (fs.pathExistsSync(candidate)) return candidate
    } catch {
      // Continue probing the other standard locations.
    }
  }
  return null
}

export const resolvePiclistAppPath = (configuredPath: string = ''): string | null => {
  return resolveDesktopAppPath(configuredPath, PICLIST_APP_SPEC)
}

const delay = (milliseconds: number): Promise<void> => {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

const startServerPromises = new Map<string, Promise<void>>()

const startDesktopServerAndWait = async(
  configuredPath: string,
  serverUrl: string,
  spec: DesktopAppCandidateSpec
): Promise<void> => {
  const appPath = resolveDesktopAppPath(configuredPath, spec)
  if (!appPath) {
    throw new Error(
      `${spec.appName} App executable not found. Please set ${spec.appName} Path (default: ${spec.getDefaultPath() || 'not available on this platform'}).`
    )
  }

  await launchDesktopApp(appPath)

  const deadline = Date.now() + STARTUP_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (await isPicgoServerAvailable(serverUrl)) return
    await delay(STARTUP_POLL_INTERVAL_MS)
  }

  throw new Error(`${spec.appName} Server did not become available at ${serverUrl}.`)
}

const ensureDesktopServer = async(
  configuredPath: string,
  serverUrl: string,
  spec: DesktopAppCandidateSpec
): Promise<void> => {
  if (await isPicgoServerAvailable(serverUrl)) return

  const promiseKey = `${spec.appName}:${serverUrl}`
  let pending = startServerPromises.get(promiseKey)
  if (!pending) {
    pending = startDesktopServerAndWait(configuredPath, serverUrl, spec).finally(() => {
      startServerPromises.delete(promiseKey)
    })
    startServerPromises.set(promiseKey, pending)
  }
  return pending
}

/**
 * Make sure the PicGo Server is ready before an upload request is sent.
 * Concurrent paste operations share one startup promise so they cannot spawn
 * multiple PicGo App instances.
 */
export const ensurePicgoServer = async(
  configuredPath: string = '',
  serverUrl: string = PICGO_SERVER_URL
): Promise<void> => {
  return ensureDesktopServer(configuredPath, serverUrl, PICGO_APP_SPEC)
}

export const ensurePiclistServer = async(
  configuredPath: string = '',
  serverUrl: string = PICLIST_DEFAULT_SERVER_URL
): Promise<void> => {
  return ensureDesktopServer(configuredPath, serverUrl, PICLIST_APP_SPEC)
}

interface PicgoUploadResponse {
  success?: unknown
  result?: unknown
  message?: unknown
}

const getPicgoUploadUrl = (payload: unknown): string => {
  if (!payload || typeof payload !== 'object') {
    throw new Error('PicGo Server returned an invalid response.')
  }

  const response = payload as PicgoUploadResponse
  if (response.success !== true) {
    throw new Error(getErrorMessage(response.message, 'PicGo upload failed.'))
  }

  const result = Array.isArray(response.result) ? response.result[0] : response.result
  if (typeof result !== 'string' || !result.trim()) {
    throw new Error('PicGo Server returned no image URL.')
  }
  return result.trim()
}

export const uploadByPicgoApp = async(
  localPath: string,
  configuredPath: string = '',
  serverUrl: string = PICGO_SERVER_URL
): Promise<string> => {
  await ensurePicgoServer(configuredPath, serverUrl)
  const response = await requestPicgoServer(
    serverUrl,
    '/upload',
    'POST',
    JSON.stringify({ list: [localPath] })
  )
  return getPicgoUploadUrl(response)
}

export const uploadByPiclistHttp = async(
  localPath: string,
  port: number | string = PICLIST_DEFAULT_PORT,
  configuredPath: string = ''
): Promise<string> => {
  const serverUrl = buildLocalPiclistServerUrl(port)
  await ensurePiclistServer(configuredPath, serverUrl)
  const response = await requestPicgoServer(
    serverUrl,
    '/upload',
    'POST',
    JSON.stringify({ list: [localPath] })
  )
  return getPicgoUploadUrl(response)
}

export const probePiclistStatus = async(
  mode: 'http' | 'cli' = 'http',
  port: number | string = PICLIST_DEFAULT_PORT,
  configuredPath: string = ''
): Promise<PicListStatusResult> => {
  const serverUrl = buildLocalPiclistServerUrl(port)
  const [httpReachable, executablePath] = await Promise.all([
    mode === 'http' ? isPicgoServerAvailable(serverUrl) : Promise.resolve(false),
    Promise.resolve(resolvePiclistAppPath(configuredPath))
  ])
  return {
    mode,
    httpReachable,
    executableFound: Boolean(executablePath),
    executablePath,
    serverUrl: `${serverUrl}/upload`
  }
}
