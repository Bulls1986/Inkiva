import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { compileTemplate, parse as parseSfc } from 'vue/compiler-sfc'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { quit: vi.fn() },
  shell: { openExternal: vi.fn(async() => {}) }
}))

import { assertAllowedDownloadUrl } from '../../../src/main/update/MacInAppUpdater'
import { MacReleaseChecker } from '../../../src/main/update/MacReleaseChecker'
import notification from '../../../src/renderer/src/services/notification'
import { useUpdaterStore } from '../../../src/renderer/src/store/updater'

const updateCardPath = resolve(__dirname, '../../../src/renderer/src/components/updater/UpdateCard.vue')

describe('updater R2 host, error masking, and toast dedupe', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    notification.clear()
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('allows dl.inkiva.net as an HTTPS update download host', () => {
    expect(() =>
      assertAllowedDownloadUrl(
        'https://dl.inkiva.net/releases/v0.17.4/inkiva-mac-arm64-0.17.4.zip'
      )
    ).not.toThrow()
  })

  it('MacReleaseChecker fetches latest-mac.yml from dl.inkiva.net instead of api.github.com', async() => {
    const fetchImpl = vi.fn(async(_url: string) => ({
      ok: true,
      status: 200,
      text: async() => [
        'version: 0.17.4',
        'files:',
        '  - url: inkiva-mac-arm64-0.17.4.zip',
        '    sha512: abcdef==',
        '  - url: inkiva-mac-x64-0.17.4.zip',
        '    sha512: ghijkl==',
        'path: inkiva-mac-arm64-0.17.4.zip',
        'sha512: abcdef=='
      ].join('\n')
    }))

    const checker = new MacReleaseChecker({ fetchImpl, arch: 'arm64' })
    const result = await checker.checkForUpdates()
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://dl.inkiva.net/releases/latest/latest-mac.yml')
    expect(result.candidates[0]?.version).toBe('0.17.4')
  })

  it('UpdateCard never renders raw errorMessage and always offers manual download on error', () => {
    const source = readFileSync(updateCardPath, 'utf8')
    const { descriptor, errors } = parseSfc(source, { filename: updateCardPath })
    expect(errors).toEqual([])
    const compiled = compileTemplate({
      source: descriptor.template?.content ?? '',
      filename: updateCardPath,
      id: 'UpdateCard'
    })
    expect(compiled.errors).toEqual([])

    expect(descriptor.scriptSetup?.content ?? '').not.toContain('status.errorMessage')
    expect(descriptor.template?.content ?? '').toContain('data-testid="update-manual-download-btn"')
  })

  it('deduplicates notifications sharing the same dedupeKey and supports dismissByKey', async() => {
    vi.useFakeTimers()
    const notify = notification as typeof notification & {
      dismissByKey?: (key: string) => void
    }
    void notify.notify({
      title: '正在检查更新…',
      message: '',
      type: 'info',
      time: 5000,
      dedupeKey: 'update-check-status'
    } as never)
    void notify.notify({
      title: '正在检查更新…',
      message: '',
      type: 'info',
      time: 5000,
      dedupeKey: 'update-check-status'
    } as never)

    expect(document.querySelectorAll('.mt-notification').length).toBe(1)

    void notify.notify({
      title: 'Inkiva 已是最新版本（0.17.4）。',
      message: '',
      type: 'info',
      time: 4000,
      dedupeKey: 'update-check-status'
    } as never)

    const notices = document.querySelectorAll('.mt-notification')
    expect(notices.length).toBe(1)
    expect(notices[0].textContent).toContain('Inkiva 已是最新版本（0.17.4）。')

    expect(typeof notify.dismissByKey).toBe('function')
    notify.dismissByKey?.('update-check-status')
    await vi.advanceTimersByTimeAsync(250)
    expect(document.querySelectorAll('.mt-notification').length).toBe(0)
  })

  it('dismisses checking toast when updaterStore transitions to available or error-recoverable', () => {
    const notify = notification as typeof notification & {
      dismissByKey?: (key: string) => void
    }
    void notify.notify({
      title: '正在检查更新…',
      message: '',
      type: 'info',
      time: 5000,
      dedupeKey: 'update-check-status'
    } as never)
    expect(document.querySelectorAll('.mt-notification').length).toBe(1)

    const store = useUpdaterStore()
    store.applyStatus({
      state: 'available',
      platform: 'darwin',
      currentVersion: '0.17.3',
      latestVersion: '0.17.4',
      checkSource: 'manual',
      inAppInstallSupported: true
    })
    expect(Object.keys(notification.noticeCache).length).toBe(0)
  })
})
