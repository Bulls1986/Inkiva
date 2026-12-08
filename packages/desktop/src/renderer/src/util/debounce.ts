export type DebouncedFunction<T extends (...args: never[]) => unknown> = T & {
  cancel: () => void
}

export function debounce<T extends (...args: never[]) => unknown>(
  fn: T,
  waitMs: number
): DebouncedFunction<T> {
  let timer: ReturnType<typeof setTimeout> | null = null

  const debounced = ((...args: Parameters<T>) => {
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      fn(...args)
    }, waitMs)
  }) as DebouncedFunction<T>

  debounced.cancel = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  return debounced
}

export default debounce
