import type { Kind, TypeClass, TypeLambda } from 'effect/HKT'

import type { Bounce, Cont } from '../runtime/Trampoline.ts'

/**
 * `map` of the functor `F` in continuation-passing style: `f` hands each result to a continuation, and the mapped
 * structure goes to `k`. Nothing is called from inside anything else for longer than a step, so a recursion scheme
 * built on it can run on a trampoline. `effect-derive --recursion trampoline` generates one for every base functor.
 *
 * `f` is generic in what the run ends with, because a function-typed field is mapped to a function that starts a
 * run of its own.
 */
export type MapKK<F extends TypeLambda> = <R, O, E, A, B, T>(
  self: Kind<F, R, O, E, A>,
  f: <X>(a: A, k: Cont<B, X>) => Bounce<X>,
  k: Cont<Kind<F, R, O, E, B>, T>
) => Bounce<T>
import { dual } from '../runtime/dual.ts'

/**
 * Haskell's Functor. Structurally compatible with `@effect/typeclass/Covariant`, minus `imap`.
 */
export interface Covariant<F extends TypeLambda> extends TypeClass<F> {
  readonly map: {
    <A, B>(f: (a: A) => B): <R, O, E>(self: Kind<F, R, O, E, A>) => Kind<F, R, O, E, B>
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (a: A) => B): Kind<F, R, O, E, B>
  }
  /**
   * Optional, and not part of what a functor is: the same `map` in continuation-passing style. The recursion schemes
   * (`cata`, `ana` and the others) run on a trampoline over a base functor that has it, so that the call stack does
   * not grow with the depth of the structure, and recurse plainly over one that does not.
   *
   * It has to agree with `map`: run to its end with an `f` that passes `g(a)` straight to its continuation, it gives
   * what `map(self, g)` gives, and calls `g` on the same values in the same order.
   */
  readonly mapKK?: MapKK<F>
}

/** Build a {@link Covariant} from a data-first `map`, and from its continuation-passing form when there is one. */
export const make = <F extends TypeLambda>(
  map: <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (a: A) => B) => Kind<F, R, O, E, B>,
  mapKK?: MapKK<F>
): Covariant<F> => (mapKK === undefined ? { map: dual(2, map) } : { map: dual(2, map), mapKK })
