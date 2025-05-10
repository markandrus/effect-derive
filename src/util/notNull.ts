export function notNull<T>(t: T): Exclude<T, null | undefined> {
  if (t === null) {
    throw new Error('Got null')
  } else if (t === undefined) {
    throw new Error('Got undefined')
  }
  return t as Exclude<T, null | undefined>
}
