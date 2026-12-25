import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell, type WebContents } from 'electron'
import { parseBibliographyContent } from '@shared/citation/bibtexParser'
import { resolveEffectiveBibPaths } from '@shared/citation/frontmatterBib'
import {
  CITATION_CHANNELS,
  type CitationLibrarySnapshot,
  type CitationLoadRequest,
  type CitationOpenDoiRequest,
  type CitationPickFileRequest
} from '@shared/types/citation'

interface ActiveWatchEntry {
  bibPath: string
  cslPath: string | null
  sourceOrigin: CitationLibrarySnapshot['sourceOrigin']
  watcher: fs.FSWatcher
  debounceTimer: ReturnType<typeof setTimeout> | null
}

const watchersBySender = new Map<number, ActiveWatchEntry>()
const VALID_DOI_RE = /^10\.\d{4,9}\/[^\s<>"'`]+$/i

const stopWatchForSender = (senderId: number): void => {
  const existing = watchersBySender.get(senderId)
  if (!existing) return
  if (existing.debounceTimer) clearTimeout(existing.debounceTimer)
  try {
    existing.watcher.close()
  } catch {
    /* ignore */
  }
  watchersBySender.delete(senderId)
}

const MAX_BIB_FILE_BYTES = 5 * 1024 * 1024
const destroyedListenerSenders = new Set<number>()

const readSnapshotFromResolved = async(
  bibPath: string | null,
  cslPath: string | null,
  sourceOrigin: CitationLibrarySnapshot['sourceOrigin']
): Promise<CitationLibrarySnapshot> => {
  if (!bibPath) {
    return {
      sourcePath: null,
      cslPath,
      sourceOrigin: 'none',
      entries: []
    }
  }

  try {
    const stat = await fsPromises.stat(bibPath)
    if (!stat.isFile()) {
      return {
        sourcePath: bibPath,
        cslPath,
        sourceOrigin,
        entries: [],
        error: 'Bibliography path is not a file.'
      }
    }
    if (stat.size > MAX_BIB_FILE_BYTES) {
      return {
        sourcePath: bibPath,
        cslPath,
        sourceOrigin,
        entries: [],
        error: 'Bibliography file exceeds maximum supported size (5 MB).'
      }
    }
    const content = await fsPromises.readFile(bibPath, 'utf8')
    const entries = parseBibliographyContent(content, bibPath)
    return {
      sourcePath: bibPath,
      cslPath,
      sourceOrigin,
      entries
    }
  } catch (error) {
    return {
      sourcePath: bibPath,
      cslPath,
      sourceOrigin,
      entries: [],
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

const attachWatcherForSender = (
  sender: WebContents,
  bibPath: string,
  cslPath: string | null,
  sourceOrigin: CitationLibrarySnapshot['sourceOrigin']
): void => {
  const senderId = sender.id
  const current = watchersBySender.get(senderId)
  if (current && current.bibPath === bibPath) {
    current.cslPath = cslPath
    current.sourceOrigin = sourceOrigin
    return
  }

  stopWatchForSender(senderId)
  if (!fs.existsSync(bibPath)) return

  try {
    const watcher = fs.watch(bibPath, { persistent: false }, () => {
      const entry = watchersBySender.get(senderId)
      if (!entry) return
      if (entry.debounceTimer) clearTimeout(entry.debounceTimer)
      entry.debounceTimer = setTimeout(() => {
        entry.debounceTimer = null
        if (sender.isDestroyed()) {
          stopWatchForSender(senderId)
          return
        }
        void readSnapshotFromResolved(entry.bibPath, entry.cslPath, entry.sourceOrigin).then(
          (snapshot) => {
            if (!sender.isDestroyed()) {
              sender.send(CITATION_CHANNELS.libraryUpdated, snapshot)
            }
          }
        )
      }, 150)
    })

    watchersBySender.set(senderId, {
      bibPath,
      cslPath,
      sourceOrigin,
      watcher,
      debounceTimer: null
    })

    if (!destroyedListenerSenders.has(senderId)) {
      destroyedListenerSenders.add(senderId)
      sender.once('destroyed', () => {
        destroyedListenerSenders.delete(senderId)
        stopWatchForSender(senderId)
      })
    }
  } catch {
    /* ignore fs.watch unavailability */
  }
}

export const buildSafeDoiUrl = (rawDoi: string): string | null => {
  const cleaned = String(rawDoi || '')
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
  if (!VALID_DOI_RE.test(cleaned)) return null
  return `https://doi.org/${cleaned}`
}

export const registerCitationHandlers = (): void => {
  ipcMain.handle(
    CITATION_CHANNELS.loadLibrary,
    async(event, req: CitationLoadRequest): Promise<CitationLibrarySnapshot> => {
      const resolved = resolveEffectiveBibPaths({
        markdown: req?.markdown ?? '',
        documentPath: req?.documentPath ?? null,
        globalBibPath: req?.globalBibPath ?? null,
        globalCslPath: req?.globalCslPath ?? null,
        homeDir: os.homedir()
      })

      if (!resolved.bibPath) {
        stopWatchForSender(event.sender.id)
        return {
          sourcePath: null,
          cslPath: resolved.cslPath,
          sourceOrigin: 'none',
          entries: []
        }
      }

      const snapshot = await readSnapshotFromResolved(
        resolved.bibPath,
        resolved.cslPath,
        resolved.sourceOrigin
      )
      attachWatcherForSender(event.sender, resolved.bibPath, resolved.cslPath, resolved.sourceOrigin)
      return snapshot
    }
  )

  ipcMain.handle(CITATION_CHANNELS.unwatch, async(event): Promise<void> => {
    stopWatchForSender(event.sender.id)
  })

  ipcMain.handle(
    CITATION_CHANNELS.pickFile,
    async(event, req: CitationPickFileRequest): Promise<string> => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) return ''
      const isCsl = req?.kind === 'csl'
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        properties: ['openFile'],
        filters: isCsl
          ? [{ name: 'CSL Style', extensions: ['csl'] }]
          : [{ name: 'Bibliography', extensions: ['bib', 'json'] }]
      })
      if (canceled || !filePaths?.[0]) return ''
      return path.resolve(filePaths[0])
    }
  )

  ipcMain.handle(
    CITATION_CHANNELS.openDoi,
    async(_event, req: CitationOpenDoiRequest): Promise<boolean> => {
      const safeUrl = buildSafeDoiUrl(req?.doi ?? '')
      if (!safeUrl) return false
      await shell.openExternal(safeUrl)
      return true
    }
  )
}
