import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { ipcMain, shell, clipboard } from 'electron'
import log from 'electron-log'
import { isDangerousExecutableFile } from 'common/filesystem/paths'
import { guessFilePathFromClipboard } from '../utils/clipboard'

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

export const isAllowedExternalUrl = (url: unknown): url is string => {
  if (typeof url !== 'string' || !url.trim()) return false
  try {
    const parsed = new URL(url)
    return ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol.toLowerCase())
  } catch {
    return false
  }
}

const isValidAbsolutePath = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  !value.includes('\0') &&
  path.isAbsolute(value)

export const registerShellHandlers = (): void => {
  ipcMain.handle('mt::shell::open-external', async(_e, url: unknown) => {
    if (!isAllowedExternalUrl(url)) {
      log.warn('Blocked disallowed shell.openExternal URL:', url)
      return false
    }
    try {
      await shell.openExternal(url)
      return true
    } catch (err) {
      log.error('shell.openExternal failed:', err)
      return false
    }
  })
  ipcMain.on('mt::shell::open-external', (_e, url: unknown) => {
    if (!isAllowedExternalUrl(url)) {
      log.warn('Blocked disallowed shell.openExternal URL:', url)
      return
    }
    shell.openExternal(url).catch((err) => log.error('shell.openExternal failed:', err))
  })
  ipcMain.on('mt::shell::show-item', (_e, fullPath: unknown) => {
    if (!isValidAbsolutePath(fullPath)) {
      log.warn('Blocked invalid shell.showItemInFolder target')
      return
    }
    try {
      shell.showItemInFolder(fullPath)
    } catch (err) {
      log.error('shell.showItemInFolder failed:', err)
    }
  })
  ipcMain.handle('mt::shell::open-path', async(_e, fullPath: unknown) => {
    if (!isValidAbsolutePath(fullPath)) {
      log.warn('Blocked invalid shell.openPath target')
      return 'Invalid path'
    }
    const resolvedPath = path.resolve(fullPath)
    const realPath = await fsPromises.realpath(resolvedPath).catch(() => resolvedPath)
    if (
      isDangerousExecutableFile(fullPath) ||
      isDangerousExecutableFile(resolvedPath) ||
      isDangerousExecutableFile(realPath)
    ) {
      log.warn('Blocked dangerous executable shell.openPath target:', fullPath)
      return 'Blocked executable file'
    }
    try {
      return await shell.openPath(realPath)
    } catch (err) {
      log.error('shell.openPath failed:', err)
      return String(err instanceof Error ? err.message : err)
    }
  })

  ipcMain.on('mt::clipboard::write-text', (_e, text: string) => {
    void clipboard.writeText(text).catch((err) => {
      log.error('clipboard.writeText failed:', err)
    })
  })
  ipcMain.handle('mt::clipboard::read-text', async() => {
    try {
      return await clipboard.readText()
    } catch {
      return ''
    }
  })

  ipcMain.handle('mt::clipboard::guess-file-path', async() => {
    try {
      return await guessFilePathFromClipboard(clipboard)
    } catch (err) {
      log.error('clipboard.guess-file-path failed:', err)
      return ''
    }
  })
}
