import {
  computeWordGoalProgress,
  normalizeWordGoalTarget
} from '@shared/wordGoal/wordGoalEngine'
import type {
  AmbientNoisePreset,
  AmbientNoiseSettings,
  FocusMode,
  FocusSessionConfig,
  FocusSessionSnapshot,
  FocusSessionState
} from '@shared/types/outlineExt'

const VALID_AMBIENT_PRESETS = new Set<AmbientNoisePreset>([
  'none',
  'rain',
  'forest',
  'cafe',
  'brown-noise'
])

/**
 * Validate and clamp ambient white-noise preset parameters for BL-126 Focus Cockpit.
 */
export function validateAmbientNoiseSettings(
  input?: Partial<AmbientNoiseSettings>
): AmbientNoiseSettings {
  const preset = input?.preset ?? 'none'
  if (!VALID_AMBIENT_PRESETS.has(preset)) {
    throw new Error(`Unsupported ambient noise preset: ${String(preset)}`)
  }
  const rawVolume = input?.volume ?? 0.5
  if (typeof rawVolume !== 'number' || !Number.isFinite(rawVolume)) {
    throw new Error('Ambient noise volume must be a finite number.')
  }
  return {
    preset,
    volume: Math.min(1, Math.max(0, Number(rawVolume.toFixed(3))))
  }
}

/**
 * Pure deterministic state machine driving BL-126 Focus Cockpit sessions
 * (pomodoro, freeflow, and sprint) without timers, disk I/O, or audio side effects.
 */
export class FocusCockpitStateMachine {
  private mode: FocusMode
  private state: FocusSessionState = 'idle'
  private startedAtMs: number | null = null
  private lastTickMs: number | null = null
  private elapsedMs = 0
  private readonly targetDurationMs: number | null
  private readonly initialWords: number
  private currentWords: number
  private readonly targetNetWords: number | null
  private ambientNoise: AmbientNoiseSettings
  private typewriterCentered: boolean
  private spotlightParagraph: boolean

  constructor(config: FocusSessionConfig = {}) {
    this.mode = config.mode ?? 'pomodoro'
    this.initialWords = Math.max(0, Math.round(config.initialWords ?? 0))
    this.currentWords = this.initialWords
    this.targetDurationMs =
      config.targetDurationMs !== undefined
        ? config.targetDurationMs
        : this.mode === 'pomodoro'
          ? 25 * 60_000
          : null
    this.targetNetWords = normalizeWordGoalTarget(config.targetNetWords)
    this.ambientNoise = validateAmbientNoiseSettings(config.ambientNoise)
    this.typewriterCentered = config.typewriterCentered ?? true
    this.spotlightParagraph = config.spotlightParagraph ?? true
  }

  start(nowMs = Date.now()): FocusSessionSnapshot {
    if (this.state !== 'idle') {
      return this.getSnapshot()
    }
    this.state = 'running'
    this.startedAtMs = nowMs
    this.lastTickMs = nowMs
    this.elapsedMs = 0
    return this.getSnapshot()
  }

  tick(nowMs: number, currentWords?: number): FocusSessionSnapshot {
    if (typeof currentWords === 'number' && Number.isFinite(currentWords)) {
      this.currentWords = Math.max(0, Math.round(currentWords))
    }
    if (this.state === 'running' && this.lastTickMs !== null) {
      const delta = Math.max(0, nowMs - this.lastTickMs)
      this.elapsedMs += delta
      this.lastTickMs = nowMs
    }
    return this.getSnapshot()
  }

  pause(nowMs: number): FocusSessionSnapshot {
    if (this.state !== 'running') {
      return this.getSnapshot()
    }
    this.tick(nowMs)
    this.state = 'paused'
    this.lastTickMs = nowMs
    return this.getSnapshot()
  }

  resume(nowMs: number): FocusSessionSnapshot {
    if (this.state !== 'paused') {
      return this.getSnapshot()
    }
    this.state = 'running'
    this.lastTickMs = nowMs
    return this.getSnapshot()
  }

  complete(nowMs: number, currentWords?: number): FocusSessionSnapshot {
    if (this.state === 'running') {
      this.tick(nowMs, currentWords)
    } else if (typeof currentWords === 'number' && Number.isFinite(currentWords)) {
      this.currentWords = Math.max(0, Math.round(currentWords))
    }
    this.state = 'completed'
    this.lastTickMs = nowMs
    return this.getSnapshot()
  }

  setAmbientNoise(settings: Partial<AmbientNoiseSettings>): FocusSessionSnapshot {
    this.ambientNoise = validateAmbientNoiseSettings({
      ...this.ambientNoise,
      ...settings
    })
    return this.getSnapshot()
  }

  getSnapshot(): FocusSessionSnapshot {
    const netWords = Math.max(0, this.currentWords - this.initialWords)
    const goalProgress =
      this.targetNetWords !== null
        ? computeWordGoalProgress({
          currentWords: netWords,
          currentChars: netWords,
          target: this.targetNetWords,
          unit: 'words'
        })
        : null

    return {
      mode: this.mode,
      state: this.state,
      startedAtMs: this.startedAtMs,
      lastTickMs: this.lastTickMs,
      elapsedMs: this.elapsedMs,
      targetDurationMs: this.targetDurationMs,
      initialWords: this.initialWords,
      currentWords: this.currentWords,
      netWords,
      targetNetWords: this.targetNetWords,
      goalProgress,
      ambientNoise: { ...this.ambientNoise },
      typewriterCentered: this.typewriterCentered,
      spotlightParagraph: this.spotlightParagraph
    }
  }
}
