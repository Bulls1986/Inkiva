import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const appIndexPath = resolve(here, '../../../src/main/app/index.ts')
const mainIndexPath = resolve(here, '../../../src/main/index.ts')

const extractListenerBlock = (source: string, eventName: 'before-quit' | 'will-quit'): string => {
  const marker = `app.on('${eventName}'`
  const start = source.indexOf(marker)
  if (start === -1) return ''
  const lineStart = source.lastIndexOf('\n', start) + 1
  const indent = source.slice(lineStart, start)
  const endMarker = `\n${indent}})`
  const end = source.indexOf(endMarker, start)
  return end === -1 ? source.slice(start) : source.slice(start, end + endMarker.length)
}

describe('irreversible quit teardown deferred from before-quit to will-quit (A-3)', () => {
  it('moves one-shot teardown out of before-quit into will-quit in main/app/index.ts', () => {
    const source = readFileSync(appIndexPath, 'utf8')
    const beforeQuit = extractListenerBlock(source, 'before-quit')
    const willQuit = extractListenerBlock(source, 'will-quit')

    expect(beforeQuit).toBe('')
    expect(willQuit).toContain('disposeGitReadOnlyService()')
    expect(willQuit).toContain('this._bridgeRuntime.dispose()')
    expect(willQuit).toContain('sharedLightboxRedactService.clearAllBackups()')
    expect(willQuit).toContain("this._waitSessionManager.completeAll('app-quit', 0)")
  })

  it('moves bridgeShutdownFlushed and disposeBridge out of before-quit into will-quit in main/index.ts', () => {
    const source = readFileSync(mainIndexPath, 'utf8')
    const beforeQuit = extractListenerBlock(source, 'before-quit')
    const willQuit = extractListenerBlock(source, 'will-quit')

    expect(beforeQuit).not.toContain('bridgeShutdownFlushed')
    expect(beforeQuit).not.toContain('appController.disposeBridge()')
    expect(willQuit).toContain('bridgeShutdownFlushed')
    expect(willQuit).toContain('appController.disposeBridge()')
  })
})
