import {
  LIGHTBOX_REDACT_DEFAULT_ARROW_HEAD_LENGTH,
  LIGHTBOX_REDACT_DEFAULT_COLOR,
  LIGHTBOX_REDACT_DEFAULT_LINE_WIDTH,
  LIGHTBOX_REDACT_DEFAULT_MOSAIC_BLOCK_SIZE,
  type ArrowCommand,
  type LightboxRedactCommand,
  type MosaicCommand,
  type RectCommand
} from '@shared/types/lightboxRedact'

export interface LightboxRedactHistoryState {
  readonly commands: readonly LightboxRedactCommand[]
  readonly undoStack: readonly (readonly LightboxRedactCommand[])[]
  readonly redoStack: readonly (readonly LightboxRedactCommand[])[]
}

const MIN_GEOMETRY_SPAN = 2

function cloneCommand(cmd: LightboxRedactCommand): LightboxRedactCommand {
  return { ...cmd }
}

function cloneCommands(list: readonly LightboxRedactCommand[]): LightboxRedactCommand[] {
  return list.map(cloneCommand)
}

export function normalizeRectGeometry(
  x: number,
  y: number,
  width: number,
  height: number
): { x: number; y: number; width: number; height: number } | null {
  if (![x, y, width, height].every(Number.isFinite)) return null
  const nx = width < 0 ? x + width : x
  const ny = height < 0 ? y + height : y
  const nw = Math.abs(width)
  const nh = Math.abs(height)
  if (nw < MIN_GEOMETRY_SPAN || nh < MIN_GEOMETRY_SPAN) return null
  return { x: nx, y: ny, width: nw, height: nh }
}

export function normalizeRedactCommand(
  cmd: LightboxRedactCommand,
  fallbackId?: string
): LightboxRedactCommand | null {
  const id = (cmd.id ?? '').trim() || (fallbackId ?? '').trim()
  if (!id) return null

  if (cmd.tool === 'mosaic') {
    const geom = normalizeRectGeometry(cmd.x, cmd.y, cmd.width, cmd.height)
    if (!geom) return null
    const rawBlock = cmd.blockSize ?? LIGHTBOX_REDACT_DEFAULT_MOSAIC_BLOCK_SIZE
    const blockSize = Number.isFinite(rawBlock)
      ? Math.min(64, Math.max(4, Math.round(rawBlock)))
      : LIGHTBOX_REDACT_DEFAULT_MOSAIC_BLOCK_SIZE
    const normalized: MosaicCommand = {
      id,
      tool: 'mosaic',
      ...geom,
      blockSize
    }
    return normalized
  }

  if (cmd.tool === 'rect') {
    const geom = normalizeRectGeometry(cmd.x, cmd.y, cmd.width, cmd.height)
    if (!geom) return null
    const lineWidth = Number.isFinite(cmd.lineWidth)
      ? Math.min(24, Math.max(1, Number(cmd.lineWidth)))
      : LIGHTBOX_REDACT_DEFAULT_LINE_WIDTH
    const normalized: RectCommand = {
      id,
      tool: 'rect',
      ...geom,
      color: (cmd.color ?? '').trim() || LIGHTBOX_REDACT_DEFAULT_COLOR,
      lineWidth
    }
    return normalized
  }

  if (![cmd.x1, cmd.y1, cmd.x2, cmd.y2].every(Number.isFinite)) return null
  const dx = cmd.x2 - cmd.x1
  const dy = cmd.y2 - cmd.y1
  if (Math.hypot(dx, dy) < MIN_GEOMETRY_SPAN) return null
  const lineWidth = Number.isFinite(cmd.lineWidth)
    ? Math.min(24, Math.max(1, Number(cmd.lineWidth)))
    : LIGHTBOX_REDACT_DEFAULT_LINE_WIDTH
  const headLength = Number.isFinite(cmd.headLength)
    ? Math.min(48, Math.max(6, Number(cmd.headLength)))
    : LIGHTBOX_REDACT_DEFAULT_ARROW_HEAD_LENGTH
  const normalized: ArrowCommand = {
    id,
    tool: 'arrow',
    x1: cmd.x1,
    y1: cmd.y1,
    x2: cmd.x2,
    y2: cmd.y2,
    color: (cmd.color ?? '').trim() || LIGHTBOX_REDACT_DEFAULT_COLOR,
    lineWidth,
    headLength
  }
  return normalized
}

export function createLightboxRedactState(
  initialCommands: readonly LightboxRedactCommand[] = []
): LightboxRedactHistoryState {
  const valid: LightboxRedactCommand[] = []
  for (let i = 0; i < initialCommands.length; i += 1) {
    const normalized = normalizeRedactCommand(initialCommands[i], `redact-${i + 1}`)
    if (normalized) valid.push(normalized)
  }
  return {
    commands: valid,
    undoStack: [],
    redoStack: []
  }
}

export function pushRedactCommand(
  state: LightboxRedactHistoryState,
  command: LightboxRedactCommand
): { state: LightboxRedactHistoryState; applied: boolean } {
  const normalized = normalizeRedactCommand(command)
  if (!normalized) {
    return { state, applied: false }
  }
  return {
    applied: true,
    state: {
      commands: [...cloneCommands(state.commands), normalized],
      undoStack: [...state.undoStack, cloneCommands(state.commands)],
      redoStack: []
    }
  }
}

export function removeRedactCommand(
  state: LightboxRedactHistoryState,
  commandId: string
): { state: LightboxRedactHistoryState; removed: boolean } {
  const idx = state.commands.findIndex((c) => c.id === commandId)
  if (idx === -1) return { state, removed: false }
  const nextCommands = cloneCommands(state.commands)
  nextCommands.splice(idx, 1)
  return {
    removed: true,
    state: {
      commands: nextCommands,
      undoStack: [...state.undoStack, cloneCommands(state.commands)],
      redoStack: []
    }
  }
}

export function undoRedactCommand(state: LightboxRedactHistoryState): LightboxRedactHistoryState {
  if (state.undoStack.length === 0) return state
  const nextUndo = state.undoStack.slice(0, -1)
  const restored = cloneCommands(state.undoStack[state.undoStack.length - 1])
  return {
    commands: restored,
    undoStack: nextUndo,
    redoStack: [...state.redoStack, cloneCommands(state.commands)]
  }
}

export function redoRedactCommand(state: LightboxRedactHistoryState): LightboxRedactHistoryState {
  if (state.redoStack.length === 0) return state
  const nextRedo = state.redoStack.slice(0, -1)
  const restored = cloneCommands(state.redoStack[state.redoStack.length - 1])
  return {
    commands: restored,
    undoStack: [...state.undoStack, cloneCommands(state.commands)],
    redoStack: nextRedo
  }
}

export class LightboxRedactController {
  private state: LightboxRedactHistoryState
  private sequence = 0

  constructor(initialCommands: readonly LightboxRedactCommand[] = []) {
    this.state = createLightboxRedactState(initialCommands)
  }

  getCommands(): readonly LightboxRedactCommand[] {
    return cloneCommands(this.state.commands)
  }

  isDirty(): boolean {
    return this.state.commands.length > 0
  }

  canUndo(): boolean {
    return this.state.undoStack.length > 0
  }

  canRedo(): boolean {
    return this.state.redoStack.length > 0
  }

  apply(command: LightboxRedactCommand): boolean {
    this.sequence += 1
    const withId = command.id
      ? command
      : ({ ...command, id: `redact-${this.sequence}` } as LightboxRedactCommand)
    const next = pushRedactCommand(this.state, withId)
    this.state = next.state
    return next.applied
  }

  remove(commandId: string): boolean {
    const next = removeRedactCommand(this.state, commandId)
    this.state = next.state
    return next.removed
  }

  undo(): readonly LightboxRedactCommand[] {
    this.state = undoRedactCommand(this.state)
    return this.getCommands()
  }

  redo(): readonly LightboxRedactCommand[] {
    this.state = redoRedactCommand(this.state)
    return this.getCommands()
  }

  clear(): void {
    if (this.state.commands.length === 0) return
    this.state = {
      commands: [],
      undoStack: [...this.state.undoStack, cloneCommands(this.state.commands)],
      redoStack: []
    }
  }

  reset(): void {
    this.state = createLightboxRedactState()
  }
}
