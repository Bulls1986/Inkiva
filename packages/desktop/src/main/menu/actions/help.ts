import { ipcMain, type BrowserWindow } from 'electron'

export const showAboutDialog = (win: BrowserWindow | null | undefined): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::about-dialog')
  }
}

export const checkForUpdates = (): void => {
  ipcMain.emit('app-check-for-updates')
}

export const restartToUpdate = (): void => {
  ipcMain.emit('mt::restart-to-update')
}

export const reopenUpdateCard = (): void => {
  ipcMain.emit('app-reopen-update-card')
}
