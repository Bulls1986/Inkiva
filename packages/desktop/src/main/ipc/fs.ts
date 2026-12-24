import fs from 'fs-extra'
import path from 'node:path'
import { statSync, constants, type Stats } from 'fs'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { isFile as commonIsFile, isDirectory as commonIsDirectory } from 'common/filesystem'
import { MARKDOWN_EXTENSIONS } from 'common/filesystem/paths'
import {
  readCompareMarkdownFile,
  readCompareMarkdownPair
} from '../filesystem/compareRead'
import {
  copyImageUniqueToDir,
  saveImageUniqueToDir,
  type CopyImageUniqueInput,
  type SaveImageUniqueInput
} from './imageFileOperations'

const isFilesystemRootPath = (rawPath: string, resolvedPath: string): boolean => {
  const trimmed = rawPath.trim()
  if (/^[A-Za-z]:[\\/]*$/.test(trimmed)) return true
  if (/^[/\\]+$/.test(trimmed)) return true
  return path.parse(resolvedPath).root === resolvedPath
}

export const assertValidFsPath = (rawPath: unknown, label = 'path'): string => {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    throw new Error(`Invalid filesystem ${label}: path must be a non-empty string`)
  }
  if (rawPath.includes('\0')) {
    throw new Error(`Invalid filesystem ${label}: null bytes are not allowed`)
  }
  if (isFilesystemRootPath(rawPath, rawPath)) {
    throw new Error(`Invalid filesystem ${label}: root path is not allowed`)
  }
  if (!path.isAbsolute(rawPath)) {
    throw new Error(`Invalid filesystem ${label}: path must be absolute`)
  }
  const resolved = path.resolve(rawPath)
  if (isFilesystemRootPath(rawPath, resolved)) {
    throw new Error(`Invalid filesystem ${label}: root path is not allowed`)
  }
  return resolved
}

interface SerializedStat {
  size: number
  mtimeMs: number
  ctimeMs: number
  isFile: boolean
  isDirectory: boolean
  isSymbolicLink: boolean
}

const serializeStat = (stats: Stats): SerializedStat => ({
  size: stats.size,
  mtimeMs: stats.mtimeMs,
  ctimeMs: stats.ctimeMs,
  isFile: stats.isFile(),
  isDirectory: stats.isDirectory(),
  isSymbolicLink: stats.isSymbolicLink()
})

const toBuffer = (data: unknown): unknown => {
  if (data == null) return data
  if (Buffer.isBuffer(data)) return data
  if (data instanceof Uint8Array) return Buffer.from(data)
  if (typeof data === 'string') return data
  if (
    typeof data === 'object' &&
    data !== null &&
    (data as { type?: string }).type === 'Buffer' &&
    Array.isArray((data as { data?: unknown }).data)
  ) {
    return Buffer.from((data as { data: number[] }).data)
  }
  return data
}

export const registerFsHandlers = (): void => {
  ipcMain.handle('mt::fs::is-file', (_e, p: string) =>
    commonIsFile(assertValidFsPath(p, 'file path'))
  )
  ipcMain.handle('mt::fs::is-directory', (_e, p: string) =>
    commonIsDirectory(assertValidFsPath(p, 'directory path'))
  )
  ipcMain.handle('mt::fs::copy', async(_e, src: string, dest: string) =>
    fs.copy(assertValidFsPath(src, 'source path'), assertValidFsPath(dest, 'destination path'))
  )
  // Image imports must not replace existing assets, even if two windows race.
  ipcMain.handle('mt::fs::copy-new', async(_e, src: string, dest: string) =>
    fs.copy(assertValidFsPath(src, 'source path'), assertValidFsPath(dest, 'destination path'), {
      overwrite: false,
      errorOnExist: true
    })
  )
  ipcMain.handle('mt::fs::ensure-dir', async(_e, p: string) =>
    fs.ensureDir(assertValidFsPath(p, 'directory path'))
  )

  ipcMain.handle('mt::fs::output-file', async(_e, p: string, data: unknown) =>
    fs.outputFile(
      assertValidFsPath(p, 'file path'),
      toBuffer(data) as string | NodeJS.ArrayBufferView
    )
  )
  ipcMain.handle('mt::fs::move', async(_e, src: string, dest: string) =>
    fs.move(assertValidFsPath(src, 'source path'), assertValidFsPath(dest, 'destination path'), {
      overwrite: false
    })
  )
  ipcMain.handle('mt::fs::stat', async(_e, p: string) =>
    serializeStat(await fs.stat(assertValidFsPath(p, 'path')))
  )

  ipcMain.handle('mt::fs::write-file', async(_e, p: string, data: unknown) =>
    fs.writeFile(
      assertValidFsPath(p, 'file path'),
      toBuffer(data) as string | NodeJS.ArrayBufferView
    )
  )
  ipcMain.handle('mt::fs::write-file-new', async(_e, p: string, data: unknown) =>
    fs.writeFile(
      assertValidFsPath(p, 'file path'),
      toBuffer(data) as string | NodeJS.ArrayBufferView,
      { flag: 'wx' }
    )
  )
  ipcMain.handle('mt::fs::save-image-unique', (_e, input: SaveImageUniqueInput) =>
    saveImageUniqueToDir(input)
  )
  ipcMain.handle('mt::fs::copy-image-unique', (_e, input: CopyImageUniqueInput) =>
    copyImageUniqueToDir(input)
  )
  ipcMain.handle('mt::fs::read-file', async(_e, p: string, encoding?: BufferEncoding) => {
    const buf = await fs.readFile(assertValidFsPath(p, 'file path'), encoding)
    return buf
  })
  ipcMain.handle('mt::fs::read-compare-file', (_e, filePath: string) =>
    readCompareMarkdownFile(filePath)
  )
  ipcMain.handle('mt::fs::read-compare-pair', (_e, leftPath: string, rightPath: string) =>
    readCompareMarkdownPair(leftPath, rightPath)
  )
  ipcMain.handle('mt::fs::pick-markdown-file', async(e, defaultPath?: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options: Electron.OpenDialogOptions = {
      properties: ['openFile'],
      defaultPath: defaultPath || undefined,
      filters: [
        {
          name: 'Markdown',
          extensions: [...MARKDOWN_EXTENSIONS]
        },
        {
          name: 'All Files',
          extensions: ['*']
        }
      ]
    }
    const { canceled, filePaths } = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (canceled || !Array.isArray(filePaths) || filePaths.length === 0) {
      return null
    }
    return filePaths[0] ?? null
  })
  ipcMain.handle('mt::fs::path-exists', (_e, p: string) =>
    fs.pathExists(assertValidFsPath(p, 'path'))
  )
  ipcMain.handle('mt::fs::unlink', async(_e, p: string) =>
    fs.unlink(assertValidFsPath(p, 'file path'))
  )
  ipcMain.handle('mt::fs::readdir', (_e, p: string) =>
    fs.readdir(assertValidFsPath(p, 'directory path'))
  )
  ipcMain.handle('mt::fs::is-executable', (_e, p: string) => {
    const validPath = assertValidFsPath(p, 'file path')
    try {
      const stat = statSync(validPath)
      if (process.platform === 'win32') return stat.isFile()
      return (
        stat.isFile() &&
        (stat.mode & (constants.S_IXUSR | constants.S_IXGRP | constants.S_IXOTH)) !== 0
      )
    } catch {
      return false
    }
  })
}
