/**
 * The `hylo` that the recursion schemes of a single type are written with.
 *
 * The package does not export this module.
 *
 * @internal
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Covariant, Hylo } from '../typeclass/Covariant.ts'

/**
 * Returns the `hylo` of the functor `F`: the member `hylo` of the instance when it has one, and the generic
 * definition otherwise. See {@link Hylo}.
 *
 * Every scheme in `typeclass/Recursive` and `typeclass/Corecursive` calls this function, and none of them recurses
 * by itself.
 *
 * @internal
 */
export const hyloOf = <F extends TypeLambda>(F: Covariant<F>): Hylo<F> => F.hylo ?? generic(F)

/**
 * Returns the generic definition of `hylo` for the functor `F`, which calls `F.map`.
 *
 * It is a function of its own, so that {@link hyloOf} is small. On Node.js 23, a scheme that calls `hyloOf` for an
 * instance with a `hylo` then takes about 2 ns less to build.
 */
const generic =
  <F extends TypeLambda>(F: Covariant<F>): Hylo<F> =>
  <A, B, R, O, E, X, Y>(
    alg: (layer: Kind<F, R, O, E, Y>) => B,
    coalg: (seed: A) => Kind<F, R, O, E, X>,
    children?: (go: (seed: A) => B) => (child: X) => Y
  ): ((seed: A) => B) => {
    function go(seed: A): B {
      return alg(F.map(coalg(seed), child))
    }
    // Without `children`, the first signature of `Hylo` applies. In it a child is a seed and `go` handles it, so `X`
    // is `A` and `Y` is `B`, which the cast says.
    const child = children === undefined ? (go as (seed: unknown) => unknown as (child: X) => Y) : children(go)
    return go
  }
