/**
 * A type that the family type classes share, and the `hylo` and the `zipWith` that the recursion schemes of a family
 * are written with.
 *
 * The package does not export this module.
 *
 * @internal
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import {
  type Carriers,
  type CovariantFamily,
  type Functions,
  forEachSort,
  type Hylo,
  type Layer,
  type Placeholders,
  type ZipWith
} from '../typeclass/CovariantFamily.ts'

/**
 * One layer of the sort `K` in which every child is a placeholder type. It is `Layer` at the carriers
 * `Placeholders<M, S>`, with the placeholder types `'In'`, `'Out2'` and `'Out1'` for the functor's other parameters.
 *
 * `makeAt` in `typeclass/CovariantFamily` uses it for the parameter and the result of each sort's `map`.
 *
 * @internal
 */
export type LayerAt<F extends TypeLambda, S extends PropertyKey, M, K> = Kind<
  F,
  'In',
  'Out2',
  'Out1',
  Placeholders<M, S>
>[K & keyof Kind<F, 'In', 'Out2', 'Out1', Placeholders<M, S>>]

/**
 * Returns the `zipWith` of the functor `F`: the member `zipWith` of the instance when it has one, and otherwise a
 * function that enumerates the sorts of `F.map`. See {@link ZipWith}.
 *
 * @internal
 */
export const zipWithOf = <F extends TypeLambda, S extends PropertyKey>(F: CovariantFamily<F, S>): ZipWith<S> =>
  F.zipWith ?? genericZipWith(F)

const genericZipWith =
  <F extends TypeLambda, S extends PropertyKey>(F: CovariantFamily<F, S>): ZipWith<S> =>
  (a, b, c, f) =>
    forEachSort(F.map, sort => f(a[sort], b[sort], c[sort], sort))

/**
 * Returns the `hylo` of the functor `F`: the member `hylo` of the instance when it has one, and the generic
 * definition otherwise. See {@link Hylo}.
 *
 * Every scheme in `typeclass/RecursiveFamily` and `typeclass/CorecursiveFamily` calls this function, and none of
 * them recurses by itself.
 *
 * @internal
 */
export const hyloOf = <F extends TypeLambda, S extends PropertyKey>(F: CovariantFamily<F, S>): Hylo<F, S> =>
  F.hylo ?? genericHylo(F)

/**
 * Returns the generic definition of `hylo` for the functor `F`, which calls the `map` of each sort.
 *
 * It is a function of its own, so that {@link hyloOf} is small. On Node.js 23, a scheme that calls `hyloOf` for an
 * instance with a `hylo` then takes about 6 ns less to build.
 */
const genericHylo =
  <F extends TypeLambda, S extends PropertyKey>(F: CovariantFamily<F, S>): Hylo<F, S> =>
  <A extends Carriers<S>, B extends Carriers<S>, R, O, E, X extends Carriers<S>, Y extends Carriers<S>>(
    algs: { readonly [K in S]: (layer: Layer<F, R, O, E, Y, K>) => B[K] },
    coalgs: { readonly [K in S]: (seed: A[K]) => Layer<F, R, O, E, X, K> },
    children?: (go: Functions<S, A, B>) => Functions<S, X, Y>
  ): Functions<S, A, B> => {
    const go: Functions<S, A, B> = zipWithOf(F)(
      algs,
      F.map,
      coalgs,
      <K extends S>(alg: (typeof algs)[K], map: (typeof F.map)[K], coalg: (typeof coalgs)[K]) =>
        (seed: A[K]): B[K] =>
          alg(map<R, O, E, X, Y>(coalg(seed), child))
    )
    // No function of `go` runs before `hylo` returns, so each of them reads `child` after it is set.
    //
    // Without `children`, the first signature of `Hylo` applies. In it a child is a seed and `go` handles it, so `X`
    // is `A` and `Y` is `B`, which the cast says.
    const child =
      children === undefined ? (go as Functions<S, Carriers<S>, Carriers<S>> as Functions<S, X, Y>) : children(go)
    return go
  }
