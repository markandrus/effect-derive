import type * as Option from 'effect/Option'

/** One field for each kind of shape the deriver understands. */
// @instance Covariant, Foldable, Traversable Option from "@markandrus/effect-derive-runtime/instances/Option#OptionInstance"
// @derive Covariant, Foldable, Traversable
export type Complex<A> = {
  plain: A
  untouched: string
  pair: [A, A]
  labelled: readonly [label: string, value: A]
  nonEmpty: readonly [A, ...A[]]
  variadic: [first: string, ...middle: A[], last: A]
  nullable: A[] | null
  optional?: A[]
  nested: { deep: { deeper: A } }
  list: A[]
  matrix: ReadonlyArray<ReadonlyArray<A>>
  dictionary: Record<string, A>
  axes: Record<'x' | 'y', A>
  index: { [key: string]: A }
  option: Option.Option<A>
  inline: { kind: 'one'; value: A; fallback?: A[] } | { kind: 'many'; values: A[] } | { kind: 'none' }
  maybeNested: { inner: A } | null | undefined
  structural: string | A[] | { boxed: A }
  intersection: Meta & Labelled<A> & { extra: A }
  'quoted-name': A
}

export type Meta = { id: number }

/** The result of a function that takes parameters is fine for Covariant, and rules out Foldable and Traversable. */
// @derive Covariant
export type Reader<R, A> = { run: (r: R) => A }

// @derive Covariant, Foldable, Traversable
export interface Labelled<A> {
  readonly label: string
  readonly value: A
}
