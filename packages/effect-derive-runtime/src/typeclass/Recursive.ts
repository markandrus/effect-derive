/**
 * The Recursive type class and the recursion schemes that fold: `cata`, `para`, `zygo`, `histo`, `zip` and `hoist`.
 * It also has the schemes that unfold and fold in one pass: `hylo`, `elgot`, `coelgot` and `chrono`, which take only a
 * Covariant instance. The Mendler-style folds `mcata`, `mpara`, `mhisto` and `mzygo` are here too. They take only
 * `project`, and no Covariant instance.
 *
 * A recursive type has a base functor: the same type with a type parameter in every place where it refers to
 * itself. One value of the base functor is called a layer. A fold handles one layer at a time with a function
 * called an algebra, which receives a layer whose children have already been folded.
 *
 * The names follow Edward Kmett's recursion-schemes library for Haskell.
 *
 * The schemes recurse on the call stack, with one call for each level of nesting. They are not stack-safe: a
 * structure that is nested deeply enough overflows the stack.
 */
import type { Cofree } from '../data/Cofree.ts'
import type { Free } from '../data/Free.ts'
import { identity } from '../Function.ts'
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Corecursive } from './Corecursive.ts'
import type { Covariant } from './Covariant.ts'

/**
 * The part of a {@link Recursive} instance that takes a `T` apart: `project` turns a `T` into a layer of its base
 * functor `F` whose children are `T`s. `R`, `O` and `E` are the base functor's other type parameters.
 *
 * The Mendler-style folds ({@link mcata}, {@link mpara}, {@link mhisto} and {@link mzygo}) take a `Project`. They
 * never map a layer, so they need no Covariant instance. Every Recursive instance is a `Project`. For a type that is
 * its own layer, `project` is the identity:
 *
 *     const PeanoProject: Project<Peano, PeanoFTypeLambda> = { project: identity }
 */
export interface Project<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly project: (self: T) => Kind<F, R, O, E, T>
}

/**
 * A type `T` that can be taken apart one layer at a time. It has `project` (see {@link Project}) and the Covariant
 * instance of the base functor `F`, which the folds map a layer with.
 */
export interface Recursive<T, F extends TypeLambda, R = never, O = never, E = never> extends Project<T, F, R, O, E> {
  readonly F: Covariant<F>
}

/**
 * Folds a structure from the bottom up. `alg` receives each layer after its children have been folded, so every
 * child in the layer is already a result.
 *
 *     // The length of a list. A layer is { type: 'Nil' } or { type: 'Cons'; head: A; tail: number }.
 *     const length = cata(ListRecursive)<number>(layer => (layer.type === 'Nil' ? 0 : 1 + layer.tail))
 */
export const cata =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A>(alg: (layer: Kind<F, R, O, E, A>) => A): ((self: T) => A) =>
    function go(self: T): A {
      return alg(T.F.map(T.project(self), go))
    }

/**
 * Folds like {@link cata}. Each child in the layer is a pair `[T, A]`: the original child, and the result of folding
 * it.
 */
export const para =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A>(alg: (layer: Kind<F, R, O, E, [T, A]>) => A): ((self: T) => A) =>
    function go(self: T): A {
      return alg(T.F.map(T.project(self), (child): [T, A] => [child, go(child)]))
    }

/**
 * Combines two algebras into one that returns both results as a pair. `cata(T)(zip(T)(algA, algB))` returns the results
 * of `cata(T)(algA)` and `cata(T)(algB)`, and walks the structure once.
 *
 * The combined algebra is an ordinary algebra. You can pass it to a generated `cataFoo`, to {@link zygo} or to
 * another `zip`.
 */
export const zip =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A, B>(
    algA: (layer: Kind<F, R, O, E, A>) => A,
    algB: (layer: Kind<F, R, O, E, B>) => B
  ): ((layer: Kind<F, R, O, E, readonly [A, B]>) => readonly [A, B]) =>
  layer => [algA(T.F.map(layer, pair => pair[0])), algB(T.F.map(layer, pair => pair[1]))]

/**
 * Runs two folds in one walk and returns the result of `main`. Each child in the layer that `main` receives is a
 * pair `[H, A]`: the result of `helper` for that child, and the result of `main`. `helper` only sees its own
 * results.
 */
export const zygo =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <H, A>(
    helper: (layer: Kind<F, R, O, E, H>) => H,
    main: (layer: Kind<F, R, O, E, readonly [H, A]>) => A
  ): ((self: T) => A) => {
    const go = cata(T)<readonly [H, A]>(layer => [helper(T.F.map(layer, pair => pair[0])), main(layer)])
    return self => go(self)[1]
  }

/**
 * Folds like {@link cata}. Each child in the layer is a `Cofree`: the child's result (`head`), together with the
 * layer that the result was computed from (`tail`). That layer's children are `Cofree`s too, so `alg` can look any
 * number of layers down.
 */
export const histo =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A>(alg: (layer: Kind<F, R, O, E, Cofree<F, R, O, E, A>>) => A): ((self: T) => A) => {
    const go = cata(T)<Cofree<F, R, O, E, A>>(tail => ({ head: alg(tail), tail }))
    return self => go(self).head
  }

/**
 * Converts a structure of the type `S` into a structure of the type `T`, one layer at a time. `to` converts a layer
 * of the base functor `F` into a layer of the base functor `G`, and must work for children of any type.
 *
 * `hoist(S, T)(to)` is the same as `cata(S)(layer => T.embed(to(layer)))`.
 */
export const hoist =
  <S, F extends TypeLambda, R, O, E, T, G extends TypeLambda, R2, O2, E2>(
    S: Recursive<S, F, R, O, E>,
    T: Corecursive<T, G, R2, O2, E2>
  ) =>
  (to: <A>(layer: Kind<F, R, O, E, A>) => Kind<G, R2, O2, E2, A>): ((self: S) => T) =>
    cata(S)<T>(layer => T.embed(to(layer)))

/**
 * Unfolds a structure from a seed and folds it in the same pass, one layer at a time. The structure in between is
 * never built.
 *
 * `hylo(F)(alg, coalg)` returns the same result as `ana(coalg)` followed by `cata(alg)`, for any type whose base
 * functor is `F`. It only needs the base functor's Covariant instance.
 */
export const hylo =
  <F extends TypeLambda>(F: Covariant<F>) =>
  <A, B, R, O, E>(alg: (layer: Kind<F, R, O, E, B>) => B, coalg: (seed: A) => Kind<F, R, O, E, A>): ((seed: A) => B) =>
    function go(seed: A): B {
      return alg(F.map(coalg(seed), go))
    }

/**
 * Unfolds and folds like {@link hylo}, and can stop early. For a seed, `coalg` returns `{ layer }`, a layer of seeds
 * to go on from, or `{ done }`, the result for that seed. recursion-schemes names this scheme `elgot`, and its
 * coalgebra returns an `Either`.
 *
 * Law: `elgot(F)(alg, seed => ({ layer: coalg(seed) }))` is `hylo(F)(alg, coalg)`.
 */
export const elgot =
  <F extends TypeLambda>(F: Covariant<F>) =>
  <A, B, R, O, E>(
    alg: (layer: Kind<F, R, O, E, B>) => B,
    coalg: (seed: A) => { readonly done: B } | { readonly layer: Kind<F, R, O, E, A> }
  ): ((seed: A) => B) =>
    function go(seed: A): B {
      const step = coalg(seed)
      return 'done' in step ? step.done : alg(F.map(step.layer, go))
    }

/**
 * Unfolds and folds like {@link hylo}. `alg` receives the pair of a seed and the folded layer that was made from
 * that seed. recursion-schemes names this scheme `coelgot`.
 *
 * Law: `coelgot(F)(([, layer]) => alg(layer), coalg)` is `hylo(F)(alg, coalg)`.
 */
export const coelgot =
  <F extends TypeLambda>(F: Covariant<F>) =>
  <A, B, R, O, E>(
    alg: (pair: [A, Kind<F, R, O, E, B>]) => B,
    coalg: (seed: A) => Kind<F, R, O, E, A>
  ): ((seed: A) => B) =>
    function go(seed: A): B {
      return alg([seed, F.map(coalg(seed), go)])
    }

/**
 * Unfolds like `futu` and folds like {@link histo}, in the same pass. `coalg` can make several layers in one step,
 * and `alg` can look any number of layers down. The structure in between is never built.
 *
 * `alg` is called once for each node and `coalg` once for each seed. Each result is kept in the `Cofree` that the
 * levels above receive.
 */
export const chrono =
  <F extends TypeLambda>(F: Covariant<F>) =>
  <A, B, R, O, E>(
    alg: (layer: Kind<F, R, O, E, Cofree<F, R, O, E, B>>) => B,
    coalg: (seed: A) => Kind<F, R, O, E, Free<F, R, O, E, A>>
  ): ((seed: A) => B) => {
    const fold = (layer: Kind<F, R, O, E, Free<F, R, O, E, A>>): Cofree<F, R, O, E, B> => {
      const tail = F.map(layer, go)
      return { head: alg(tail), tail }
    }
    const go = (free: Free<F, R, O, E, A>): Cofree<F, R, O, E, B> =>
      fold(free.type === 'Pure' ? coalg(free.value) : free.layer)
    return seed => fold(coalg(seed)).head
  }

/**
 * Folds like {@link cata}, in the style of Mendler: `alg` receives the layer as it is, and the function `recur` that
 * folds a child. No layer is mapped or copied, and `alg` decides which children are folded.
 *
 * `alg` must work for children of any type `Y`. It can therefore do one thing with a child, which is to pass it to
 * `recur`. recursion-schemes names this scheme `mcata`.
 *
 *     const length = mcata(ListRecursive)<number>((recur, layer) => (layer.type === 'Nil' ? 0 : 1 + recur(layer.tail)))
 *
 * Law: `mcata(T)((recur, layer) => alg(T.F.map(layer, recur)))` is `cata(T)(alg)`.
 *
 * `T` is a {@link Project} or a Recursive instance. The parameter names both, although a Recursive instance is a
 * `Project`: the compiler infers the base functor `F` only from a value whose type is the interface that the
 * parameter names. The other Mendler-style folds declare `T` in the same way.
 */
export const mcata =
  <T, F extends TypeLambda, R, O, E>(T: Project<T, F, R, O, E> | Recursive<T, F, R, O, E>) =>
  <A>(alg: <Y>(recur: (child: Y) => A, layer: Kind<F, R, O, E, Y>) => A): ((self: T) => A) => {
    const go = (self: T): A => alg(go, T.project(self))
    return go
  }

/**
 * Folds like {@link mcata}. `alg` also receives `original`, which turns a child into the value that it is, so that
 * `alg` can look at it. This is {@link para} in the style of Mendler.
 *
 * Law: `mpara(T)((recur, original, layer) => alg(T.F.map(layer, child => [original(child), recur(child)])))` is
 * `para(T)(alg)`.
 */
export const mpara =
  <T, F extends TypeLambda, R, O, E>(T: Project<T, F, R, O, E> | Recursive<T, F, R, O, E>) =>
  <A>(
    alg: <Y>(recur: (child: Y) => A, original: (child: Y) => T, layer: Kind<F, R, O, E, Y>) => A
  ): ((self: T) => A) => {
    const go = (self: T): A => alg(go, identity, T.project(self))
    return go
  }

/**
 * Folds like {@link mcata}. `alg` also receives `project`, which turns a child into its layer. The children of that
 * layer can be passed to `recur` and to `project` in turn, so `alg` can look any number of layers down. This is
 * {@link histo} in the style of Mendler.
 *
 * The fold does not keep results. When `alg` asks for the result of a node below a child, that node is folded again.
 * {@link histo} computes the result of each node once. recursion-schemes defines `mhisto psi = psi c unFix . unFix`.
 */
export const mhisto =
  <T, F extends TypeLambda, R, O, E>(T: Project<T, F, R, O, E> | Recursive<T, F, R, O, E>) =>
  <A>(
    alg: <Y>(recur: (child: Y) => A, project: (child: Y) => Kind<F, R, O, E, Y>, layer: Kind<F, R, O, E, Y>) => A
  ): ((self: T) => A) => {
    const go = (self: T): A => alg(go, T.project, T.project(self))
    return go
  }

/**
 * Runs two folds like {@link mcata} and returns the result of `main`. `main` also receives the function `helper`,
 * which gives the result of the helper fold for a child. This is {@link zygo} in the style of Mendler.
 *
 * `helper` is the whole helper fold, an {@link mcata}. Each call of it folds its child from the start, and no result
 * is kept. recursion-schemes defines `mzygo phi psi = psi c (mcata phi) . unFix`.
 */
export const mzygo =
  <T, F extends TypeLambda, R, O, E>(T: Project<T, F, R, O, E> | Recursive<T, F, R, O, E>) =>
  <H, A>(
    helper: <Y>(recur: (child: Y) => H, layer: Kind<F, R, O, E, Y>) => H,
    main: <Y>(recur: (child: Y) => A, helper: (child: Y) => H, layer: Kind<F, R, O, E, Y>) => A
  ): ((self: T) => A) => {
    const help = (self: T): H => helper(help, T.project(self))
    const go = (self: T): A => main(go, help, T.project(self))
    return go
  }
