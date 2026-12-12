import fs from 'node:fs/promises'
import { app, ipcMain, shell } from 'electron'
import { TemplatesService } from '../templates/templatesService'

let cachedService: TemplatesService | null = null

export const getTemplatesService = (): TemplatesService => {
  if (!cachedService) {
    cachedService = new TemplatesService(app.getPath('userData'))
  }
  return cachedService
}

export const registerTemplatesHandlers = (): void => {
  ipcMain.handle('mt::templates::list', async() => {
    return getTemplatesService().listTemplates()
  })

  ipcMain.handle('mt::templates::read', async(_event, fileName: string) => {
    return getTemplatesService().readTemplate(fileName)
  })

  ipcMain.handle('mt::templates::open-dir', async() => {
    const dir = getTemplatesService().getTemplatesDir()
    await fs.mkdir(dir, { recursive: true })
    await shell.openPath(dir)
    return dir
  })
}
