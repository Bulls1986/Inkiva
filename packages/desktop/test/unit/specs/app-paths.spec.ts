import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electronAppMock = {
  getPath: vi.fn<(name: string) => string>(),
  setPath: vi.fn<(name: string, value: string) => void>()
}

vi.mock('electron', () => ({
  app: electronAppMock
}))

describe('AppPaths bench mode crashDumps isolation', () => {
  const originalBenchMode = process.env.INKIVA_BENCH_MODE
  let tempDirs: string[] = []

  const makeTempUserData = (): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-app-paths-'))
    tempDirs.push(dir)
    return dir
  }

  beforeEach(() => {
    electronAppMock.getPath.mockReset()
    electronAppMock.setPath.mockReset()
    delete process.env.INKIVA_BENCH_MODE
    vi.resetModules()
  })

  afterEach(() => {
    if (originalBenchMode === undefined) {
      delete process.env.INKIVA_BENCH_MODE
    } else {
      process.env.INKIVA_BENCH_MODE = originalBenchMode
    }
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
    tempDirs = []
  })

  it('redirects crashDumps into electronUserDataPath and ensures the directory when INKIVA_BENCH_MODE=1', async() => {
    process.env.INKIVA_BENCH_MODE = '1'
    const userDataDir = makeTempUserData()
    const expectedCrashDumps = path.join(userDataDir, 'crashDumps')

    const { default: AppPaths, ensureAppDirectoriesSync } = await import('main_renderer/app/paths')
    const appPaths = new AppPaths(userDataDir)

    expect(electronAppMock.setPath).toHaveBeenCalledWith('userData', userDataDir)
    expect(electronAppMock.setPath).toHaveBeenCalledWith('crashDumps', expectedCrashDumps)

    ensureAppDirectoriesSync(appPaths)
    expect(fs.existsSync(expectedCrashDumps)).toBe(true)
    expect(fs.statSync(expectedCrashDumps).isDirectory()).toBe(true)
  })

  it('falls back to default app userData path when userDataPath argument is empty in bench mode', async() => {
    process.env.INKIVA_BENCH_MODE = '1'
    const defaultUserData = makeTempUserData()
    const expectedCrashDumps = path.join(defaultUserData, 'crashDumps')
    electronAppMock.getPath.mockReturnValue(defaultUserData)

    const { default: AppPaths } = await import('main_renderer/app/paths')
    const appPaths = new AppPaths('')

    expect(appPaths.electronUserDataPath).toBe(defaultUserData)
    expect(electronAppMock.getPath).toHaveBeenCalledWith('userData')
    expect(electronAppMock.setPath).toHaveBeenCalledWith('userData', defaultUserData)
    expect(electronAppMock.setPath).toHaveBeenCalledWith('crashDumps', expectedCrashDumps)
  })

  it.each([undefined, '', '0', 'true'])('does not touch crashDumps when INKIVA_BENCH_MODE is %j', async(value) => {
    if (value === undefined) {
      delete process.env.INKIVA_BENCH_MODE
    } else {
      process.env.INKIVA_BENCH_MODE = value
    }
    const userDataDir = makeTempUserData()
    const crashDumpsDir = path.join(userDataDir, 'crashDumps')

    const { default: AppPaths, ensureAppDirectoriesSync } = await import('main_renderer/app/paths')
    const appPaths = new AppPaths(userDataDir)

    expect(electronAppMock.setPath).toHaveBeenCalledTimes(1)
    expect(electronAppMock.setPath).toHaveBeenCalledWith('userData', userDataDir)
    expect(electronAppMock.setPath).not.toHaveBeenCalledWith('crashDumps', expect.anything())

    ensureAppDirectoriesSync(appPaths)
    expect(fs.existsSync(crashDumpsDir)).toBe(false)
  })
})
