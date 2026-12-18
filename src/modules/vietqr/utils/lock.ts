const activeLocks = new Map<string, Promise<unknown>>()

export async function withVietqrKeyLock<T>(
  key: string,
  fn: () => Promise<T>
): Promise<T> {
  const previous = activeLocks.get(key) ?? Promise.resolve()
  const run = previous.catch(() => undefined).then(fn)
  const settled = run.then(
    () => undefined,
    () => undefined
  )
  activeLocks.set(key, settled)
  try {
    return await run
  } finally {
    if (activeLocks.get(key) === settled) {
      activeLocks.delete(key)
    }
  }
}
