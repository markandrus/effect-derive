import { type Cofree, extract } from '../data/Cofree.ts'
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Corecursive } from './Corecursive.ts'
import type { Covariant } from './Covariant.ts'

/**
 * A type `T` that can be unrolled one layer into its base functor `F`. `R`, `O` and `E` fill the base functor's
 * remaining type parameters.
 */
export interface Recursive<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly F: Covariant<F>
  readonly project: (t: T) => Kind<F, R, O, E, T>
}

/** Fold a structure bottom-up. */
export const cata =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A>(alg: (fa: Kind<F, R, O, E, A>) => A): ((t: T) => A) =>
    function go(t: T): A {
      return alg(T.F.map(T.project(t), go))
    }

/** Like {@link cata}, but each step also sees the original substructure. */
export const para =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A>(alg: (fa: Kind<F, R, O, E, [T, A]>) => A): ((t: T) => A) =>
    function go(t: T): A {
      return alg(T.F.map(T.project(t), (_): [T, A] => [_, go(_)]))
    }

/**
 * Two algebras as one, whose result is the pair of theirs: `cata(T)(zip(T)(a, b))` gives what `cata(T)(a)` and
 * `cata(T)(b)` do, in one walk. The result is an algebra like any other: it can be given to a generated `cata`, to
 * {@link zygo} or to another `zip`.
 */
export const zip =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A, B>(
    a: (fa: Kind<F, R, O, E, A>) => A,
    b: (fb: Kind<F, R, O, E, B>) => B
  ): ((layer: Kind<F, R, O, E, readonly [A, B]>) => readonly [A, B]) =>
  layer => [a(T.F.map(layer, pair => pair[0])), b(T.F.map(layer, pair => pair[1]))]

/**
 * Like {@link cata}, but each step also sees the results of a second fold, that of `helper`, which does not see those
 * of `main`: a child is `[H, A]`. Both run in one walk, and only the result of `main` is returned.
 */
export const zygo =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <H, A>(
    helper: (fh: Kind<F, R, O, E, H>) => H,
    main: (layer: Kind<F, R, O, E, readonly [H, A]>) => A
  ): ((t: T) => A) => {
    const go = cata(T)<readonly [H, A]>(layer => [helper(T.F.map(layer, pair => pair[0])), main(layer)])
    return t => go(t)[1]
  }

/** Like {@link cata}, but each step also sees every earlier result. */
export const histo =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A>(alg: (fa: Kind<F, R, O, E, Cofree<F, R, O, E, A>>) => A): ((t: T) => A) => {
    function go(t: T): Cofree<F, R, O, E, A> {
      const fa = T.F.map(T.project(t), go)
      return [alg(fa), fa]
    }
    return t => extract(go(t))
  }

/**
 * Rebuild a structure of one type as one of another, a layer at a time: `to` takes a layer of the base functor `F` to
 * one of `G`, whatever the children are. `hoist(S, T)(to)` is `cata(S)` with `T.embed` after `to` as its algebra.
 */
export const hoist =
  <S, F extends TypeLambda, R, O, E, T, G extends TypeLambda, R2, O2, E2>(
    S: Recursive<S, F, R, O, E>,
    T: Corecursive<T, G, R2, O2, E2>
  ) =>
  (to: <A>(layer: Kind<F, R, O, E, A>) => Kind<G, R2, O2, E2, A>): ((s: S) => T) =>
    cata(S)<T>(layer => T.embed(to(layer)))

/**
 * Unfold from a seed and fold the result, one layer at a time and without building the structure in between:
 * `hylo(F)(alg, coalg)` is `cata(alg)` after `ana(coalg)` for any type whose base functor is `F`.
 */
export const hylo =
  <F extends TypeLambda>(F: Covariant<F>) =>
  <A, B, R, O, E>(alg: (fb: Kind<F, R, O, E, B>) => B, coalg: (a: A) => Kind<F, R, O, E, A>): ((a: A) => B) =>
    function go(a: A): B {
      return alg(F.map(coalg(a), go))
    }
