import type { Kind, TypeLambda } from 'effect/HKT'

import { type Cofree, extract } from '../data/Cofree.ts'
import { type Bounce, type Cont, done, run } from '../runtime/Trampoline.ts'
import type { Applicative } from './Applicative.ts'
import type { Covariant } from './Covariant.ts'
import type { Monad } from './Monad.ts'
import type { Traversable } from './Traversable.ts'

/**
 * `map` of the functor `F` in continuation-passing style: `f` hands each result to a continuation, and the mapped
 * structure goes to `k`. Nothing is called from inside anything else for longer than a step, so a scheme built on it
 * can run on a trampoline. `effect-derive --recursion trampoline` generates one for every base functor.
 *
 * `f` is generic in what the run ends with, because a function-typed field is mapped to a function that starts a
 * run of its own.
 */
export type MapKK<F extends TypeLambda> = <R, O, E, A, B, T>(
  self: Kind<F, R, O, E, A>,
  f: <X>(a: A, k: Cont<B, X>) => Bounce<X>,
  k: Cont<Kind<F, R, O, E, B>, T>
) => Bounce<T>

/** `traverse` of the functor `F` in continuation-passing style; see {@link MapKK}. */
export type TraverseKK<F extends TypeLambda> = <M extends TypeLambda, R, O, E, A, MR, MO, ME, B, T>(
  M: Applicative<M>,
  self: Kind<F, R, O, E, A>,
  f: <X>(a: A, k: Cont<Kind<M, MR, MO, ME, B>, X>) => Bounce<X>,
  k: Cont<Kind<M, MR, MO, ME, Kind<F, R, O, E, B>>, T>
) => Bounce<T>

/**
 * A type `T` that can be unrolled one layer into its base functor `F`. `R`, `O` and `E` fill the base functor's
 * remaining type parameters.
 *
 * `mapKK` and `traverseKK` are optional. An instance that has them is folded on a trampoline, so the call stack does
 * not grow with the depth of the structure; one that does not is folded by plain recursion.
 */
export interface Recursive<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly F: Covariant<F>
  readonly project: (t: T) => Kind<F, R, O, E, T>
  readonly mapKK?: MapKK<F>
  readonly traverseKK?: TraverseKK<F>
}

/** Fold a structure bottom-up. */
export const cata =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A>(alg: (fa: Kind<F, R, O, E, A>) => A): ((t: T) => A) => {
    const { mapKK } = T
    if (mapKK == null) {
      return function go(t: T): A {
        return alg(T.F.map(T.project(t), go))
      }
    }
    const go = <X>(t: T, k: Cont<A, X>): Bounce<X> => mapKK(T.project(t), each, fa => k(alg(fa)))
    const each =
      <X>(t: T, k: Cont<A, X>): Bounce<X> =>
      () =>
        go(t, k)
    return t => run(go(t, done))
  }

/** Like {@link cata}, but each step also sees the original substructure. */
export const para =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A>(alg: (fa: Kind<F, R, O, E, [T, A]>) => A): ((t: T) => A) => {
    const { mapKK } = T
    if (mapKK == null) {
      return function go(t: T): A {
        return alg(T.F.map(T.project(t), (_): [T, A] => [_, go(_)]))
      }
    }
    const go = <X>(t: T, k: Cont<A, X>): Bounce<X> => mapKK(T.project(t), each, fa => k(alg(fa)))
    const each =
      <X>(t: T, k: Cont<[T, A], X>): Bounce<X> =>
      () =>
        go(t, a => k([t, a]))
    return t => run(go(t, done))
  }

/** Like {@link cata}, but each step also sees every earlier result. */
export const histo =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A>(alg: (fa: Kind<F, R, O, E, Cofree<F, R, O, E, A>>) => A): ((t: T) => A) => {
    type C = Cofree<F, R, O, E, A>
    const { mapKK } = T
    if (mapKK == null) {
      const go = (t: T): C => {
        const fa = T.F.map(T.project(t), go)
        return [alg(fa), fa]
      }
      return t => extract(go(t))
    }
    const go = <X>(t: T, k: Cont<C, X>): Bounce<X> => mapKK(T.project(t), each, fa => k([alg(fa), fa]))
    const each =
      <X>(t: T, k: Cont<C, X>): Bounce<X> =>
      () =>
        go(t, k)
    return t => extract(run(go(t, done)))
  }

/**
 * Fold a structure bottom-up, with effects in the monad `M`. Each layer's children are folded left to right with the
 * base functor's Traversable `F`, and the monadic algebra then runs on the results.
 *
 * When `T` has `traverseKK`, that is what traverses the layers, in place of `F`, and the value in `M` is put
 * together on a trampoline. Running that value is up to `M`: one that is a description of work to do later, as an
 * Effect is, is as deep as the structure, and whether running it grows the call stack is the monad's own affair.
 */
export const cataM =
  <T, F extends TypeLambda, R, O, E, M extends TypeLambda>(
    T: Recursive<T, F, R, O, E>,
    F: Traversable<F>,
    M: Monad<M>
  ) =>
  <A, MR, MO, ME>(alg: (fa: Kind<F, R, O, E, A>) => Kind<M, MR, MO, ME, A>): ((t: T) => Kind<M, MR, MO, ME, A>) => {
    type MA = Kind<M, MR, MO, ME, A>
    const { traverseKK } = T
    if (traverseKK == null) {
      const traverse = F.traverse(M)
      return function go(t: T): MA {
        return M.flatMap(traverse(T.project(t), go), alg)
      }
    }
    const go = <X>(t: T, k: Cont<MA, X>): Bounce<X> =>
      traverseKK(M, T.project(t), each, (mfa: Kind<M, MR, MO, ME, Kind<F, R, O, E, A>>) => k(M.flatMap(mfa, alg)))
    const each =
      <X>(t: T, k: Cont<MA, X>): Bounce<X> =>
      () =>
        go(t, k)
    return t => run(go(t, done))
  }
