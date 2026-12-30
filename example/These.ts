export type This<A> = { type: 'This'; a: A }

export type That<B> = { type: 'That'; b: B }

export type Both<A, B> = { type: 'Both'; a: A; b: B }

/**
 * The first directive derives over the last type parameter, `B`. Its exports are named after the type: `mapThese`
 * and `TheseInstances`. The second directive derives over `A`, so it needs a name of its own. `as TheseLeft` gives
 * it one: `mapTheseLeft` and `TheseLeftInstances`.
 *
 * Bicovariant is over both type parameters. Its instance is `TheseInstances.Bicovariant`.
 */
// @derive Covariant, Foldable, Traversable
// @derive Covariant, Foldable, Traversable over A as TheseLeft
// @derive Bicovariant
export type These<A, B> = This<A> | That<B> | Both<A, B>
