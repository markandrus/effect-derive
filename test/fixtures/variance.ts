// Types that hold functions, and the classes over two type parameters.

/** One field for each way a function can mention the type parameter. */
// @derive Invariant
export type Functions<A> = {
  variadic: (label: string, ...rest: A[]) => number
  flagged: (a: A, flag?: boolean) => [A, A]
  inline: { kind: 'run'; run: (a: A) => A } | { kind: 'value'; value: A }
}

/** Parameters that cannot be written out again are passed on as they come. */
// @derive Covariant
export type Destructured<A> = { get: ({ k }: { k: string }) => A }

/** A type parameter that the type does not hold a value of. */
export type Phantom<A> = { n: number; again: Phantom<A> | null }

// @derive Contravariant
export type WithPhantom<A> = { tag: Phantom<A>; set: (a: A) => void }

// @derive Foldable
export type LazyRose<A> = { head: A; tail: () => LazyRose<A>[] | null }

// Two type parameters -------------------------------------------------------------------------------------------------

/** The last two of four. */
// @derive Bicovariant
export type Four<X, Y, A, B> = { x: X; y: Y; a: A; b: B }

export type Triple<A, B, C> = { a: A; b: B; c: C }

// @derive Bicovariant
export type ThroughTriple<A, B> = { x: Triple<A, string, B>; y: Triple<string, A, B> }

export type Sink<A, B> = { a: (a: A) => void; b: (b: B) => void }

/** Consumed twice is produced. */
// @derive Bicovariant
export type ThroughSink<A, B> = { k: (s: Sink<A, B>) => void }

export type Fn<A, B> = { run: (a: A) => B }

// @derive Profunctor
export type Wrapper<A, B> = {
  inner: Fn<A, B>
}
