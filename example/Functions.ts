import type { Predicate } from './Predicate.ts'

export type Named = { name: string }

/**
 * One field for each way a function can mention the type parameter: what example/Complex.ts is for data, this is
 * for functions. A is produced by some fields and consumed by others, so the class is Invariant.
 */
// @derive Invariant
export type Functions<A> = {
  produce: () => A
  consume: (a: A) => void
  both: (a: A) => A
  callback: (listener: (a: A) => void) => void
  variadic: (label: string, ...rest: A[]) => number
  flagged: (a: A, flag?: boolean) => [A, A]
  record: (entry: { value: A; done: (a: A) => void }) => { value: A }
  optional?: (a: A) => A
  nullable: ((a: A) => boolean) | null
  inline: { kind: 'run'; run: (a: A) => A } | { kind: 'value'; value: A }
  list: ReadonlyArray<(a: A) => A>
  predicate: Predicate<A>
  twice: (predicate: Predicate<A>) => Predicate<A>
  self: (f: A, to: A) => A
  tuple: (pair: [A, string], more: readonly [A, ...A[]]) => [string, ...A[]]
  choice: (value: string | A[] | { boxed: A } | null) => A[] | null
  tagged: (event: { kind: 'value'; value: A; previous?: A[] } | { kind: 'end' }) => void
  dictionary: (byName: Record<string, A>, extra: Named & { value: A }) => Map<string, A>
}
