import type * as Option from 'effect/Option'

/**
 * One field for each kind of shape the deriver understands.
 *
 * @derive Covariant, Foldable, Traversable
 */
export type Shapes<A> = {
  plain: A
  untouched: string
  pair: [A, A]
  labelled: readonly [label: string, value: A]
  nullable: A | null
  optional?: A
  nested: { deep: { deeper: A } }
  list: A[]
  matrix: ReadonlyArray<ReadonlyArray<A>>
  dictionary: Record<string, A>
  axes: Record<'x' | 'y', A>
  index: { [key: string]: A }
  option: Option.Option<A>
  inline: { kind: 'one'; value: A; fallback?: A } | { kind: 'many'; values: A[] } | { kind: 'none' }
  maybeNested: { inner: A } | null | undefined
  'quoted-name': A
}

/**
 * A function result is fine for Covariant, and rules out Foldable and Traversable.
 *
 * @derive Covariant
 */
export type Reader<R, A> = { run: (r: R) => A }

/**
 * @derive Covariant, Foldable, Traversable
 */
export interface Labelled<A> {
  readonly label: string
  readonly value: A
}
