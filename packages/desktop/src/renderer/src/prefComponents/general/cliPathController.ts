import type { CliActionResult, CliInstallOptions, CliInstallStatus } from '@shared/types/cli'

export interface CliBridgeLike {
  getStatus: (options?: CliInstallOptions) => Promise<CliInstallStatus>
  install: (options?: CliInstallOptions) => Promise<CliActionResult>
  uninstall: (options?: CliInstallOptions) => Promise<CliActionResult>
}

export interface CliPathState {
  cliStatus: CliInstallStatus | null
  busy: boolean
  actionMessage: string
  actionError: boolean
  manualCommand: string
}

export function createCliPathController(
  getCliBridge: () => CliBridgeLike | undefined,
  onChange?: (state: CliPathState) => void
) {
  const state: CliPathState = {
    cliStatus: null,
    busy: false,
    actionMessage: '',
    actionError: false,
    manualCommand: ''
  }

  const notify = (): void => {
    onChange?.({ ...state })
  }

  const refreshStatus = async(): Promise<CliInstallStatus | null> => {
    const cli = getCliBridge()
    if (!cli?.getStatus) {
      state.cliStatus = null
      notify()
      return null
    }
    try {
      state.cliStatus = await cli.getStatus({ targetScope: 'user' })
    } catch {
      state.cliStatus = null
    }
    notify()
    return state.cliStatus
  }

  const applyActionResult = async(result: CliActionResult): Promise<void> => {
    state.actionMessage = result.message
    state.actionError = !result.ok
    state.manualCommand = result.manualCommand ?? ''
    await refreshStatus()
  }

  const install = async(): Promise<void> => {
    const cli = getCliBridge()
    if (!cli?.install || state.busy) return
    state.busy = true
    notify()
    try {
      const result = await cli.install({
        targetScope: 'user',
        confirmShellProfileUpdate: true
      })
      await applyActionResult(result)
    } finally {
      state.busy = false
      notify()
    }
  }

  const uninstall = async(): Promise<void> => {
    const cli = getCliBridge()
    if (!cli?.uninstall || state.busy) return
    state.busy = true
    notify()
    try {
      const result = await cli.uninstall({ targetScope: 'user' })
      await applyActionResult(result)
    } finally {
      state.busy = false
      notify()
    }
  }

  return {
    state,
    refreshStatus,
    install,
    uninstall
  }
}
