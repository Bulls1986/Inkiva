import type { PreferenceEffectTiming } from './types'

export interface PreferenceStatusInput {
  timing: PreferenceEffectTiming
  error: string
  pending: boolean
  isChinese: boolean
}

export interface PreferenceStatusView {
  visible: boolean
  variant?: 'app-restart' | 'window-reopen' | 'error'
  pillLabel?: string
  showRestartAction?: boolean
  restartActionLabel?: string
  showRetryAction?: boolean
  retryActionLabel?: string
  errorTitle?: string
}

/**
 * Derive compact pill rendering state so immediate preferences emit zero status chrome.
 */
export const resolvePreferenceStatusState = ({
  timing,
  error,
  pending,
  isChinese
}: PreferenceStatusInput): PreferenceStatusView => {
  if (error) {
    return {
      visible: true,
      variant: 'error',
      pillLabel: isChinese ? '未保存设置' : 'Not saved',
      showRestartAction: false,
      showRetryAction: true,
      retryActionLabel: isChinese ? '重试' : 'Retry',
      errorTitle: error
    }
  }

  if (timing === 'app-restart') {
    return {
      visible: true,
      variant: 'app-restart',
      pillLabel: isChinese ? '重启 Inkiva 后生效' : 'Applies after restart',
      showRestartAction: pending,
      restartActionLabel: isChinese ? '退出 Inkiva' : 'Quit Inkiva',
      showRetryAction: false
    }
  }

  if (timing === 'window-reopen') {
    return {
      visible: true,
      variant: 'window-reopen',
      pillLabel: isChinese ? '重新打开窗口后生效' : 'Applies after reopening window',
      showRestartAction: false,
      showRetryAction: false
    }
  }

  return { visible: false }
}
