export const FILE_PATH_PLACEHOLDER = '$' + '{filePath}'

export const parseCliArgsTemplate = (template: string): string[] => {
  const input = String(template || '').trim()
  if (!input) return []

  const args: string[] = []
  let current = ''
  let inToken = false
  let quote: '"' | "'" | null = null

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < input.length) {
        current += input[i + 1]
        i += 1
        continue
      }
      if (ch === quote) {
        quote = null
        inToken = true
        continue
      }
      current += ch
      inToken = true
      continue
    }

    if (ch === '"' || ch === "'") {
      quote = ch
      inToken = true
      continue
    }
    if (ch === '\\' && i + 1 < input.length) {
      current += input[i + 1]
      i += 1
      continue
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        args.push(current)
        current = ''
        inToken = false
      }
      continue
    }
    current += ch
    inToken = true
  }

  if (inToken) args.push(current)
  return args
}

export const formatCliArgsTemplate = (args: string[]): string => {
  return args
    .map((token) => (/[\s"'\\]/.test(token) ? `"${token.replace(/(["\\])/g, '\\$1')}"` : token))
    .join(' ')
}

export const expandCliArgs = (
  cliArgs: string[] | string | undefined,
  localPath: string
): string[] => {
  const rawTokens = Array.isArray(cliArgs)
    ? cliArgs.map((item) => String(item)).filter((item) => item.trim().length > 0)
    : typeof cliArgs === 'string'
      ? parseCliArgsTemplate(cliArgs)
      : []

  const hasPlaceholder = rawTokens.some((token) => token.includes(FILE_PATH_PLACEHOLDER))
  if (hasPlaceholder) {
    return rawTokens.map((token) => token.split(FILE_PATH_PLACEHOLDER).join(localPath))
  }
  return [...rawTokens, localPath]
}
