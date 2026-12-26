/**
 * The type itself in every kind of position the deriver finds it in: what example/Complex.ts is for fields, this is
 * for recursion.
 */
// @derive Covariant, Foldable, Traversable
export type Knot<A> = {
  value: A
  nullable: Knot<A> | null
  optional?: Knot<A>
  tuple: [Knot<A> | null, A, ...Knot<A>[]]
  nested: { deep: { deeper: Knot<A> | null } }
  inline: { kind: 'leaf'; value: A } | { kind: 'node'; left: Knot<A>; value: A; right: Knot<A> }
  structural: string | Knot<A>[] | { boxed: A; inner: Knot<A> | null }
  matrix: ReadonlyArray<ReadonlyArray<Knot<A>>>
  lazy: () => Knot<A> | null
  intersection: Tied<A> & { extra: A }
  last: A
}

/** Reached from Knot and leading back to it. */
export type Tied<A> = { tie: A; back: Knot<A> | null }
