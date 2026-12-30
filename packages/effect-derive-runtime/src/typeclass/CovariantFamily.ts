/**
 * The Covariant type class for a family of mutually recursive types.
 *
 * A family is a record type that names several types that refer to each other, such as
 * `{ Expr: Expr; Stmt: Stmt }`. Each property of the record is called a sort. Every sort has a base functor, and
 * the base functors share one type parameter: a record that says which type each sort's children have.
 *
 * This module exports the types that describe those records and base functors (`Carriers`, `Layer`, `Functions`),
 * the class `CovariantFamily`, and `make` to write an instance by hand. Generated code uses `makeAt` and `Markers`.
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import type { LayerAt } from '../internal/family.ts'

/**
 * A record with one type for each of the sorts `S`. A fold uses one to say what each sort folds to, for example
 * `{ Expr: string; Stmt: ReadonlyArray<string> }`.
 */
export type Carriers<S extends PropertyKey> = { readonly [K in S]: unknown }

/**
 * One layer of the sort `K`: the base functor of that sort, with the type `A[J]` in every place where it refers to
 * the sort `J`.
 *
 * `F` is the functor of the family, and `S` are its sorts. `F` is a TypeLambda whose target is a record of carriers.
 * It gives a record with the base functor of every sort, and `Layer` reads the property for `K` from it.
 *
 * `F` is applied to `{ [J in S]: A[J] }` and not to `A` itself. This leaves out any other properties that `A` has,
 * so that two records that agree on the sorts give the same layer type.
 */
export type Layer<F extends TypeLambda, R, O, E, S extends PropertyKey, A extends Carriers<S>, K> = Kind<
  F,
  R,
  O,
  E,
  { [J in S]: A[J] }
>[K & keyof Kind<F, R, O, E, { [J in S]: A[J] }>]

/** A record with a function for each of the sorts `S`. The function for the sort `K` goes from `A[K]` to `B[K]`. */
export type Functions<S extends PropertyKey, A extends Carriers<S>, B extends Carriers<S>> = {
  readonly [K in S]: (a: A[K]) => B[K]
}

/**
 * The Covariant class for the functor of a family with the sorts `S`. It has a `map` for the base functor of each
 * sort. A layer of one sort can have children of any sort, so each `map` takes a function for every sort.
 */
export interface CovariantFamily<F extends TypeLambda, S extends PropertyKey> {
  readonly map: {
    readonly [K in S]: <R, O, E, A extends Carriers<S>, B extends Carriers<S>>(
      self: Layer<F, R, O, E, S, A, K>,
      f: Functions<S, A, B>
    ) => Layer<F, R, O, E, S, B, K>
  }
}

/**
 * Builds a {@link CovariantFamily} from the `map` of each sort's base functor. Use this to write an instance by
 * hand.
 */
export const make = <F extends TypeLambda, S extends PropertyKey>(
  map: CovariantFamily<F, S>['map']
): CovariantFamily<F, S> => ({ map })

/**
 * A record of carriers that are marker types. The marker for the sort `K` is the tuple type `readonly [M, K]`, and
 * it stands for any type:
 *
 *     Markers<'Target', 'Expr' | 'Stmt'> // { Expr: readonly ['Target', 'Expr']; Stmt: readonly ['Target', 'Stmt'] }
 *
 * Generated code uses it as the type argument of the functions that it passes to {@link makeAt}.
 *
 * @internal
 */
export type Markers<M, S extends PropertyKey> = { readonly [K in S]: readonly [M, K] }

/**
 * Builds a {@link CovariantFamily} from the `map` of each sort, where the type arguments of each `map` are fixed
 * marker types. Generated code calls this function. Use {@link make} for an instance that you write by hand.
 *
 * Generated code passes its generic functions at types that stand for any type. The compiler then compares two
 * concrete function types and has nothing to infer, which keeps large generated files quick to check. See
 * "Generated files" in the README.
 *
 * The marker types are records of {@link Markers}. `Markers<'Target', S>` stands for the children that a layer has
 * before `map`, and `Markers<'TargetB', S>` for the children that it has afterwards.
 *
 * @internal
 */
export const makeAt = <F extends TypeLambda, S extends PropertyKey>(
  map: {
    readonly [K in S]: (
      self: LayerAt<F, S, 'Target', K>,
      f: Functions<S, Markers<'Target', S>, Markers<'TargetB', S>>
    ) => LayerAt<F, S, 'TargetB', K>
  }
): CovariantFamily<F, S> =>
  // The cast is safe. Each `map` is a generic function that generated code passes at the marker types, and it works
  // the same way at every other choice of type arguments.
  make<F, S>(map as CovariantFamily<F, S>['map'])
