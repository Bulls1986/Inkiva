import fs from 'node:fs/promises'
import fsConstants from 'node:fs'
import path from 'node:path'
import { ipcMain } from 'electron'
import pandoc from '../utils/pandoc'

const ALLOWED_CMD_NAMES = new Set(['pandoc', 'picgo', 'piclist', 'typst'])

const isExecutableAsync = async(candidate: string): Promise<boolean> => {
  try {
    const stat = await fs.stat(candidate)
    if (!stat.isFile()) return false
    if (process.platform === 'win32') {
      const ext = path.extname(candidate).toLowerCase()
      const exts = (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM')
        .split(';')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
      return exts.includes(ext)
    }
    await fs.access(candidate, fsConstants.constants.X_OK)
    return true
  } catch {
    return false
  }
}

const findExecutableOnPathAsync = async(name: string): Promise<boolean> => {
  const pathEnv = process.env.PATH || ''
  const dirs = pathEnv.split(path.delimiter).map((d) => d.replace(/^"|"$/g, '').trim()).filter(Boolean)
  const suffixes = process.platform === 'win32'
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').map((e) => e.trim()).filter(Boolean)
    : ['']
  for (const dir of dirs) {
    for (const suffix of suffixes) {
      if (await isExecutableAsync(path.join(dir, `${name}${suffix}`))) {
        return true
      }
    }
  }
  return false
}

export const registerCmdHandlers = (): void => {
  ipcMain.handle('mt::cmd::exists', async(_event, name: string) => {
    try {
      if (typeof name !== 'string' || !ALLOWED_CMD_NAMES.has(name)) {
        return false
      }
      if (name === 'pandoc' && pandoc.exists()) return true
      if (await findExecutableOnPathAsync(name)) return true

      if (name === 'picgo' && process.platform === 'darwin') {
        const commonPaths = [
          '/usr/local/bin/picgo',
          '/opt/homebrew/bin/picgo',
          `${process.env.HOME}/.npm-global/bin/picgo`,
          `${process.env.HOME}/.npm/bin/picgo`,
          '/usr/local/lib/node_modules/.bin/picgo'
        ]
        for (const p of commonPaths) {
          if (await isExecutableAsync(p)) return true
        }
      }
      return false
    } catch {
      return false
    }
  })
}
