export type This<A> = { type: 'This'; a: A }

export type That<B> = { type: 'That'; b: B }

export type Both<A, B> = { type: 'Both'; a: A; b: B }

/**
 * The first derivation takes the type's name; one over another type parameter is named with `as`. Bicovariant is
 * over both, and its `bimap` is kept with the instances over the second.
 */
// @derive Covariant, Foldable, Traversable
// @derive Covariant, Foldable, Traversable over A as TheseLeft
// @derive Bicovariant
export type These<A, B> = This<A> | That<B> | Both<A, B>
