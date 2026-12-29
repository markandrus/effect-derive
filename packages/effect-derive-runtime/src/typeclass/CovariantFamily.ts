import type { Kind, TypeLambda } from '../HKT.ts'
import type { LayerAt } from '../internal/family.ts'

/** A type for each of the sorts `S`. */
export type Carriers<S extends PropertyKey> = { readonly [K in S]: unknown }

/**
 * The base functor of the sort `K` at the carriers `A`: one layer of it, with `A[J]` wherever it refers to a sort `J`.
 *
 * A family of mutually recursive types is a record from the name of each of its sorts to that sort's type, and its
 * functor `F` takes a record of carriers, one for each sort, to the record of the sorts' base functors at those
 * carriers; this is the entry of that record for `K`. `S` are the sorts. The functor is applied to what `A` has for
 * them and to nothing else of `A`, so that what it gives at two records that agree on the sorts is the same type.
 */
export type Layer<F extends TypeLambda, R, O, E, S extends PropertyKey, A extends Carriers<S>, K> = Kind<
  F,
  R,
  O,
  E,
  { [J in S]: A[J] }
>[K & keyof Kind<F, R, O, E, { [J in S]: A[J] }>]

/** A function for each of the sorts `S`, from what `A` has for the sort to what `B` has. */
export type Functions<S extends PropertyKey, A extends Carriers<S>, B extends Carriers<S>> = {
  readonly [K in S]: (a: A[K]) => B[K]
}

/** Covariant for the functor of a family with the sorts `S`: a `map` for the base functor of each sort. */
export interface CovariantFamily<F extends TypeLambda, S extends PropertyKey> {
  readonly map: {
    readonly [K in S]: <R, O, E, A extends Carriers<S>, B extends Carriers<S>>(
      self: Layer<F, R, O, E, S, A, K>,
      f: Functions<S, A, B>
    ) => Layer<F, R, O, E, S, B, K>
  }
}

/** Build a {@link CovariantFamily} from the `map` of each sort's base functor. This is the one to use for an instance written by hand. */
export const make = <F extends TypeLambda, S extends PropertyKey>(
  map: CovariantFamily<F, S>['map']
): CovariantFamily<F, S> => ({ map })

/**
 * A record of carriers that stands for any: for each of the sorts `S`, a type that is nothing but the marker `M`
 * and the sort. Generated code names it on its instance lines; see {@link makeAt}.
 */
export type Markers<M, S extends PropertyKey> = { readonly [K in S]: readonly [M, K] }

/**
 * {@link make} for generated code: it takes the generic function of each sort at fixed type arguments that stand for
 * any type, so the compiler compares two types and infers nothing. Use `make` for an instance written by hand. Why:
 * "Why generated code writes type arguments out" in CONTRIBUTING.md.
 *
 * The carriers are {@link Markers}: those of `"Target"` for what a function is given and those of `"TargetB"` for
 * what it returns.
 */
export const makeAt = <F extends TypeLambda, S extends PropertyKey>(
  map: {
    readonly [K in S]: (
      self: LayerAt<F, S, 'Target', K>,
      f: Functions<S, Markers<'Target', S>, Markers<'TargetB', S>>
    ) => LayerAt<F, S, 'TargetB', K>
  }
): CovariantFamily<F, S> =>
  // The functions are generic as they were written; what is passed is those functions, at one choice of type arguments.
  make<F, S>(map as CovariantFamily<F, S>['map'])
