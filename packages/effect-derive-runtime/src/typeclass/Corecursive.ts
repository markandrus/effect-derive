/**
 * The Corecursive type class and the recursion schemes that unfold: `ana`, `apo` and `futu`. The Mendler-style unfolds
 * `mana`, `mapo` and `mfutu` are here too. They take only `embed`, and no Covariant instance.
 *
 * An unfold builds a recursive structure from a seed. It makes one layer at a time with a function called a
 * coalgebra, which receives a seed and returns a layer with a new seed in the place of each child. See
 * `typeclass/Recursive` for folds.
 *
 * The schemes recurse on the call stack, with one call for each level of nesting. They are not stack-safe.
 */
import type { Free } from '../data/Free.ts'
import { identity } from '../Function.ts'
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Covariant } from './Covariant.ts'

/**
 * The part of a {@link Corecursive} instance that builds a `T`: `embed` turns a layer of the base functor `F` whose
 * children are `T`s into a `T`. `R`, `O` and `E` are the base functor's other type parameters.
 *
 * The Mendler-style unfolds ({@link mana}, {@link mapo} and {@link mfutu}) take an `Embed`. They never map a layer, so
 * they need no Covariant instance. Every Corecursive instance is an `Embed`.
 */
export interface Embed<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly embed: (layer: Kind<F, R, O, E, T>) => T
}

/**
 * A type `T` that can be built one layer at a time. It has `embed` (see {@link Embed}) and the Covariant instance of
 * the base functor `F`, which the unfolds map a layer with.
 */
export interface Corecursive<T, F extends TypeLambda, R = never, O = never, E = never> extends Embed<T, F, R, O, E> {
  readonly F: Covariant<F>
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
  <A>(coalg: (seed: A) => Kind<F, R, O, E, A>): ((seed: A) => T) =>
    function go(seed: A): T {
      return T.embed(T.F.map(coalg(seed), go))
    }

/**
 * Unfolds like {@link ana}, and can stop early. In the place of each child, the layer has either `{ seed }` to
 * continue unfolding from, or `{ done }` with a finished child. This is the dual of `para`.
 */
export const apo =
  <T, F extends TypeLambda, R, O, E>(T: Corecursive<T, F, R, O, E>) =>
  <A>(coalg: (seed: A) => Kind<F, R, O, E, { seed: A } | { done: T }>): ((seed: A) => T) =>
    function go(seed: A): T {
      return T.embed(T.F.map(coalg(seed), next => ('seed' in next ? go(next.seed) : next.done)))
    }

/**
 * Unfolds like {@link ana}, and can make several layers in one step. In the place of each child, the layer has a
 * `Free`: either a seed (`Pure`) or another layer (`Free`). This is the dual of `histo`.
 */
export const futu =
  <T, F extends TypeLambda, R, O, E>(T: Corecursive<T, F, R, O, E>) =>
  <A>(coalg: (seed: A) => Kind<F, R, O, E, Free<F, R, O, E, A>>): ((seed: A) => T) => {
    const build = (layer: Kind<F, R, O, E, Free<F, R, O, E, A>>): T => T.embed(T.F.map(layer, unfold))
    const unfold = (free: Free<F, R, O, E, A>): T => build(free.type === 'Pure' ? coalg(free.value) : free.layer)
    return seed => build(coalg(seed))
  }

/**
 * Unfolds like {@link ana}, in the style of Mendler: `coalg` receives the function `recur` that unfolds a seed, and
 * calls it for each child of the layer that it returns. recursion-schemes names this scheme `mana`.
 *
 * `coalg` must work for children of any type `Y`, so the only children that it can make are results of `recur`.
 *
 * Law: `mana(T)((recur, seed) => T.F.map(coalg(seed), recur))` is `ana(T)(coalg)`.
 *
 * `T` is an {@link Embed} or a Corecursive instance. The parameter names both so that the compiler infers the base
 * functor `F` from either. See `mcata` in `typeclass/Recursive`.
 */
export const mana =
  <T, F extends TypeLambda, R, O, E>(T: Embed<T, F, R, O, E> | Corecursive<T, F, R, O, E>) =>
  <A>(coalg: <Y>(recur: (seed: A) => Y, seed: A) => Kind<F, R, O, E, Y>): ((seed: A) => T) => {
    const go = (seed: A): T => T.embed(coalg(go, seed))
    return go
  }

/**
 * Unfolds like {@link mana}. `coalg` also receives `done`, which makes a child from a finished value. This is
 * {@link apo} in the style of Mendler.
 */
export const mapo =
  <T, F extends TypeLambda, R, O, E>(T: Embed<T, F, R, O, E> | Corecursive<T, F, R, O, E>) =>
  <A>(coalg: <Y>(done: (value: T) => Y, recur: (seed: A) => Y, seed: A) => Kind<F, R, O, E, Y>): ((seed: A) => T) => {
    const go = (seed: A): T => T.embed(coalg(identity, go, seed))
    return go
  }

/**
 * Unfolds like {@link mana}. `coalg` also receives `embed`, which makes a child from a layer, so one call can make
 * several layers. This is {@link futu} in the style of Mendler.
 */
export const mfutu =
  <T, F extends TypeLambda, R, O, E>(T: Embed<T, F, R, O, E> | Corecursive<T, F, R, O, E>) =>
  <A>(
    coalg: <Y>(embed: (layer: Kind<F, R, O, E, Y>) => Y, recur: (seed: A) => Y, seed: A) => Kind<F, R, O, E, Y>
  ): ((seed: A) => T) => {
    const go = (seed: A): T => T.embed(coalg(T.embed, go, seed))
    return go
  }
