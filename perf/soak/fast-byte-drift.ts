const countBufferDiff = (a: Buffer, b: Buffer): number => {
  const minLen = Math.min(a.length, b.length)
  let diff = Math.abs(a.length - b.length)
  for (let i = 0; i < minLen; i += 1) {
    if (a[i] !== b[i]) diff += 1
  }
  return diff
}

/**
 * Computes UTF-8 byte drift across all unchanged paragraphs/delimiters after a
 * single known token insertion. Returns 0 iff every byte outside the single
 * edited paragraph containing `insertedToken` is identical.
 */
export const countUnchangedByteDrift = (
  before: string | Buffer,
  after: string | Buffer,
  insertedToken: string
): number => {
  const beforeBuf = Buffer.isBuffer(before) ? before : Buffer.from(before, 'utf8')
  const afterBuf = Buffer.isBuffer(after) ? after : Buffer.from(after, 'utf8')
  const beforeStr = Buffer.isBuffer(before) ? before.toString('utf8') : before
  const afterStr = Buffer.isBuffer(after) ? after.toString('utf8') : after

  if (insertedToken.length === 0) {
    return countBufferDiff(beforeBuf, afterBuf)
  }

  const tokenIdx = afterStr.indexOf(insertedToken)
  if (tokenIdx === -1) {
    return Math.max(1, Buffer.byteLength(insertedToken, 'utf8'))
  }
  if (afterStr.indexOf(insertedToken, tokenIdx + insertedToken.length) !== -1) {
    return Math.max(1, Buffer.byteLength(insertedToken, 'utf8'))
  }

  const withoutToken =
    afterStr.slice(0, tokenIdx) + afterStr.slice(tokenIdx + insertedToken.length)
  const withoutTokenBuf = Buffer.from(withoutToken, 'utf8')
  if (Buffer.compare(beforeBuf, withoutTokenBuf) === 0) {
    return 0
  }

  const beforeParts = beforeStr.split(/(\r?\n\r?\n)/)
  const afterParts = afterStr.split(/(\r?\n\r?\n)/)
  if (beforeParts.length !== afterParts.length) {
    return Math.max(1, countBufferDiff(beforeBuf, withoutTokenBuf))
  }

  let offset = 0
  let editedIndex = -1
  for (let i = 0; i < afterParts.length; i += 1) {
    const part = afterParts[i] as string
    if (tokenIdx >= offset && tokenIdx < offset + part.length) {
      editedIndex = i
      break
    }
    offset += part.length
  }

  let driftBytes = 0
  for (let i = 0; i < beforeParts.length; i += 1) {
    if (i === editedIndex) continue
    driftBytes += countBufferDiff(
      Buffer.from(beforeParts[i] as string, 'utf8'),
      Buffer.from(afterParts[i] as string, 'utf8')
    )
  }
  return driftBytes
}
