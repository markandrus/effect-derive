import type { Kind, TypeClass, TypeLambda } from 'effect/HKT'

import { dual } from '../dual.ts'

/**
 * A type that consumes one parameter and produces another, as a function does: `dimap` changes what goes in with
 * `f` and what comes out with `g`. The parameter it consumes is the `In` of its TypeLambda and the one it produces
 * the `Target`. Effect has no such class; the name is Haskell's.
 */
export interface Profunctor<F extends TypeLambda> extends TypeClass<F> {
  readonly dimap: {
    <C, A, B, D>(f: (c: C) => A, g: (b: B) => D): <O, E>(self: Kind<F, A, O, E, B>) => Kind<F, C, O, E, D>
    <A, O, E, B, C, D>(self: Kind<F, A, O, E, B>, f: (c: C) => A, g: (b: B) => D): Kind<F, C, O, E, D>
  }
}

/** Build a {@link Profunctor} from a data-first `dimap`. */
export const make = <F extends TypeLambda>(
  dimap: <A, O, E, B, C, D>(self: Kind<F, A, O, E, B>, f: (c: C) => A, g: (b: B) => D) => Kind<F, C, O, E, D>
): Profunctor<F> => ({ dimap: dual(3, dimap) })
