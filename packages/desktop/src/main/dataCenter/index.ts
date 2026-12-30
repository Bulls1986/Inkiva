import fs from 'fs'
import path from 'path'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import schema from './schema.json'
import Store, { type Schema } from 'electron-store'
import log from 'electron-log'
import { ensureDirSync } from 'common/filesystem'
import { IMAGE_EXTENSIONS } from 'common/filesystem/paths'
import { TypedEmitter } from '@shared/types/typedEmitter'
import {
  PICLIST_DEFAULT_PORT,
  getDefaultPicgoAppPath,
  getDefaultPiclistAppPath
} from '../ipc/picgoApp'
import { allowUserSelectedMediaFile } from '../security/localPathBoundary'

const DATA_CENTER_NAME = 'dataCenter'

// No events emitted directly on `this`. ipcMain.emit is used for cross-
// process broadcasts but those don't fire through this instance.
type DataCenterEvents = Record<string, unknown[]>

interface DataCenterPaths {
  dataCenterPath: string
  userDataPath: string
}

let activeDataCenter: DataCenter | null = null

const setActiveDataCenter = (instance: DataCenter): void => {
  activeDataCenter = instance
}

export const getActiveDataCenter = (): DataCenter | null => activeDataCenter

class DataCenter extends TypedEmitter<DataCenterEvents> {
  dataCenterPath: string
  userDataPath: string
  private _store: Store<Record<string, unknown>> | null

  constructor(paths: DataCenterPaths) {
    super()

    const { dataCenterPath, userDataPath } = paths
    this.dataCenterPath = dataCenterPath
    this.userDataPath = userDataPath
    this._store = null
    setActiveDataCenter(this)

    // IPC must exist as soon as Accessor is constructed. The electron-store
    // instance and its migration/directory I/O are deferred until one of these
    // handlers (or another DataCenter consumer) actually touches persisted data.
    this._listenForIpcMain()
  }

  private _ensureStore(): Store<Record<string, unknown>> {
    if (this._store) {
      return this._store
    }

    const hasDataCenterFile = fs.existsSync(
      path.join(this.dataCenterPath, `./${DATA_CENTER_NAME}.json`)
    )
    const store = new Store<Record<string, unknown>>({
      schema: schema as Schema<Record<string, unknown>>,
      name: DATA_CENTER_NAME
    })

    const defaultData = {
      imageFolderPath: path.join(this.userDataPath, 'images'),
      screenshotFolderPath: path.join(this.userDataPath, 'screenshot'),
      webImages: [],
      cloudImages: [],
      currentUploader: 'picgoApp',
      picgoAppPath: getDefaultPicgoAppPath(),
      cliScript: '',
      cliCommand: '',
      cliArgs: [],
      piclistMode: 'http',
      piclistPort: PICLIST_DEFAULT_PORT,
      piclistAppPath: getDefaultPiclistAppPath()
    }

    if (!hasDataCenterFile) {
      store.set(defaultData)
      ensureDirSync(store.get('screenshotFolderPath') as string)
    } else {
      // Migrate legacy uploader values that no longer exist.
      const stored = store.get('currentUploader') as string | undefined
      if (stored === 'none' || stored === 'github' || stored === 'picgo') {
        // PicGo App is the supported desktop-first path. Migrate the old
        // PicGo Core default, while preserving an explicitly selected CLI
        // script, PicList, or any future uploader value.
        store.set('currentUploader', 'picgoApp')
      }

      // Keep existing data-center files compatible with the PicGo App
      // uploader introduced after the original uploader settings.
      if (typeof store.get('picgoAppPath') !== 'string') {
        store.set('picgoAppPath', getDefaultPicgoAppPath())
      }
      if (typeof store.get('cliCommand') !== 'string') {
        const legacyScript = store.get('cliScript')
        store.set('cliCommand', typeof legacyScript === 'string' ? legacyScript : '')
      }
      if (!Array.isArray(store.get('cliArgs'))) {
        store.set('cliArgs', [])
      }
      if (typeof store.get('piclistMode') !== 'string') {
        store.set('piclistMode', 'http')
      }
      if (typeof store.get('piclistPort') !== 'number') {
        store.set('piclistPort', PICLIST_DEFAULT_PORT)
      }
      if (typeof store.get('piclistAppPath') !== 'string') {
        store.set('piclistAppPath', getDefaultPiclistAppPath())
      }
    }

    this._store = store
    return store
  }

  async getAll(): Promise<Record<string, unknown>> {
    return this._ensureStore().store
  }

  addImage(key: string, url: string): void {
    const store = this._ensureStore()
    const items = (store.get(key) as Array<{ url: string; timeStamp: number }> | undefined) ?? []
    const alreadyHas = items.some((item) => item.url === url)
    let item
    if (alreadyHas) {
      item = items.find((it) => it.url === url)
      if (item) item.timeStamp = +new Date()
    } else {
      item = { url, timeStamp: +new Date() }
      items.push(item)
    }

    ipcMain.emit('broadcast-web-image-added', { type: key, item })
    store.set(key, items)
  }

  removeImage(type: string, url: string): unknown {
    const store = this._ensureStore()
    const items = (store.get(type) as unknown[] | undefined) ?? []
    const index = items.findIndex((it) =>
      typeof it === 'string'
        ? it === url
        : Boolean(it && typeof it === 'object' && (it as { url?: unknown }).url === url)
    )
    if (index === -1) return
    const item = items[index]
    items.splice(index, 1)
    ipcMain.emit('broadcast-web-image-removed', { type, item })
    return store.set(type, items)
  }

  async getItem(key: string): Promise<unknown> {
    return this._ensureStore().get(key)
  }

  async setItem(key: string, value: unknown): Promise<void> {
    if (key === 'screenshotFolderPath') {
      ensureDirSync(value as string)
    }
    ipcMain.emit('broadcast-user-data-changed', { [key]: value })
    this._ensureStore().set(key, value)
  }

  /**
   * Change multiple setting entries.
   */
  setItems(settings: Record<string, unknown>): void {
    if (!settings) {
      log.error('Cannot change settings without entires: object is undefined or null.')
      return
    }

    const store = this._ensureStore()
    const nextState = { ...store.store, ...settings }
    if (typeof settings.screenshotFolderPath === 'string') {
      ensureDirSync(settings.screenshotFolderPath)
    }
    ipcMain.emit('broadcast-user-data-changed', settings)
    store.store = nextState
  }

  _listenForIpcMain(): void {
    ipcMain.on('set-image-folder-path', (_event, newPath: string) => {
      this.setItem('imageFolderPath', newPath).catch((err) =>
        log.error('Failed to set image folder path:', err)
      )
    })

    ipcMain.on('mt::ask-for-user-data', async(e) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      if (!win) return
      const userData = await this.getAll()
      win.webContents.send('mt::user-preference', userData)
    })

    ipcMain.on('mt::ask-for-modify-image-folder-path', async(e, imagePath?: string) => {
      if (!imagePath) {
        const win = BrowserWindow.fromWebContents(e.sender)
        if (!win) return
        const { filePaths } = await dialog.showOpenDialog(win, {
          properties: ['openDirectory', 'createDirectory']
        })
        if (filePaths && filePaths[0]) {
          imagePath = filePaths[0]
        }
      }
      if (imagePath) {
        this.setItem('imageFolderPath', imagePath).catch((err) =>
          log.error('Failed to set image folder path:', err)
        )
      }
    })

    ipcMain.on('mt::set-user-data', (_e, userData: Record<string, unknown>) => {
      this.setItems(userData)
    })

    ipcMain.handle('mt::ask-for-image-path', async(e) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      if (!win) return ''
      const { filePaths } = await dialog.showOpenDialog(win, {
        properties: ['openFile'],
        filters: [
          {
            name: 'Images',
            extensions: [...IMAGE_EXTENSIONS]
          }
        ]
      })

      const selectedPath = filePaths?.[0] ?? ''
      if (selectedPath) {
        allowUserSelectedMediaFile(selectedPath)
      }
      return selectedPath
    })
  }
}

export default DataCenter
