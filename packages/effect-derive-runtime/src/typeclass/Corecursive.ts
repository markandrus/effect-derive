/**
 * The Corecursive type class and the recursion schemes that unfold: `ana`, `apo` and `futu`.
 *
 * An unfold builds a recursive structure from a seed. It makes one layer at a time with a function called a
 * coalgebra, which receives a seed and returns a layer with a new seed in the place of each child. See
 * `typeclass/Recursive` for folds.
 *
 * The schemes recurse on the call stack, with one call for each level of nesting. They are not stack-safe.
 */
import type { Free } from '../data/Free.ts'
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Covariant } from './Covariant.ts'

/**
 * A type `T` that can be built one layer at a time. `embed` turns a layer of the base functor `F` whose children
 * are `T`s into a `T`. `R`, `O` and `E` are the base functor's other type parameters.
 */
export interface Corecursive<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly F: Covariant<F>
  readonly embed: (ft: Kind<F, R, O, E, T>) => T
}

/**
 * Unfolds a structure from a seed. `coalg` makes one layer, with a seed in the place of each child. Each of those
 * seeds is then unfolded in the same way.
 *
 *     // countdown(3) is the list 3, 2, 1.
 *     const countdown = ana(ListCorecursive)((n: number): ListF<number, number> =>
 *       n <= 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 })
 */
export const ana =
  <T, F extends TypeLambda, R, O, E>(T: Corecursive<T, F, R, O, E>) =>
  <A>(coalg: (a: A) => Kind<F, R, O, E, A>): ((a: A) => T) =>
    function go(a: A): T {
      return T.embed(T.F.map(coalg(a), go))
    }

/**
 * Unfolds like {@link ana}, and can stop early. In the place of each child, the layer has either `{ seed }` to
 * continue unfolding from, or `{ done }` with a finished child. This is the dual of `para`.
 */
export const apo =
  <T, F extends TypeLambda, R, O, E>(T: Corecursive<T, F, R, O, E>) =>
  <A>(coalg: (a: A) => Kind<F, R, O, E, { seed: A } | { done: T }>): ((a: A) => T) =>
    function go(a: A): T {
      return T.embed(T.F.map(coalg(a), next => ('seed' in next ? go(next.seed) : next.done)))
    }

/**
 * Unfolds like {@link ana}, and can make several layers in one step. In the place of each child, the layer has a
 * `Free`: either a seed (`Pure`) or another layer (`Free`). This is the dual of `histo`.
 */
export const futu =
  <T, F extends TypeLambda, R, O, E>(T: Corecursive<T, F, R, O, E>) =>
  <A>(coalg: (a: A) => Kind<F, R, O, E, Free<F, R, O, E, A>>): ((a: A) => T) => {
    const layer = (fa: Kind<F, R, O, E, Free<F, R, O, E, A>>): T => T.embed(T.F.map(fa, unfold))
    const unfold = (free: Free<F, R, O, E, A>): T => (free.type === 'Pure' ? layer(coalg(free.a)) : layer(free.fa))
    return a => layer(coalg(a))
  }
