import { expect, test } from '@playwright/test'
import type { ElectronApplication } from 'playwright'
import {
  clickMenuById,
  getMessageBoxCalls,
  installMessageBoxCapture,
  launchElectron,
  waitForMenuReady
} from './helpers'

const stableUpdateEnv = {
  INKIVA_E2E_UPDATE_PLATFORM: 'win32',
  INKIVA_E2E_UPDATE_CURRENT_VERSION: '1.0.0',
  // Keep the background check out of the manual-check tests so the assertion
  // is specifically about the requested source.
  INKIVA_E2E_UPDATE_BACKGROUND_DELAY_MS: '60000'
}

const noReleaseScenarios = [
  ['no formal release', 'no-release'],
  ['prerelease-only release', 'prerelease-only'],
  ['draft-only release', 'draft-only'],
  ['malformed release metadata', 'malformed-release'],
  ['missing update artifact', 'missing-artifact']
] as const

const failedCheckScenarios = [
  [
    'network failure',
    'network-error',
    /无法连接更新服务器|Couldn[’']t reach the update server/i,
    'network unavailable'
  ]
] as const

const getUpdateStatuses = async(app: ElectronApplication) =>
  app.evaluate(() => {
    const globalState = global as unknown as {
      __inkiva_e2e_update_statuses__?: Array<{ state: string }>
    }
    return (globalState.__inkiva_e2e_update_statuses__ ?? []).slice()
  })

const getProviderState = async(app: ElectronApplication) =>
  app.evaluate(() => {
    const globalState = global as unknown as {
      __inkiva_e2e_update__?: { checkCalls: number; downloadCalls: number; installCalls: number }
    }
    return globalState.__inkiva_e2e_update__ ?? { checkCalls: 0, downloadCalls: 0, installCalls: 0 }
  })

for (const [label, scenario] of noReleaseScenarios) {
  test(`manual check treats ${label} as no update`, async() => {
    const { app, page } = await launchElectron([], {
      env: { ...stableUpdateEnv, INKIVA_E2E_UPDATE_SCENARIO: scenario }
    })

    try {
      await waitForMenuReady(app)
      await installMessageBoxCapture(app)
      await clickMenuById(app, 'checkForUpdatesMenuItem')

      await expect
        .poll(async() =>
          (await getUpdateStatuses(app)).some(({ state }) => state === 'no-update')
        )
        .toBe(true)
      await expect
        .poll(async() => (await page.locator('.mt-notification').allTextContents()).join('\n'))
        .toMatch(/最新|up to date/i)

      expect(await getMessageBoxCalls(app)).toEqual([])
      expect(await getProviderState(app)).toEqual({
        checkCalls: 1,
        downloadCalls: 0,
        installCalls: 0
      })
    } finally {
      await app.close()
    }
  })
}

for (const [label, scenario, detailPattern, forbiddenRaw] of failedCheckScenarios) {
  test(`manual check surfaces ${label}`, async() => {
    const { app, page } = await launchElectron([], {
      env: { ...stableUpdateEnv, INKIVA_E2E_UPDATE_SCENARIO: scenario }
    })

    try {
      await waitForMenuReady(app)
      await installMessageBoxCapture(app)
      await clickMenuById(app, 'checkForUpdatesMenuItem')

      await expect
        .poll(async() =>
          (await getUpdateStatuses(app)).some(({ state }) => state === 'error-recoverable')
        )
        .toBe(true)
      const errorCard = page.locator('.update-card.is-error')
      await expect
        .poll(async() => (await errorCard.allTextContents()).join('\n'))
        .toMatch(/无法检查更新|Unable to check for updates/i)

      await expect
        .poll(async() => (await errorCard.allTextContents()).join('\n'))
        .toMatch(detailPattern)
      await expect
        .poll(async() => (await errorCard.allTextContents()).join('\n'))
        .not.toContain(forbiddenRaw)
      await expect(errorCard.getByRole('button', { name: /重试|Retry/i })).toBeVisible()
      await expect(errorCard.getByRole('button', { name: /手动下载|Manual download/i })).toBeVisible()
      await expect(page.locator('.statusbar-update-pill')).toBeVisible()
      expect(await getMessageBoxCalls(app)).toEqual([])
      expect(await getProviderState(app)).toEqual({
        checkCalls: 1,
        downloadCalls: 0,
        installCalls: 0
      })
    } finally {
      await app.close()
    }
  })
}

test('background check with no formal release is silent and successful', async() => {
  const { app } = await launchElectron([], {
    env: {
      ...stableUpdateEnv,
      INKIVA_E2E_UPDATE_SCENARIO: 'no-release',
      INKIVA_E2E_UPDATE_BACKGROUND_DELAY_MS: '50'
    }
  })

  try {
    await waitForMenuReady(app)
    await expect
      .poll(async() => (await getUpdateStatuses(app)).some(({ state }) => state === 'no-update'))
      .toBe(true)
    expect(await getMessageBoxCalls(app)).toEqual([])
    expect(await getProviderState(app)).toEqual({
      checkCalls: 1,
      downloadCalls: 0,
      installCalls: 0
    })
  } finally {
    await app.close()
  }
})

test('manual check reports and downloads a stable update before offering restart', async() => {
  const { app, page } = await launchElectron([], {
    env: { ...stableUpdateEnv, INKIVA_E2E_UPDATE_SCENARIO: 'stable-update' }
  })

  try {
    await waitForMenuReady(app)
    await installMessageBoxCapture(app)
    await clickMenuById(app, 'checkForUpdatesMenuItem')

    await expect
      .poll(async() => (await page.locator('.update-card').allTextContents()).join('\n'))
      .toMatch(/1\.1\.0/)
    await expect
      .poll(async() =>
        (await getUpdateStatuses(app)).some(({ state }) => state === 'ready')
      )
      .toBe(true)

    expect(await getUpdateStatuses(app)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ state: 'available', latestVersion: '1.1.0' }),
        expect.objectContaining({ state: 'downloading', latestVersion: '1.1.0' }),
        expect.objectContaining({ state: 'ready', latestVersion: '1.1.0' })
      ])
    )
    expect(await getProviderState(app)).toEqual({
      checkCalls: 1,
      downloadCalls: 1,
      installCalls: 0
    })
    expect(await getMessageBoxCalls(app)).toEqual([])

    const readyCard = page
      .locator('.update-card')
      .filter({ hasText: /已准备好安装|ready to install/i })
      .last()
    await expect(readyCard).toBeVisible()

    // Clicking a blank spot inside the card must not dismiss it.
    await readyCard.locator('.uc-desc').click()
    await expect(readyCard).toBeVisible()

    // Explicit collapse moves access into the bottom status-bar pill and back.
    await readyCard.locator('.uc-close').click()
    await expect(readyCard).toBeHidden()
    const statusPill = page.locator('.statusbar-update-pill')
    await expect(statusPill).toBeVisible()
    await statusPill.click()
    await expect(readyCard).toBeVisible()

    await readyCard.locator('.uc-btn-primary').click()

    await expect.poll(async() => (await getProviderState(app)).installCalls).toBe(1)
  } finally {
    await app.close()
  }
})
