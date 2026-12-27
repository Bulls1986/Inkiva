export interface RecoveredCopy {
  pathname: string
  ordinal: number
  protectedAt?: number
}

export const getRecoveredCopy = (value: unknown): RecoveredCopy | undefined => {
  if (!value || typeof value !== 'object') return undefined
  const { pathname, ordinal, protectedAt } = value as Partial<RecoveredCopy>
  if (!pathname || typeof pathname !== 'string' ||
      typeof ordinal !== 'number' || !Number.isSafeInteger(ordinal) || ordinal < 1) {
    return undefined
  }

  return {
    pathname,
    ordinal,
    ...(typeof protectedAt === 'number' && protectedAt > 0 && protectedAt <= 8.64e15
      ? { protectedAt }
      : {})
  }
}
