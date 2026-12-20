import type {
  EditorHostPort,
  InkivaKernelKind,
  KernelDiagnostics
} from './EditorHostPort'
import { InkivayaHostAdapter, type InkivayaHostAdapterOptions } from './InkivayaHostAdapter'
import { MuyaHostAdapter, type MuyaHostAdapterOptions } from './MuyaHostAdapter'

export const SUPPORTED_KERNELS: readonly InkivaKernelKind[] = ['muya', 'inkivaya']

const readWindowEnvKernel = (): string | undefined => {
  const g = globalThis as unknown as {
    window?: { electron?: { process?: { env?: Record<string, string | undefined> } } }
  }
  return g.window?.electron?.process?.env?.INKIVA_KERNEL
}

const readProcessEnvKernel = (): string | undefined => {
  const g = globalThis as unknown as {
    process?: { env?: Record<string, string | undefined> }
  }
  return g.process?.env?.INKIVA_KERNEL
}

const resolveRawKernelSource = (
  override?: string
): { raw: string | undefined; source: KernelDiagnostics['source'] } => {
  if (override !== undefined) return { raw: override, source: 'override' }
  const windowEnv = readWindowEnvKernel()
  if (windowEnv !== undefined) return { raw: windowEnv, source: 'window-env' }
  const processEnv = readProcessEnvKernel()
  if (processEnv !== undefined) return { raw: processEnv, source: 'process-env' }
  return { raw: undefined, source: 'default' }
}

const normalizeKernelValue = (
  raw: string | undefined
): { kernel: InkivaKernelKind; fallbackUsed: boolean } => {
  if (raw === undefined || raw.trim() === '') {
    return { kernel: 'inkivaya', fallbackUsed: false }
  }
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'muya' || normalized === 'inkivaya') {
    return { kernel: normalized, fallbackUsed: false }
  }
  return { kernel: 'inkivaya', fallbackUsed: true }
}

export const resolveActiveKernel = (override?: string): InkivaKernelKind => {
  const { raw } = resolveRawKernelSource(override)
  return normalizeKernelValue(raw).kernel
}

export const getKernelDiagnostics = (override?: string): KernelDiagnostics => {
  const { raw, source } = resolveRawKernelSource(override)
  const { kernel, fallbackUsed } = normalizeKernelValue(raw)
  return {
    activeKernel: kernel,
    requestedKernel: raw ?? null,
    source,
    fallbackUsed,
    supportedKernels: SUPPORTED_KERNELS
  }
}

export interface CreateEditorHostDeps {
  muya?: MuyaHostAdapterOptions
  inkivaya?: InkivayaHostAdapterOptions
}

export const createEditorHost = (
  kernel?: InkivaKernelKind,
  deps: CreateEditorHostDeps = {}
): EditorHostPort => {
  const resolved = kernel ?? resolveActiveKernel()
  if (resolved === 'inkivaya') {
    return new InkivayaHostAdapter(deps.inkivaya)
  }
  return new MuyaHostAdapter(deps.muya)
}
