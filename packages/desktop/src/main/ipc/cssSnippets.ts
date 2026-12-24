import fs from 'node:fs/promises'
import path from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { CssSnippetsService, assertSafeSnippetFileName } from '../cssSnippets/cssSnippetsService'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'
import type { CssSnippetSaveInput } from '@shared/types/cssSnippets'

let cachedService: CssSnippetsService | null = null

export const getCssSnippetsService = (): CssSnippetsService => {
  if (!cachedService) {
    cachedService = new CssSnippetsService(app.getPath('userData'))
  }
  return cachedService
}

const broadcastSnippetsUpdated = async(): Promise<void> => {
  const items = await getCssSnippetsService().listSnippets()
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send('mt::css-snippets-updated', items)
    }
  }
}

export const registerCssSnippetsHandlers = (): void => {
  ipcMain.handle('mt::css-snippets::list', async() => {
    return getCssSnippetsService().listSnippets()
  })

  ipcMain.handle('mt::css-snippets::save', async(_event, input: CssSnippetSaveInput) => {
    const item = await getCssSnippetsService().saveSnippet(input)
    await broadcastSnippetsUpdated()
    return item
  })

  ipcMain.handle('mt::css-snippets::toggle', async(_event, id: string, enabled: boolean) => {
    const item = await getCssSnippetsService().toggleSnippet(id, enabled)
    await broadcastSnippetsUpdated()
    return item
  })

  ipcMain.handle('mt::css-snippets::delete', async(_event, id: string) => {
    const ok = await getCssSnippetsService().deleteSnippet(id)
    await broadcastSnippetsUpdated()
    return ok
  })

  ipcMain.handle('mt::css-snippets::open-dir', async() => {
    const dir = getCssSnippetsService().getSnippetsDir()
    await fs.mkdir(dir, { recursive: true })
    await shell.openPath(dir)
    return dir
  })

  ipcMain.handle('mt::css-snippets::open-file', async(_event, fileName: string) => {
    const safeName = assertSafeSnippetFileName(fileName)
    const dir = getCssSnippetsService().getSnippetsDir()
    const target = path.join(dir, safeName)
    const linkStat = await fs.lstat(target)
    if (linkStat.isSymbolicLink()) {
      throw new Error(`Refusing to open symlinked CSS snippet: ${safeName}`)
    }
    const [rootReal, targetReal] = await Promise.all([fs.realpath(dir), fs.realpath(target)])
    const rootCmp = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal
    const targetCmp = process.platform === 'win32' ? targetReal.toLowerCase() : targetReal
    if (!isPathWithinRealRoot(rootCmp, targetCmp)) {
      throw new Error(`CSS snippet path escapes snippets directory: ${safeName}`)
    }
    await shell.openPath(targetReal)
    return targetReal
  })

  ipcMain.handle('mt::css-snippets::import-typora', async(event) => {
    const win = BrowserWindow.fromWebContents(event.sender) ?? BrowserWindow.getFocusedWindow()
    const dialogResult = await dialog.showOpenDialog(win ?? undefined as unknown as BrowserWindow, {
      properties: ['openFile'],
      filters: [{ name: 'Typora CSS Theme', extensions: ['css'] }]
    })
    if (dialogResult.canceled || !dialogResult.filePaths[0]) {
      return { canceled: true }
    }
    const result = await getCssSnippetsService().importTyporaCssFile(dialogResult.filePaths[0])
    if (result.item) {
      await broadcastSnippetsUpdated()
    }
    return result
  })
}
