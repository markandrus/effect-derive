/**
 * The Covariant type class, which Haskell calls Functor: a type whose values can be mapped with `map`.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Invariant } from './Invariant.ts'

/**
 * A type class for types that can be mapped. `map(self, f)` applies `f` to every `A` in `self` and returns a new
 * structure of the same form.
 *
 * `map` takes the structure first or the function first:
 *
 *     ArrayCovariant.map([1, 2], n => n + 1)            // [2, 3]
 *     ArrayCovariant.map((n: number) => n + 1)([1, 2])  // [2, 3]
 *
 * Laws:
 *
 * - Identity: `map(x, a => a)` equals `x`.
 * - Composition: `map(map(x, f), g)` equals `map(x, a => g(f(a)))`.
 *
 * Every Covariant is also an {@link Invariant}. Its `imap(self, to, from)` is `map(self, to)`, and `from` is not
 * used.
 *
 * This is the same interface as `Covariant` from `@effect/typeclass`.
 */
export interface Covariant<F extends TypeLambda> extends Invariant<F> {
  readonly map: {
    <A, B>(f: (a: A) => B): <R, O, E>(self: Kind<F, R, O, E, A>) => Kind<F, R, O, E, B>
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (a: A) => B): Kind<F, R, O, E, B>
  }
  /**
   * An optional, faster `hylo` for this functor. See {@link Hylo} for what it computes.
   *
   * Every recursion scheme of this package is written with `hylo`. When an instance has no `hylo`, the schemes use
   * the generic definition, which calls `map`. An instance never needs the member: it only makes the schemes
   * faster. It is the counterpart of a class method with a default in Haskell, such as `cata` in the class
   * `Recursive` of recursion-schemes.
   *
   * The generic definition is one function for every functor, and a JavaScript engine does not compile a copy of it
   * for each functor. Once it has folded structures of several types, its call of `map` can reach many functions,
   * and the engine stops inlining it. A generated instance therefore has a `hylo` of its own, which calls the
   * generated `map` function of that functor by name:
   *
   *     (alg, coalg, children) => {
   *       if (children === undefined) {
   *         return function go(seed) {
   *           return alg(mapExprF(coalg(seed), go))
   *         }
   *       }
   *       const go = seed => alg(mapExprF(coalg(seed), child))
   *       const child = children(go)
   *       return go
   *     }
   *
   * `Covariant` from `@effect/typeclass` has no such member. An instance of that interface is still a `Covariant`
   * of this package, because the member is optional.
   *
   * Law:
   *
   * - `hylo(alg, coalg, children)` returns the same function as the generic definition in {@link Hylo}.
   */
  readonly hylo?: Hylo<F>
}

/**
 * Unfolds a structure from a seed and folds it in the same pass. The structure in between is never built.
 * `hylo(alg, coalg)` returns the function `go`:
 *
 *     function go(seed) {
 *       return alg(F.map(coalg(seed), go))
 *     }
 *
 * `coalg` makes one layer from a seed, `go` handles each child of that layer, and `alg` turns the layer of results
 * into a result. `cata(alg)` is `hylo(alg, project)`, and `ana(coalg)` is `hylo(embed, coalg)`.
 *
 * With a third argument, the children are handled by `children(go)` and not by `go` itself:
 *
 *     function go(seed) {
 *       return alg(F.map(coalg(seed), child))
 *     }
 *     const child = children(go)
 *
 * `children` is called once, before `hylo` returns. `para` and `apo` are written with it: the `children` of `para`
 * returns a function that pairs each child with its result, and the `children` of `apo` returns a function that
 * stops at a child that is already finished.
 */
export interface Hylo<F extends TypeLambda> {
  <A, B, R, O, E>(alg: (layer: Kind<F, R, O, E, B>) => B, coalg: (seed: A) => Kind<F, R, O, E, A>): (seed: A) => B
  <A, B, R, O, E, X, Y>(
    alg: (layer: Kind<F, R, O, E, Y>) => B,
    coalg: (seed: A) => Kind<F, R, O, E, X>,
    children: (go: (seed: A) => B) => (child: X) => Y
  ): (seed: A) => B
}

type DataFirst<F extends TypeLambda> = <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (a: A) => B) => Kind<F, R, O, E, B>

/**
 * Builds a {@link Covariant} from a `map` that takes the structure first. Use this to write an instance by hand:
 *
 *     const BoxCovariant = make<BoxTypeLambda>((self, f) => ({ value: f(self.value) }))
 *
 * The `map` of the instance can be called with the structure first or with the function first. The `imap` of the
 * instance calls `map` with `to`.
 */
export const make = <F extends TypeLambda>(map: DataFirst<F>): Covariant<F> => ({ map: dual(2, map), imap: imap(map) })

/**
 * Returns the `imap` of a Covariant type, given its `map`: `imap(self, to, from)` is `map(self, to)`. It has the name
 * and the type of `imap` in `@effect/typeclass/Covariant`.
 */
export const imap = <F extends TypeLambda>(map: DataFirst<F>): Invariant<F>['imap'] =>
  dual(
    3,
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, to: (a: A) => B, _from: (b: B) => A): Kind<F, R, O, E, B> =>
      map(self, to)
  )

/**
 * Builds a {@link Covariant} for generated code. Use {@link make} for an instance that you write by hand.
 *
 * `makeAt` takes a `map` whose type arguments are already filled in with placeholder types. A placeholder type is a
 * string literal type that stands for any type. Generated code fills them in like this:
 *
 *     makeAt<ListTypeLambda>(mapList<"Target", "NewTarget">)
 *
 * With the placeholders in place, the compiler compares two concrete function types and has nothing to infer. That
 * keeps large generated files quick to type-check. See "Generated files" in the README.
 *
 * `"In"`, `"Out2"`, `"Out1"` and `"Target"` stand for the TypeLambda's parameters of the same names.
 * `"NewTarget"` stands for the type that `f` returns. A function for a different type, or over a different type
 * parameter, is a type error, as it is with `make`.
 *
 * `hylo` is the {@link Hylo} of the instance. Generated code passes one for a base functor, written with the
 * generated `map` function:
 *
 *     makeAt<ListFTypeLambda>(mapListF<"Out1", "Target", "NewTarget">, (alg, coalg, children) => {
 *       if (children === undefined) {
 *         return function go(seed: "Target"): "NewTarget" {
 *           return alg(mapListF(coalg(seed), go))
 *         }
 *       }
 *       const go = (seed: "Target"): "NewTarget" => alg(mapListF(coalg(seed), child))
 *       const child = children(go)
 *       return go
 *     })
 *
 * In its type, `"Target"` also stands for the type of a seed, and `"NewTarget"` for the type of a result.
 *
 * @internal
 */
export const makeAt = <F extends TypeLambda>(
  map: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    f: (a: 'Target') => 'NewTarget'
  ) => Kind<F, 'In', 'Out2', 'Out1', 'NewTarget'>,
  hylo?: (
    alg: (layer: Kind<F, 'In', 'Out2', 'Out1', 'NewTarget'>) => 'NewTarget',
    coalg: (seed: 'Target') => Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    children?: (go: (seed: 'Target') => 'NewTarget') => (child: 'Target') => 'NewTarget'
  ) => (seed: 'Target') => 'NewTarget'
): Covariant<F> => {
  // The cast replaces each placeholder type with a type parameter. It is sound when `map` is a generic function that
  // was given the placeholders as its type arguments, as in the example above: a generic function has one body for
  // every choice of type arguments, so it cannot treat a placeholder differently from any other type. Generated code
  // always passes such a function. The cast would be unsound for a function that was written for the literal types
  // `'Target'` and `'NewTarget'` themselves, which is why `makeAt` is internal.
  const instance = make<F>(map as DataFirst<F>)
  // The generated `hylo` calls `alg`, `coalg`, `children` and the generic `map` as `Hylo` says, so it is the same
  // function at any types. The cast gives it a type parameter for each placeholder. It also gives the seeds and the
  // results type parameters of their own, which the placeholders `'Target'` and `'NewTarget'` stand in for.
  return hylo === undefined ? instance : { ...instance, hylo: hylo as Hylo<F> }
}
