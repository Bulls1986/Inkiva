<template>
  <div class="pref-image-uploader">
    <h5>{{ t('preferences.image.uploader.title') }}</h5>
    <section class="current-uploader">
      <div>
        {{
          t('preferences.image.uploader.currentUploader', {
            name: getServiceNameById(currentUploader)
          })
        }}
      </div>
    </section>
    <section class="configration">
      <cur-select
        :value="currentUploader"
        :options="uploaderOptions"
        :on-change="(value) => setCurrentUploader(value)"
      />
      <div
        v-if="currentUploader === 'picgoApp'"
        class="picgo-app"
      >
        <div class="form-group">
          <div class="label">
            PicGo Path:
          </div>
          <div class="picgo-app-path">
            <el-input
              v-model="picgoAppPath"
              size="mini"
              @change="savePicgoAppPath"
              @blur="savePicgoAppPath"
            />
            <el-button
              class="picgo-app-browse"
              size="mini"
              @click="choosePicgoAppPath"
            >
              ...
            </el-button>
          </div>
        </div>
        <div class="form-group">
          <el-button
            size="mini"
            :loading="isTestingPicgoApp"
            :disabled="!picgoAppPath"
            @click="testPicgoApp"
          >
            Test Uploader
          </el-button>
        </div>
      </div>
      <div
        v-if="currentUploader === 'picgo'"
        class="picgo"
      >
        <div class="detection-status">
          <div class="detection-header">
            <h6>{{ t('preferences.image.uploader.picgoDetection') }}</h6>
            <div class="detection-controls">
              <button
                v-if="showStandaloneRefreshButton"
                class="standalone-refresh-button"
                :disabled="isDetecting"
                :title="t('preferences.image.uploader.retestPicgo')"
                @click="manualDetection"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                >
                  <polyline points="23 4 23 10 17 10" />
                  <polyline points="1 20 1 14 7 14" />
                  <path d="m3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                </svg>
              </button>
              <div class="detection-status-indicator">
                <!-- Loading animation and status indicator -->
                <div class="detection-animation-container">
                  <!-- Initial button (becomes animation after 0.5 seconds) -->
                  <button
                    v-if="showInitialButton"
                    type="button"
                    class="initial-button"
                    :aria-label="t('preferences.image.uploader.checkPicgo')"
                    :title="t('preferences.image.uploader.checkPicgo')"
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                    >
                      <circle
                        cx="12"
                        cy="12"
                        r="10"
                      />
                      <path d="m9 12 2 2 4-4" />
                    </svg>
                  </button>
                  <!-- Loading animation -->
                  <div
                    v-if="showLoadingAnimation"
                    class="loading-dot"
                    :class="{ animate: animationActive }"
                  />
                  <!-- Status indicator button (icon removed) -->
                  <button
                    v-if="showStatusIndicator"
                    type="button"
                    class="status-indicator"
                    :class="getStatusIndicatorClass()"
                    :aria-label="t('preferences.image.uploader.checkPicgo')"
                    :title="t('preferences.image.uploader.checkPicgo')"
                    @click="manualDetection"
                  >
                    <!-- All SVG icons removed -->
                  </button>
                  <button
                    v-if="showRefreshButton"
                    type="button"
                    class="refresh-button"
                    :disabled="isDetecting"
                    :aria-label="t('preferences.image.uploader.refresh')"
                    :title="t('preferences.image.uploader.refresh')"
                    @click="manualDetection"
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                    >
                      <polyline points="23 4 23 10 17 10" />
                      <polyline points="1 20 1 14 7 14" />
                      <path
                        d="m3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"
                      />
                    </svg>
                  </button>
                </div>
              </div>
            </div>
          </div>
          <div :class="['status-info', picgoExists ? 'success' : 'warning']">
            <div class="status-text">
              {{ picgoDetectionStatus || t('preferences.image.uploader.picgoNotInstalled') }}
            </div>
            <div
              v-if="lastDetectionTime"
              class="detection-time"
            >
              {{ t('preferences.image.uploader.lastDetectionTime') }}:
              {{ formatDetectionTime(lastDetectionTime) }}
            </div>
            <div
              v-if="lastSuccessTime"
              class="success-time"
            >
              {{ t('preferences.image.uploader.lastSuccessTime') }}: {{ getLastSuccessTime() }}
            </div>
          </div>
          <div
            v-if="!picgoExists"
            class="install-commands"
          >
            <div class="install-title">
              {{ t('preferences.image.uploader.chooseInstallMethod') }}
            </div>
            <div class="install-options">
              <div class="install-option">
                <strong>npm:</strong>
                <code class="install-command">{{
                  t('preferences.image.uploader.npmInstallCommand')
                }}</code>
              </div>
              <div class="install-option">
                <strong>yarn:</strong>
                <code class="install-command">{{
                  t('preferences.image.uploader.yarnInstallCommand')
                }}</code>
              </div>
              <div class="install-option">
                <strong>pnpm:</strong>
                <code class="install-command">{{
                  t('preferences.image.uploader.pnpmInstallCommand')
                }}</code>
              </div>
            </div>
            <div class="install-link">
              <span
                class="link"
                role="button"
                tabindex="0"
                @click="open('https://github.com/PicGo/PicGo-Core')"
                @keydown.enter.prevent="open('https://github.com/PicGo/PicGo-Core')"
              >picgo<LinkIcon
                :size="14"
                class="link-icon"
              /></span>
              {{ t('preferences.image.uploader.pleaseInstall') }}
            </div>
          </div>

          <div class="usage-guide">
            <div class="usage-title">
              {{ t('preferences.image.uploader.usageGuide.title') }}
            </div>
            <div class="usage-content">
              <div class="usage-step">
                <strong>1. {{ t('preferences.image.uploader.usageGuide.step1') }}</strong>
                <div class="usage-description">
                  {{ t('preferences.image.uploader.usageGuide.step1Description') }}
                </div>
                <code class="usage-command">picgo set uploader</code>
              </div>
              <div class="usage-step">
                <strong>2. {{ t('preferences.image.uploader.usageGuide.step2') }}</strong>
                <div class="usage-description">
                  {{ t('preferences.image.uploader.usageGuide.step2Description') }}
                </div>
                <code class="usage-command">picgo upload /path/to/image.png</code>
              </div>
              <div class="usage-step">
                <strong>3. {{ t('preferences.image.uploader.usageGuide.step3') }}</strong>
                <div class="usage-description">
                  {{ t('preferences.image.uploader.usageGuide.step3Description') }}
                </div>
                <code class="usage-command">picgo config</code>
              </div>
            </div>
            <div class="usage-link">
              <span
                class="link"
                role="button"
                tabindex="0"
                @click="open('https://picgo.github.io/PicGo-Core-Doc/')"
                @keydown.enter.prevent="open('https://picgo.github.io/PicGo-Core-Doc/')"
              >{{
                t('preferences.image.uploader.usageGuide.documentation')
              }}<LinkIcon
                :size="14"
                class="link-icon"
              /></span>
            </div>
          </div>

          <details
            v-if="picgoDetectionFailed && picgoDebugInfo"
            class="debug-info"
          >
            <summary>{{ t('preferences.image.uploader.debugInfo') }}</summary>
            <pre>{{ picgoDebugInfo || 'No debug info available' }}</pre>
          </details>
        </div>
      </div>
      <div
        v-if="currentUploader === 'piclist'"
        class="uploader-card"
        data-testid="uploader-piclist-panel"
      >
        <div class="uploader-card-title">
          PicList
        </div>
        <div class="form-group">
          <div class="label">
            {{ t('preferences.image.uploader.piclist.modeLabel') }}
          </div>
          <cur-select
            :value="piclistMode"
            :options="piclistModeOptions"
            data-testid="piclist-mode-select"
            :on-change="onPiclistModeChange"
          />
        </div>
        <div
          v-if="piclistMode === 'http'"
          class="form-group"
        >
          <div class="label">
            {{ t('preferences.image.uploader.piclist.portLabel') }}
          </div>
          <div class="piclist-port-row">
            <input
              v-model.number="piclistPort"
              type="number"
              min="1"
              max="65535"
              class="uploader-input mono piclist-port-input"
              data-testid="piclist-port-input"
              @change="savePiclistConfig"
              @blur="savePiclistConfig"
            >
            <code class="uploader-endpoint-preview" data-testid="piclist-endpoint-preview">
              {{ piclistEndpointPreview }}
            </code>
          </div>
        </div>
        <div class="form-group">
          <div class="label">
            {{
              piclistMode === 'http'
                ? t('preferences.image.uploader.piclist.appPathLabel')
                : t('preferences.image.uploader.piclist.cliPathLabel')
            }}
          </div>
          <div class="picgo-app-path">
            <el-input
              v-model="piclistAppPath"
              class="mono-el-input"
              size="mini"
              :placeholder="getDefaultPiclistAppPath()"
              data-testid="piclist-path-input"
              @change="savePiclistConfig"
              @blur="savePiclistConfig"
            />
            <el-button
              class="picgo-app-browse"
              size="mini"
              data-testid="piclist-browse-btn"
              @click="choosePiclistPath"
            >
              {{ t('preferences.image.uploader.browse') }}
            </el-button>
          </div>
        </div>
        <div class="form-group uploader-action-row">
          <el-button
            type="primary"
            size="mini"
            :loading="isTestingPiclist"
            :disabled="isTestingPiclist"
            data-testid="piclist-test-upload-btn"
            @click="testPiclistUpload"
          >
            {{ t('preferences.image.uploader.testUpload') }}
          </el-button>
          <span
            class="uploader-ready-pill"
            :class="piclistReady ? 'is-ready' : 'is-unready'"
            data-testid="piclist-status-pill"
          >
            <span class="ready-dot">●</span>
            <span>{{ piclistStatusText }}</span>
          </span>
        </div>
        <div
          v-if="piclistTestResult"
          :class="['uploader-result-alert', piclistTestResult.ok ? 'is-success' : 'is-danger']"
          data-testid="piclist-test-result"
        >
          <template v-if="piclistTestResult.ok">
            <div class="result-title">
              {{ t('preferences.image.uploader.testSucceeded', { ms: piclistTestResult.durationMs }) }}
            </div>
            <code class="result-url">{{ piclistTestResult.url }}</code>
          </template>
          <template v-else>
            <div class="result-header">
              <strong class="result-title">
                {{ formatUploadFailureTitle(piclistTestResult) }}
              </strong>
              <button
                v-if="piclistTestResult.stderr"
                type="button"
                class="copy-stderr-btn"
                data-testid="piclist-copy-stderr-btn"
                @click="copyDiagnosticStderr('piclist', piclistTestResult.stderr || '')"
              >
                {{
                  copiedStderrTarget === 'piclist'
                    ? t('preferences.image.uploader.copied')
                    : t('preferences.image.uploader.copyStderr')
                }}
              </button>
            </div>
            <pre
              v-if="piclistTestResult.stderr"
              class="stderr-diagnostic-box"
              data-testid="piclist-stderr-box"
            >{{ piclistTestResult.stderr }}</pre>
          </template>
        </div>
      </div>
      <div
        v-if="currentUploader === 'cliScript'"
        class="script uploader-card"
        data-testid="uploader-custom-cli-panel"
      >
        <div class="uploader-card-title">
          {{ t('preferences.image.uploader.customCli.title') }}
        </div>
        <div class="description">
          {{ t('preferences.image.uploader.scriptDescription') }}
        </div>
        <div class="form-group">
          <div class="label">
            {{ t('preferences.image.uploader.customCli.executableLabel') }}
          </div>
          <div class="picgo-app-path">
            <el-input
              v-model="cliCommand"
              class="mono-el-input"
              :placeholder="t('preferences.image.uploader.scriptPath')"
              size="mini"
              data-testid="custom-cli-command-input"
              @change="saveCustomCliConfig(false)"
              @blur="saveCustomCliConfig(false)"
            />
            <el-button
              class="picgo-app-browse"
              size="mini"
              data-testid="custom-cli-browse-btn"
              @click="chooseCustomCliExecutable"
            >
              {{ t('preferences.image.uploader.browse') }}
            </el-button>
          </div>
        </div>
        <div class="form-group">
          <div class="label">
            {{ t('preferences.image.uploader.customCli.argsLabel') }}
          </div>
          <input
            ref="cliArgsInputEl"
            v-model="cliArgsTemplate"
            type="text"
            class="uploader-input mono"
            :placeholder="cliArgsPlaceholderExample"
            data-testid="custom-cli-args-input"
            @change="saveCustomCliConfig(false)"
            @blur="saveCustomCliConfig(false)"
          >
          <div class="cli-chip-row">
            <button
              type="button"
              class="uploader-var-chip"
              data-testid="custom-cli-filepath-chip"
              @click="insertFilePathPlaceholder"
            >
              {{ FILE_PATH_PLACEHOLDER }}
            </button>
            <span class="cli-security-hint" data-testid="custom-cli-security-hint">
              {{ t('preferences.image.uploader.customCli.securityHint') }}
            </span>
          </div>
        </div>
        <div class="form-group uploader-action-row">
          <el-button
            type="primary"
            size="mini"
            :loading="isTestingCustomCli"
            :disabled="!cliCommand.trim() || isTestingCustomCli"
            data-testid="custom-cli-test-upload-btn"
            @click="testCustomCliUpload"
          >
            {{ t('preferences.image.uploader.testUpload') }}
          </el-button>
          <el-button
            size="mini"
            :disabled="!cliCommand.trim()"
            data-testid="custom-cli-save-btn"
            @click="save()"
          >
            {{ t('preferences.image.uploader.save') }}
          </el-button>
        </div>
        <div
          v-if="customCliTestResult"
          :class="['uploader-result-alert', customCliTestResult.ok ? 'is-success' : 'is-danger']"
          data-testid="custom-cli-test-result"
        >
          <template v-if="customCliTestResult.ok">
            <div class="result-title">
              {{ t('preferences.image.uploader.testSucceeded', { ms: customCliTestResult.durationMs }) }}
            </div>
            <code class="result-url">{{ customCliTestResult.url }}</code>
          </template>
          <template v-else>
            <div class="result-header">
              <strong class="result-title">
                {{ formatUploadFailureTitle(customCliTestResult) }}
              </strong>
              <button
                v-if="customCliTestResult.stderr"
                type="button"
                class="copy-stderr-btn"
                data-testid="custom-cli-copy-stderr-btn"
                @click="copyDiagnosticStderr('cli', customCliTestResult.stderr || '')"
              >
                {{
                  copiedStderrTarget === 'cli'
                    ? t('preferences.image.uploader.copied')
                    : t('preferences.image.uploader.copyStderr')
                }}
              </button>
            </div>
            <pre
              v-if="customCliTestResult.stderr"
              class="stderr-diagnostic-box"
              data-testid="custom-cli-stderr-box"
            >{{ customCliTestResult.stderr }}</pre>
          </template>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import {
  ref,
  computed,
  watch,
  onMounted,
  nextTick,
  onUnmounted,
  onActivated,
  onDeactivated
} from 'vue'
import { useI18n } from 'vue-i18n'
import { usePreferencesStore } from '@/store/preferences'
import getServices from './services'
import type { UploaderServiceId } from './services'
import { FILE_PATH_PLACEHOLDER, formatCliArgsTemplate, parseCliArgsTemplate } from '@shared/cliArgs'
import type { PicListMode, PicListStatusResult, UploaderTestResult } from '@shared/types/uploader'
import CurSelect from '@/prefComponents/common/select/index.vue'
import notice from '@/services/notification'
import { storeToRefs } from 'pinia'
import LinkIcon from '@/components/icons/LinkIcon.vue'
import type { PrefSelectOption } from '@/prefComponents/common/types'

const { t } = useI18n()

// store
const preferenceStore = usePreferencesStore()

// data
const uploaderOptions = computed<PrefSelectOption<string>[]>(() => {
  const services = getServices()
  return (Object.keys(services) as UploaderServiceId[]).map((name) => ({
    label: services[name].name,
    value: name
  }))
})
const cliCommand = ref<string>('')
const cliArgsTemplate = ref<string>('')
const cliArgsInputEl = ref<HTMLInputElement | null>(null)
const cliArgsPlaceholderExample = `upload ${FILE_PATH_PLACEHOLDER}`
const isTestingCustomCli = ref<boolean>(false)
const customCliTestResult = ref<UploaderTestResult | null>(null)

const piclistMode = ref<PicListMode>('http')
const piclistPort = ref<number>(36677)
const piclistAppPath = ref<string>('')
const isTestingPiclist = ref<boolean>(false)
const piclistTestResult = ref<UploaderTestResult | null>(null)
const piclistStatus = ref<PicListStatusResult | null>(null)
const copiedStderrTarget = ref<'cli' | 'piclist' | null>(null)
let copiedStderrTimer: ReturnType<typeof setTimeout> | null = null

const piclistModeOptions = computed<PrefSelectOption<string>[]>(() => [
  { label: t('preferences.image.uploader.piclist.modeHttp'), value: 'http' },
  { label: t('preferences.image.uploader.piclist.modeCli'), value: 'cli' }
])

const piclistEndpointPreview = computed(() => {
  const port = Number.isInteger(piclistPort.value) && piclistPort.value >= 1 && piclistPort.value <= 65535
    ? piclistPort.value
    : 36677
  return `http://127.0.0.1:${port}/upload`
})

const piclistReady = computed(() => {
  if (!piclistStatus.value) return false
  return piclistMode.value === 'http'
    ? piclistStatus.value.httpReachable || piclistStatus.value.executableFound
    : piclistStatus.value.executableFound
})

const piclistStatusText = computed(() => {
  if (!piclistStatus.value) return t('preferences.image.uploader.piclist.checking')
  if (piclistMode.value === 'http') {
    if (piclistStatus.value.httpReachable) return t('preferences.image.uploader.piclist.serverReady')
    if (piclistStatus.value.executableFound) return t('preferences.image.uploader.piclist.appFoundStandby')
    return t('preferences.image.uploader.piclist.notDetected')
  }
  return piclistStatus.value.executableFound
    ? t('preferences.image.uploader.piclist.cliReady')
    : t('preferences.image.uploader.piclist.notDetected')
})

const picgoAppPath = ref<string>('')
const isTestingPicgoApp = ref<boolean>(false)
const picgoExists = ref<boolean>(false)
const picgoDetectionFailed = ref<boolean>(false) // Whether detection failed
const picgoDetectionStatus = ref<string>('') // Detection status text
const picgoDebugInfo = ref<string>('') // Debug information
const isDetecting = ref<boolean>(false) // Whether detection is in progress
const lastDetectionTime = ref<string | null>(null)
const lastSuccessTime = ref<string | null>(null) // Last successful detection time
const detectionTimer = ref<ReturnType<typeof setTimeout> | null>(null) // Detection interval constant moved into scheduleNextDetection function
const consecutiveFailures = ref<number>(0) // Number of consecutive failures
const isPageVisible = ref<boolean>(true) // Whether the page is visible
// Animation and button control state
const showLoadingAnimation = ref<boolean>(false) // Whether to show the loading animation
const showRefreshButton = ref<boolean>(false) // Whether to show the refresh button
const showInitialButton = ref<boolean>(false) // Whether to show the initial button (becomes animation after 0.5 seconds)
const showStatusIndicator = ref<boolean>(false) // Whether to show the status indicator
const animationActive = ref<boolean>(false) // Whether the animation is active
const animationTimer = ref<ReturnType<typeof setInterval> | null>(null) // Animation timer
const buttonTimer = ref<ReturnType<typeof setTimeout> | null>(null) // Button display timer
const initialButtonTimer = ref<ReturnType<typeof setTimeout> | null>(null) // Initial button timer
const showStandaloneRefreshButton = ref<boolean>(true) // Whether to show the standalone refresh button
// computed
const {
  currentUploader,
  cliScript: prefCliScript,
  cliCommand: prefCliCommand,
  cliArgs: prefCliArgs,
  picgoAppPath: prefPicgoAppPath,
  piclistMode: prefPiclistMode,
  piclistPort: prefPiclistPort,
  piclistAppPath: prefPiclistAppPath
} = storeToRefs(preferenceStore)

const getDefaultPicgoAppPath = (): string => {
  const platform = window.electron.process.platform
  if (platform === 'win32') return String.raw`C:\Program Files\PicGo\PicGo.exe`
  if (platform === 'darwin') return '/Applications/PicGo.app/Contents/MacOS/PicGo'
  return ''
}

const getDefaultPiclistAppPath = (): string => {
  const platform = window.electron.process.platform
  if (platform === 'win32') return String.raw`C:\Program Files\PicList\PicList.exe`
  if (platform === 'darwin') return '/Applications/PicList.app/Contents/MacOS/PicList'
  return ''
}

const ensurePicgoAppPath = (): void => {
  const configuredPath = prefPicgoAppPath.value || getDefaultPicgoAppPath()
  picgoAppPath.value = configuredPath
}

const ensurePiclistConfig = (): void => {
  piclistMode.value = prefPiclistMode.value === 'cli' ? 'cli' : 'http'
  piclistPort.value =
    typeof prefPiclistPort.value === 'number' && prefPiclistPort.value >= 1 && prefPiclistPort.value <= 65535
      ? prefPiclistPort.value
      : 36677
  piclistAppPath.value = prefPiclistAppPath.value || getDefaultPiclistAppPath()
}

watch(prefPicgoAppPath, (value) => {
  if (value) picgoAppPath.value = value
})

watch([prefCliCommand, prefCliScript], ([cmd, legacy]) => {
  const resolved = cmd || legacy || ''
  if (resolved !== cliCommand.value) cliCommand.value = resolved
})

watch(prefCliArgs, (args) => {
  cliArgsTemplate.value = Array.isArray(args) ? formatCliArgsTemplate(args) : ''
})

watch([prefPiclistMode, prefPiclistPort, prefPiclistAppPath], () => {
  ensurePiclistConfig()
})

const refreshPiclistStatus = async (): Promise<void> => {
  if (typeof window.uploader?.checkPiclist !== 'function') return
  try {
    piclistStatus.value = await window.uploader.checkPiclist({
      mode: piclistMode.value,
      port: piclistPort.value,
      appPath: piclistAppPath.value
    })
  } catch {
    piclistStatus.value = null
  }
}

// Listen for uploader switch; immediately start detection when switching to picgo or piclist
watch(currentUploader, (newValue, oldValue) => {
  if (newValue === 'picgo') {
    startRealtimeDetection()
  } else if (oldValue === 'picgo') {
    stopRealtimeDetection()
    // Reset UI state
    showInitialButton.value = false
    showLoadingAnimation.value = false
    showRefreshButton.value = false
    showStatusIndicator.value = false
    animationActive.value = false
  }
  if (newValue === 'piclist') {
    ensurePiclistConfig()
    refreshPiclistStatus().catch(() => undefined)
  }
})

// Get dynamic detection interval
// getDetectionInterval function removed; logic merged into scheduleNextDetection

// Start realtime detection
const startRealtimeDetection = () => {
  // Ensure detection is only started for the picgo uploader
  if (currentUploader.value !== 'picgo') {
    return
  }

  // Clear existing timer
  if (detectionTimer.value) {
    clearTimeout(detectionTimer.value) // Use clearTimeout
    detectionTimer.value = null
  }

  // Check if a previous detection result exists; if so, show the status indicator first
  if (picgoDetectionStatus.value && (picgoExists.value || picgoDetectionFailed.value)) {
    showStatusIndicator.value = true
    showInitialButton.value = false
    showLoadingAnimation.value = false
    showRefreshButton.value = false
    animationActive.value = false

    // Start the new detection flow after 1 second
    detectionTimer.value = setTimeout(() => {
      startLoadingAnimation()

      // Execute detection after 3 seconds
      detectionTimer.value = setTimeout(() => {
        testPicgo()
          .then(() => {
            scheduleNextDetection() // Begin normal scheduling after the first detection completes
          })
          .catch((error) => {
            console.error('Initial PicGo detection failed:', error)
            scheduleNextDetection()
          })
      }, 3000)
    }, 1000)
  } else {
    // No previous detection result: immediately start the loading animation and timer
    startLoadingAnimation()

    // Execute the first detection after 3 seconds
    detectionTimer.value = setTimeout(() => {
      testPicgo()
        .then(() => {
          scheduleNextDetection() // Begin normal scheduling after the first detection completes
        })
        .catch((error) => {
          console.error('Initial PicGo detection failed:', error)
          scheduleNextDetection()
        })
    }, 3000)
  }

  // Set up dynamic interval detection
  const scheduleNextDetection = () => {
    if (detectionTimer.value) {
      clearTimeout(detectionTimer.value)
    }

    // Adjust detection interval based on consecutive failures and page visibility
    const baseInterval = 30000 // 30-second base interval
    const maxInterval = 300000 // Maximum 5-minute interval
    let interval = Math.min(baseInterval * Math.pow(2, consecutiveFailures.value), maxInterval)

    // If the page is not visible, use a longer detection interval
    if (!isPageVisible.value) {
      interval = Math.max(interval * 2, 60000) // Check at least once per minute when page is hidden
    }

    detectionTimer.value = setTimeout(() => {
      if (!isDetecting.value && isPageVisible.value) {
        testPicgo()
          .then(() => {
            scheduleNextDetection() // Recursively schedule the next detection
          })
          .catch((error) => {
            console.error('PicGo detection error:', error)
            scheduleNextDetection()
          })
      } else {
        scheduleNextDetection() // If detecting or page not visible, schedule directly
      }
    }, interval)
  }
}

// Stop realtime detection
const stopRealtimeDetection = () => {
  if (detectionTimer.value) {
    clearTimeout(detectionTimer.value) // Use clearTimeout instead of clearInterval because we use setTimeout
    detectionTimer.value = null
  }
}

// lifecycle
// Page visibility change handler
const handleVisibilityChange = () => {
  isPageVisible.value = !document.hidden

  if (isPageVisible.value) {
    // When the page becomes visible, restart detection only if picgo is selected
    if (currentUploader.value === 'picgo') {
      startRealtimeDetection()
    }
  } else {
    // When the page is hidden, stop detection to save resources
    stopRealtimeDetection()
  }
}

// Component activation handler (for in-app page switches)
const handleComponentActivated = () => {
  isPageVisible.value = true

  // Only start detection if picgo is currently selected
  if (currentUploader.value === 'picgo') {
    // Ensure previous state is cleaned up to avoid duplicate detection flows
    stopRealtimeDetection()
    stopAnimationAndButton()
    // Force a new detection flow to ensure the UI state is displayed correctly
    setTimeout(() => {
      if (currentUploader.value === 'picgo' && isPageVisible.value) {
        startRealtimeDetection()
      }
    }, 50) // Very short delay to ensure state cleanup is complete
  }
}

// Component deactivation handler
const handleComponentDeactivated = () => {
  isPageVisible.value = false
  stopRealtimeDetection()
}

onMounted(() => {
  nextTick(() => {
    cliCommand.value = prefCliCommand.value || prefCliScript.value || ''
    cliArgsTemplate.value = Array.isArray(prefCliArgs.value)
      ? formatCliArgsTemplate(prefCliArgs.value)
      : ''
    ensurePicgoAppPath()
    ensurePiclistConfig()
    if (currentUploader.value === 'piclist') {
      refreshPiclistStatus().catch(() => undefined)
    }

    // Core detection startup logic — ensure it starts on onMounted
    if (currentUploader.value === 'picgo') {
      // Ensure UI state is clean
      stopRealtimeDetection()
      stopAnimationAndButton()
      // Start detection immediately
      setTimeout(() => {
        if (currentUploader.value === 'picgo') {
          startRealtimeDetection()
        }
      }, 200) // Slightly longer delay to ensure state is fully initialized
    }

    // Extra safety mechanism: check again whether detection needs to start
    nextTick(() => {
      setTimeout(() => {
        if (
          currentUploader.value === 'picgo' &&
          !showLoadingAnimation.value &&
          !showStatusIndicator.value &&
          !showRefreshButton.value
        ) {
          startRealtimeDetection()
        }
      }, 500)
    })
  })

  // Listen for page visibility changes
  document.addEventListener('visibilitychange', handleVisibilityChange)
})

// Component activated (for in-app page switches)
onActivated(() => {
  handleComponentActivated()

  // Extra safety mechanism: ensure the detection state is displayed correctly
  setTimeout(() => {
    if (
      currentUploader.value === 'picgo' &&
      !showLoadingAnimation.value &&
      !showStatusIndicator.value &&
      !showRefreshButton.value &&
      !showInitialButton.value
    ) {
      startRealtimeDetection()
    }
  }, 300)
})

// Component deactivated
onDeactivated(() => {
  handleComponentDeactivated()
})

// Clean up timers when component is unmounted
onUnmounted(() => {
  stopRealtimeDetection()

  // Stop animation and clean up timers
  stopAnimationAndButton()

  if (copiedStderrTimer) {
    clearTimeout(copiedStderrTimer)
    copiedStderrTimer = null
  }

  // Remove page visibility listener
  document.removeEventListener('visibilitychange', handleVisibilityChange)
})

// methods
const getServiceNameById = (id: string): string => {
  const services = getServices()
  if (Object.prototype.hasOwnProperty.call(services, id)) {
    return services[id as UploaderServiceId].name
  }
  return id
}

const open = (link: string): void => {
  window.electron.shell.openExternal(link)
}

const saveCustomCliConfig = (showToast: boolean = true): void => {
  const command = cliCommand.value.trim()
  const parsedArgs = parseCliArgsTemplate(cliArgsTemplate.value)
  cliCommand.value = command
  preferenceStore.SET_USER_DATA({
    type: 'cliCommand',
    value: command
  })
  preferenceStore.SET_USER_DATA({
    type: 'cliScript',
    value: command
  })
  preferenceStore.SET_USER_DATA({
    type: 'cliArgs',
    value: parsedArgs
  })
  if (showToast) {
    notice.notify({
      title: t('preferences.image.uploader.saveConfig'),
      message: t('preferences.image.uploader.scriptConfigSaved'),
      type: 'primary'
    })
  }
}

const save = (): void => {
  saveCustomCliConfig(true)
}

const chooseCustomCliExecutable = async (): Promise<void> => {
  const selectedPath = await window.uploader.pickExecutable({ kind: 'cli' })
  if (!selectedPath) return
  cliCommand.value = selectedPath
  saveCustomCliConfig(false)
}

const insertFilePathPlaceholder = (): void => {
  const current = cliArgsTemplate.value
  const input = cliArgsInputEl.value
  if (input && typeof input.selectionStart === 'number' && typeof input.selectionEnd === 'number') {
    const start = input.selectionStart
    const end = input.selectionEnd
    const before = current.slice(0, start)
    const after = current.slice(end)
    const needLeadingSpace = before.length > 0 && !/\s$/.test(before) ? ' ' : ''
    const needTrailingSpace = after.length > 0 && !/^\s/.test(after) ? ' ' : ''
    cliArgsTemplate.value = `${before}${needLeadingSpace}${FILE_PATH_PLACEHOLDER}${needTrailingSpace}${after}`
  } else {
    cliArgsTemplate.value = current.trim()
      ? `${current.trim()} ${FILE_PATH_PLACEHOLDER}`
      : FILE_PATH_PLACEHOLDER
  }
  saveCustomCliConfig(false)
}

const formatUploadFailureTitle = (result: UploaderTestResult): string => {
  if (result.timedOut) {
    return t('preferences.image.uploader.testFailedTimeout')
  }
  if (typeof result.exitCode === 'number') {
    return t('preferences.image.uploader.testFailedExit', { code: result.exitCode })
  }
  return result.error || t('preferences.image.uploader.testFailed')
}

const copyDiagnosticStderr = async (target: 'cli' | 'piclist', stderr: string): Promise<void> => {
  if (!stderr) return
  try {
    await navigator.clipboard.writeText(stderr)
    copiedStderrTarget.value = target
    if (copiedStderrTimer) clearTimeout(copiedStderrTimer)
    copiedStderrTimer = setTimeout(() => {
      copiedStderrTarget.value = null
      copiedStderrTimer = null
    }, 1500)
  } catch {
    /* ignore clipboard failure */
  }
}

const testCustomCliUpload = async (): Promise<void> => {
  if (isTestingCustomCli.value) return
  saveCustomCliConfig(false)
  isTestingCustomCli.value = true
  try {
    customCliTestResult.value = await window.uploader.testCustomCli({
      cliCommand: cliCommand.value,
      cliArgs: parseCliArgsTemplate(cliArgsTemplate.value)
    })
  } catch (error) {
    customCliTestResult.value = {
      ok: false,
      durationMs: 0,
      error: error instanceof Error ? error.message : String(error),
      stderr: error instanceof Error ? error.message : String(error)
    }
  } finally {
    isTestingCustomCli.value = false
  }
}

const savePiclistConfig = (): void => {
  const normalizedPort = Number.isInteger(piclistPort.value) && piclistPort.value >= 1 && piclistPort.value <= 65535
    ? piclistPort.value
    : 36677
  piclistPort.value = normalizedPort
  const trimmedPath = piclistAppPath.value.trim()
  piclistAppPath.value = trimmedPath
  preferenceStore.SET_USER_DATA({
    type: 'piclistMode',
    value: piclistMode.value
  })
  preferenceStore.SET_USER_DATA({
    type: 'piclistPort',
    value: normalizedPort
  })
  preferenceStore.SET_USER_DATA({
    type: 'piclistAppPath',
    value: trimmedPath
  })
  refreshPiclistStatus().catch(() => undefined)
}

const onPiclistModeChange = (value: string | number | boolean): void => {
  piclistMode.value = value === 'cli' ? 'cli' : 'http'
  savePiclistConfig()
}

const choosePiclistPath = async (): Promise<void> => {
  const selectedPath = await window.uploader.pickExecutable({ kind: 'piclist' })
  if (!selectedPath) return
  piclistAppPath.value = selectedPath
  savePiclistConfig()
}

const testPiclistUpload = async (): Promise<void> => {
  if (isTestingPiclist.value) return
  savePiclistConfig()
  isTestingPiclist.value = true
  try {
    piclistTestResult.value = await window.uploader.testPiclist({
      mode: piclistMode.value,
      port: piclistPort.value,
      appPath: piclistAppPath.value
    })
    refreshPiclistStatus().catch(() => undefined)
  } catch (error) {
    piclistTestResult.value = {
      ok: false,
      durationMs: 0,
      error: error instanceof Error ? error.message : String(error),
      stderr: error instanceof Error ? error.message : String(error)
    }
  } finally {
    isTestingPiclist.value = false
  }
}

const savePicgoAppPath = (): void => {
  const value = picgoAppPath.value.trim()
  picgoAppPath.value = value
  prefPicgoAppPath.value = value
  preferenceStore.SET_USER_DATA({
    type: 'picgoAppPath',
    value
  })
}

const choosePicgoAppPath = async (): Promise<void> => {
  const selectedPath = await window.uploader.pickPicgoAppPath()
  if (!selectedPath) return
  picgoAppPath.value = selectedPath
  savePicgoAppPath()
}

const testPicgoApp = async (): Promise<void> => {
  if (isTestingPicgoApp.value) return
  if (!picgoAppPath.value) ensurePicgoAppPath()
  savePicgoAppPath()
  isTestingPicgoApp.value = true

  try {
    const url = await window.uploader.testPicgoApp(picgoAppPath.value)
    notice.notify({
      title: 'Test Uploader',
      message: url,
      type: 'primary'
    })
  } catch (error) {
    notice.notify({
      title: 'Test Uploader',
      message: error instanceof Error ? error.message : String(error),
      type: 'warning'
    })
  } finally {
    isTestingPicgoApp.value = false
  }
}

const setCurrentUploader = (value: string | number | boolean): void => {
  if (value === 'picgoApp') ensurePicgoAppPath()
  if (value === 'piclist') ensurePiclistConfig()
  const type = 'currentUploader'
  preferenceStore.SET_USER_DATA({ type, value })
}

// Manually trigger detection (retained for debugging)
const manualDetection = async (): Promise<void> => {
  if (isDetecting.value) return

  // Hide the standalone refresh button for 0.5 seconds
  showStandaloneRefreshButton.value = false

  // Re-show the button and start detection after 0.5 seconds
  setTimeout(() => {
    showStandaloneRefreshButton.value = true

    isDetecting.value = true
    // Start loading animation
    startLoadingAnimation()

    testPicgo().finally(() => {
      isDetecting.value = false
    })
  }, 500)
}

const formatDetectionTime = (time: string | null | undefined): string => {
  if (!time) return t('preferences.image.uploader.neverDetected')
  const date = new Date(time)
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })
}

const getLastSuccessTime = (): string => {
  return lastSuccessTime.value
    ? formatDetectionTime(lastSuccessTime.value)
    : t('preferences.image.uploader.neverSuccessful')
}

// Get status indicator CSS class
const getStatusIndicatorClass = (): string => {
  if (picgoDetectionFailed.value) {
    return 'status-error'
  } else if (picgoExists.value) {
    return 'status-success'
  } else {
    return 'status-not-found'
  }
}

// Start loading animation
const startLoadingAnimation = () => {
  // Clear previous timers
  if (animationTimer.value) {
    clearInterval(animationTimer.value)
  }
  if (buttonTimer.value) {
    clearTimeout(buttonTimer.value)
  }
  if (initialButtonTimer.value) {
    clearTimeout(initialButtonTimer.value)
  }

  // Reset all state, then immediately show the loading animation instead of the initial button
  showStatusIndicator.value = false
  showInitialButton.value = false
  showRefreshButton.value = false
  animationActive.value = false
  showLoadingAnimation.value = true

  // Immediately start the animation timer without delay
  animationTimer.value = setInterval(() => {
    animationActive.value = !animationActive.value
  }, 1000)

  // Show the refresh button after 6 seconds (3s detection time + 3s extra wait)
  buttonTimer.value = setTimeout(() => {
    showLoadingAnimation.value = false
    showRefreshButton.value = true
    if (animationTimer.value) {
      clearInterval(animationTimer.value)
      animationTimer.value = null
    }
  }, 6000)
}

// Stop animation and hide buttons
const stopAnimationAndButton = () => {
  showInitialButton.value = false
  showLoadingAnimation.value = false
  showRefreshButton.value = false
  showStatusIndicator.value = true
  animationActive.value = false

  // Clear all timers
  if (animationTimer.value) {
    clearInterval(animationTimer.value)
    animationTimer.value = null
  }
  if (buttonTimer.value) {
    clearTimeout(buttonTimer.value)
    buttonTimer.value = null
  }
  if (initialButtonTimer.value) {
    clearTimeout(initialButtonTimer.value)
    initialButtonTimer.value = null
  }
}

const testPicgo = async (): Promise<void> => {
  lastDetectionTime.value = new Date().toISOString()

  const debugMessages: string[] = []
  debugMessages.push(`Detection time: ${new Date().toLocaleString()}`)

  // Add environment information
  debugMessages.push(`Platform: ${window.process?.platform || 'unknown'}`)
  debugMessages.push('Process type: renderer')

  if (typeof window.commandExists === 'undefined') {
    const errorMsg = 'commandExists is not exposed on the window object'
    console.error('✗', errorMsg)
    debugMessages.push(`✗ ${errorMsg}`)
    debugMessages.push('Check whether the preload script is loaded correctly')
    picgoExists.value = false
    picgoDetectionFailed.value = true
    picgoDetectionStatus.value = t('preferences.image.uploader.picgoDetectionFailed')
    picgoDebugInfo.value = debugMessages.join('\n')
    stopAnimationAndButton()
    return
  }

  debugMessages.push('✓ commandExists is exposed on the window object')

  if (typeof window.commandExists.exists !== 'function') {
    const errorMsg = 'commandExists.exists method is unavailable'
    const availableKeys = Object.keys(window.commandExists).join(', ')
    console.error('✗', errorMsg)
    debugMessages.push(`✗ ${errorMsg}`)
    debugMessages.push(`Available methods: ${availableKeys}`)
    picgoExists.value = false
    picgoDetectionFailed.value = true
    picgoDetectionStatus.value = t('preferences.image.uploader.picgoDetectionFailed')
    picgoDebugInfo.value = debugMessages.join('\n')
    stopAnimationAndButton()
    return
  }

  debugMessages.push('✓ commandExists.exists method is available')

  try {
    debugMessages.push('Detecting PicGo command...')

    // First test some basic commands
    const nodeExists = await window.commandExists.exists('node')
    const npmExists = await window.commandExists.exists('npm')
    debugMessages.push(`Node.js detection: ${nodeExists ? '✓' : '✗'}`)
    debugMessages.push(`npm detection: ${npmExists ? '✓' : '✗'}`)

    const result = await window.commandExists.exists('picgo')
    debugMessages.push(`PicGo detection result: ${result}`)

    picgoExists.value = result

    if (result) {
      debugMessages.push('✓ PicGo command detected successfully')
      picgoDetectionFailed.value = false
      picgoDetectionStatus.value = t('preferences.image.uploader.picgoInstalled')
      // Record the successful detection time
      lastSuccessTime.value = new Date().toISOString()
      consecutiveFailures.value = 0 // Reset failure count
    } else {
      debugMessages.push('✗ PicGo command not found')
      debugMessages.push('Possible causes:')
      debugMessages.push('1. PicGo is not installed')
      debugMessages.push('2. PATH environment variable issue')
      debugMessages.push('3. Electron environment restriction')
      picgoDetectionFailed.value = false // Detection succeeded; PicGo is simply not installed
      picgoDetectionStatus.value = t('preferences.image.uploader.picgoNotInstalled')
    }
  } catch (error) {
    console.error('PicGo detection failed:', error)
    const message = error instanceof Error ? error.message : String(error)
    const stack = error instanceof Error ? error.stack : undefined
    debugMessages.push(`✗ Detection error: ${message}`)
    if (stack) {
      debugMessages.push(`Error stack: ${stack}`)
    }
    picgoExists.value = false
    picgoDetectionFailed.value = true
    picgoDetectionStatus.value = t('preferences.image.uploader.picgoDetectionFailed')
    consecutiveFailures.value++ // Increment failure count
  }

  picgoDebugInfo.value = debugMessages.join('\n')

  // Stop animation after detection completes
  stopAnimationAndButton()
}

</script>

<style scoped>
.pref-image-uploader {
  color: var(--text-secondary);
  font-size: 14px;
}

.pref-image-uploader .current-uploader {
  margin: 20px 0;
}

.pref-image-uploader .warning {
  color: var(--color-warning);
}

.pref-image-uploader .link {
  color: var(--color-accent);
  cursor: pointer;
}

.pref-image-uploader .link .link-icon {
  margin-left: 2px;
  vertical-align: -2px;
  opacity: 0.7;
  color: var(--icon-secondary);
}
.pref-image-uploader .link .link-icon:hover {
  color: var(--color-accent);
}

.pref-image-uploader .detection-status {
  margin: 15px 0;
  padding: 15px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-elevated);
}

.pref-image-uploader .detection-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
}

.pref-image-uploader .detection-status h6 {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--text-primary);
}

.pref-image-uploader .retest-button {
  font-size: 12px;
  padding: 4px 8px;
}

.pref-image-uploader .status-info {
  padding: 8px 12px;
  border-radius: 4px;
  margin-bottom: 10px;
  font-weight: 500;
}

.pref-image-uploader .status-info.success {
  background: var(--color-success-soft);
  color: var(--color-success);
  border: 1px solid var(--color-success);
}

.pref-image-uploader .status-info.warning {
  background: var(--color-warning-soft);
  color: var(--color-warning);
  border: 1px solid var(--color-warning);
}

.pref-image-uploader .status-text {
  font-weight: 500;
  margin-bottom: 4px;
}

.pref-image-uploader .detection-time {
  font-size: 12px;
  opacity: 0.7;
  font-weight: normal;
}

.pref-image-uploader .detection-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pref-image-uploader .standalone-refresh-button {
  background: none;
  border: 1px solid var(--border-default);
  cursor: pointer;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  color: var(--icon-secondary);
  transition: background-color var(--motion-fast), border-color var(--motion-fast), color var(--motion-fast);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  min-width: 28px;
  height: 28px;
}

.pref-image-uploader .standalone-refresh-button:hover {
  background-color: var(--surface-hover);
  color: var(--color-accent);
  border-color: var(--color-accent);
}

.pref-image-uploader .standalone-refresh-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.pref-image-uploader .standalone-refresh-button:disabled:hover {
  background: none;
  color: var(--icon-secondary);
  border-color: var(--border-default);
}

.pref-image-uploader .detection-status-indicator {
  display: flex;
  align-items: center;
  gap: 10px;
}

.pref-image-uploader .detection-animation-container {
  display: flex;
  align-items: center;
  margin-left: 8px;
}

.pref-image-uploader .loading-dot {
  width: 8px;
  height: 8px;
  background-color: var(--color-accent);
  border-radius: 50%;
  opacity: 0.3;
  transition: opacity 0.3s ease;
}

.pref-image-uploader .loading-dot.animate {
  opacity: 1;
}

.pref-image-uploader .refresh-button {
  background: none;
  border: none;
  cursor: pointer;
  padding: 4px;
  border-radius: 3px;
  color: var(--icon-secondary);
  transition: background-color var(--motion-fast), color var(--motion-fast);
  display: flex;
  align-items: center;
  justify-content: center;
}

.pref-image-uploader .refresh-button:hover {
  background-color: var(--surface-hover);
  color: var(--color-accent);
}

.pref-image-uploader .refresh-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.pref-image-uploader .refresh-button:disabled:hover {
  background: none;
  color: var(--icon-secondary);
}

.pref-image-uploader .initial-button {
  background: none;
  border: none;
  cursor: default;
  padding: 4px;
  border-radius: 3px;
  color: var(--icon-secondary);
  transition: background-color var(--motion-fast), color var(--motion-fast);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.pref-image-uploader .initial-button:hover {
  background-color: var(--surface-hover);
  color: var(--color-accent);
}

.pref-image-uploader .status-indicator {
  background: none;
  border: none;
  cursor: pointer;
  padding: 4px;
  border-radius: 3px;
  transition: background-color var(--motion-fast), color var(--motion-fast);
  display: flex;
  align-items: center;
  justify-content: center;
}

.pref-image-uploader .status-indicator.status-success {
  color: var(--color-success);
}

.pref-image-uploader .status-indicator.status-error {
  color: var(--color-danger);
}

.pref-image-uploader .status-indicator.status-not-found {
  color: var(--icon-secondary);
}

.pref-image-uploader .status-indicator:hover {
  background-color: var(--surface-hover);
}

.pref-image-uploader .success-time {
  font-size: 12px;
  opacity: 0.7;
  font-weight: normal;
  color: var(--color-success);
}

.pref-image-uploader .detection-status-indicator {
  font-size: 12px;
  font-weight: 500;
}

.pref-image-uploader .detecting-indicator {
  color: var(--color-accent);
  animation: pulse 1.5s ease-in-out infinite;
}

.pref-image-uploader .auto-detection-info {
  color: var(--text-tertiary);
}

@keyframes pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.5;
  }
}

@media (prefers-reduced-motion: reduce) {
  .pref-image-uploader .auto-detection-info,
  .pref-image-uploader .detecting,
  .pref-image-uploader .loading-dot.animate {
    animation: none;
  }
}

.pref-image-uploader .install-commands {
  margin-top: 12px;
  padding: 12px;
  background-color: var(--surface-elevated);
  border-radius: 6px;
  border: 1px solid var(--border-subtle);
  border-left: 2px solid var(--color-warning);
}

.pref-image-uploader .install-title {
  font-weight: 500;
  margin-bottom: 8px;
  color: var(--text-primary);
  font-size: 13px;
}

.pref-image-uploader .install-options {
  margin-bottom: 12px;
}

.pref-image-uploader .install-option {
  margin-bottom: 6px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.pref-image-uploader .install-option strong {
  min-width: 50px;
  font-size: 12px;
  color: var(--text-tertiary);
}

.pref-image-uploader .install-command {
  background-color: var(--surface-chrome);
  padding: 2px 6px;
  border-radius: 3px;
  font-family: 'Monaco', 'Menlo', 'Ubuntu Mono', monospace;
  font-size: 11px;
  color: var(--text-primary);
  border: 1px solid var(--border-subtle);
  user-select: all;
}

.pref-image-uploader .install-link {
  margin: 10px 0;
  font-size: 13px;
}

.pref-image-uploader .usage-guide {
  margin-top: 15px;
  padding: 15px;
  background-color: var(--surface-elevated);
  border-radius: 6px;
  border: 1px solid var(--border-subtle);
  border-left: 2px solid var(--color-accent);
}

.pref-image-uploader .usage-title {
  font-weight: 500;
  margin-bottom: 12px;
  color: var(--text-primary);
  font-size: 14px;
}

.pref-image-uploader .usage-content {
  margin-bottom: 12px;
}

.pref-image-uploader .usage-step {
  margin-bottom: 12px;
  padding: 8px 0;
}

.pref-image-uploader .usage-step strong {
  color: var(--text-primary);
  font-size: 13px;
  display: block;
  margin-bottom: 4px;
}

.pref-image-uploader .usage-description {
  font-size: 12px;
  color: var(--text-tertiary);
  margin-bottom: 6px;
  line-height: 1.4;
}

.pref-image-uploader .usage-command {
  background-color: var(--surface-chrome);
  padding: 4px 8px;
  border-radius: 3px;
  font-family: 'Monaco', 'Menlo', 'Ubuntu Mono', monospace;
  font-size: 11px;
  color: var(--text-primary);
  border: 1px solid var(--border-subtle);
  user-select: all;
  display: inline-block;
}

.pref-image-uploader .usage-link {
  margin-top: 8px;
  font-size: 13px;
}

.pref-image-uploader .debug-info {
  margin-top: 15px;
}

.pref-image-uploader .debug-info summary {
  cursor: pointer;
  font-size: 13px;
  color: var(--text-tertiary);
  margin-bottom: 8px;
}

.pref-image-uploader .debug-info pre {
  background: var(--codeBgColor, #f8f9fa);
  border: 1px solid var(--border-subtle);
  border-radius: 4px;
  padding: 10px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-primary);
  white-space: pre-wrap;
  word-wrap: break-word;
  max-height: 200px;
  overflow-y: auto;
}

.pref-image-uploader .description {
  margin-top: 20px;
  margin-bottom: 20px;
}

.pref-image-uploader .form-group {
  margin: 20px 0 0 0;
}

.pref-image-uploader .picgo-app-path {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pref-image-uploader .picgo-app-path .el-input {
  flex: 1;
  min-width: 0;
}

.pref-image-uploader .picgo-app-path :deep(.el-input__wrapper) {
  background: var(--surface-editor);
  box-shadow: 0 0 0 1px var(--border-default) inset;
}

.pref-image-uploader .picgo-app-path :deep(.el-input__wrapper.is-focus) {
  box-shadow: 0 0 0 1px var(--border-focus) inset;
}

.pref-image-uploader .picgo-app-path :deep(.el-input__inner) {
  background: transparent;
  color: var(--text-primary);
}

.pref-image-uploader .picgo-app-browse {
  flex: 0 0 auto;
}

.pref-image-uploader .label {
  margin-bottom: 10px;
}

.pref-image-uploader .el-button.btn-reset,
.pref-image-uploader .button-group {
  margin-top: 30px;
}

.pref-image-uploader .uploader-card {
  margin-top: 14px;
  padding: 14px 16px;
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
}

.pref-image-uploader .uploader-card-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.pref-image-uploader .uploader-input {
  width: 100%;
  height: 30px;
  padding: 0 10px;
  background: var(--surface-editor);
  color: var(--text-primary);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  font-size: 12px;
  box-sizing: border-box;
}

.pref-image-uploader .uploader-input:focus-visible {
  outline: none;
  border-color: var(--border-focus);
}

.pref-image-uploader .mono,
.pref-image-uploader .mono-el-input :deep(.el-input__inner) {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.pref-image-uploader .piclist-port-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pref-image-uploader .piclist-port-input {
  width: 110px;
  flex: 0 0 auto;
}

.pref-image-uploader .uploader-endpoint-preview {
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  background: var(--surface-elevated);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
}

.pref-image-uploader .cli-chip-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

.pref-image-uploader .uploader-var-chip {
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--color-accent-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  cursor: pointer;
}

.pref-image-uploader .uploader-var-chip:hover {
  background: var(--surface-hover);
  border-color: var(--border-focus);
}

.pref-image-uploader .cli-security-hint {
  font-size: 12px;
  color: var(--text-tertiary);
}

.pref-image-uploader .uploader-action-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.pref-image-uploader .uploader-ready-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--text-tertiary);
}

.pref-image-uploader .uploader-ready-pill.is-ready {
  color: var(--color-success-text);
}

.pref-image-uploader .uploader-result-alert {
  margin-top: 14px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  font-size: 12px;
}

.pref-image-uploader .uploader-result-alert.is-success {
  background: var(--color-success-soft);
  border: 1px solid var(--color-success);
  color: var(--color-success-text);
}

.pref-image-uploader .uploader-result-alert.is-danger {
  background: var(--color-danger-soft);
  border: 1px solid var(--color-danger);
  color: var(--color-danger-text);
}

.pref-image-uploader .result-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pref-image-uploader .result-url {
  display: block;
  margin-top: 4px;
  font-size: 11px;
  word-break: break-all;
}

.pref-image-uploader .copy-stderr-btn {
  padding: 2px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  font-size: 11px;
  cursor: pointer;
}

.pref-image-uploader .copy-stderr-btn:hover {
  background: var(--surface-hover);
}

.pref-image-uploader .stderr-diagnostic-box {
  margin: 8px 0 0;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  line-height: 1.45;
  max-height: calc(6 * 1.45em + 16px);
  overflow-y: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

</style>
