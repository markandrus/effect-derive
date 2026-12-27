import type { Kind, TypeLambda } from 'effect/HKT'

/** A type for each of the sorts `S`. */
export type Carriers<S extends PropertyKey> = { readonly [K in S]: unknown }

/**
 * A family of mutually recursive types is a record from the name of each of its sorts to that sort's type, and its
 * functor `F` takes a record of carriers, one for each sort, to the record of the sorts' base functors at those
 * carriers. `S` are the sorts. The functor is applied to what `A` has for them and to nothing else of `A`, so that
 * what it gives at two records that agree on the sorts is the same type.
 */
export type Layers<F extends TypeLambda, R, O, E, S extends PropertyKey, A extends Carriers<S>> = Kind<
  F,
  R,
  O,
  E,
  { [J in S]: A[J] }
>

/** The base functor of the sort `K` at the carriers `A`: one layer of it, with `A[J]` wherever it refers to a sort `J`. */
export type Layer<F extends TypeLambda, R, O, E, S extends PropertyKey, A extends Carriers<S>, K> = Layers<
  F,
  R,
  O,
  E,
  S,
  A
>[K & keyof Layers<F, R, O, E, S, A>]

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

/** Build a {@link CovariantFamily} from the `map` of each sort's base functor. */
export const make = <F extends TypeLambda, S extends PropertyKey>(
  map: CovariantFamily<F, S>['map']
): CovariantFamily<F, S> => ({ map })

/**
 * A record that has, for each sort, what `at` makes for it. `sorts` is any record of the family, for its keys. The
 * schemes build their functions with it, one for each sort, which call one another through the record.
 */
export const forEachSort = <S extends PropertyKey, Out extends Carriers<S>>(
  sorts: Carriers<S>,
  at: <K extends S>(sort: K) => Out[K]
): Out => {
  const out: Partial<Out> = {}
  // The own keys of `sorts` are the sorts: its strings and its symbols, and a number as the string it is stored as.
  for (const sort of Reflect.ownKeys(sorts) as Array<S>) out[sort] = at(sort)
  // Every property has been set.
  return out as Out
}
