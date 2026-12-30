/**
 * The Applicative type class: a Covariant type whose values can be created from a plain value (`of`) and combined in
 * pairs (`product`). `traverse` takes an Applicative to combine the effects of the function it is given.
 *
 * The runtime has instances in `instances/Promise`, `instances/Task` and `instances/Identity`. An Applicative for one of
 * Effect's types is written from Effect's own functions: `{ map: Effect.map, of: Effect.succeed, product: Effect.zip }`.
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Covariant } from './Covariant.ts'

/**
 * The three methods that a traversal needs: `map`, `of` and `product`. An `Applicative` from `@effect/typeclass` has
 * all three with the same types, so it can be used wherever this interface is expected.
 */
export interface Applicative<F extends TypeLambda> extends Covariant<F> {
  /** Wraps a plain value, without any effect. */
  readonly of: <A, R = unknown, O = never, E = never>(a: A) => Kind<F, R, O, E, A>
  /**
   * Combines two values into one that holds the pair of their results. This is where an instance decides how two
   * effects are combined, for example one after the other or both at once.
   */
  readonly product: <R1, O1, E1, A, R2, O2, E2, B>(
    self: Kind<F, R1, O1, E1, A>,
    that: Kind<F, R2, O2, E2, B>
  ) => Kind<F, R1 & R2, O1 | O2, E1 | E2, [A, B]>
}
