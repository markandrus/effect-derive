// Types that hold functions, and the classes over two type parameters.

/** One field for each way a function can mention the type parameter. */
// @derive Invariant
export type Functions<A> = {
  variadic: (label: string, ...rest: A[]) => number
  flagged: (a: A, flag?: boolean) => [A, A]
  inline: { kind: 'run'; run: (a: A) => A } | { kind: 'value'; value: A }
}

/**
 * The parameter of `get` is a destructuring pattern, which has no name that the generated code could repeat. The
 * generated function takes a rest parameter and passes the arguments on unchanged:
 *
 *     get: (...args: Parameters<({ k }: { k: string }) => A>) => f(self.get(...args))
 */
// @derive Covariant
export type Destructured<A> = { get: ({ k }: { k: string }) => A }

export type Shadowed<A> = { value: A }

export const limits = { max: 1 }

/**
 * The parameters of `on` have the names of two values of the generated file. `mapShadowed` is a function that the
 * file declares after it has written `on`, and `limits` is imported for the type query in `pair`. Inside the new
 * function that replaces `on`, each name would be the parameter, so the parameters are written as `mapShadowed_` and
 * `limits_`. The generator decides the names when the file is complete. They are therefore the same whether the file
 * gets the function and the import before or after it writes the parameters.
 */
// @derive Covariant
export type Shadowing<A> = { on: (mapShadowed: number, limits: string) => Shadowed<A>; pair: [typeof limits, A] }

/** `Phantom` has a type parameter `A`, but it holds no value of the type `A`. */
export type Phantom<A> = { n: number; again: Phantom<A> | null }

// @derive Contravariant
export type WithPhantom<A> = { tag: Phantom<A>; set: (a: A) => void }

// @derive Foldable
export type LazyRose<A> = { head: A; tail: () => LazyRose<A>[] | null }

// Two type parameters -------------------------------------------------------------------------------------------------

/** Bicovariant is over the last two of the four type parameters, `A` and `B`. */
// @derive Bicovariant
export type Four<X, Y, A, B> = { x: X; y: Y; a: A; b: B }

export type Triple<A, B, C> = { a: A; b: B; c: C }

// @derive Bicovariant
export type ThroughTriple<A, B> = { x: Triple<A, string, B>; y: Triple<string, A, B> }

export type Sink<A, B> = { a: (a: A) => void; b: (b: B) => void }

/**
 * `A` and `B` are parameters of functions in `Sink`, and `Sink` is itself the parameter of a function. A type
 * parameter that is consumed twice in this way is produced, so `ThroughSink` is Bicovariant.
 */
// @derive Bicovariant
export type ThroughSink<A, B> = { k: (s: Sink<A, B>) => void }

export type Fn<A, B> = { run: (a: A) => B }

// @derive Profunctor
export type Wrapper<A, B> = {
  inner: Fn<A, B>
}
