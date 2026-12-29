import type { Kind, TypeLambda } from '../HKT.ts'

import type { Applicative } from '../typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../typeclass/Covariant.ts'
import { type Foldable, make as makeFoldable } from '../typeclass/Foldable.ts'
import { make as makeTraversable, type Traversable } from '../typeclass/Traversable.ts'
import { ArrayFoldable, ArrayTraversable } from './Array.ts'

/**
 * A Map over its values. The key type is a parameter of the TypeLambda, so each instance is a function of it:
 * `MapCovariant<string>()`. Keys and their order are kept, so the laws hold whatever the keys are.
 */
export interface MapTypeLambda<K = unknown> extends TypeLambda {
  readonly type: Map<K, this['Target']>
}

export interface ReadonlyMapTypeLambda<K = unknown> extends TypeLambda {
  readonly type: ReadonlyMap<K, this['Target']>
}

const map = <K, A, B>(self: ReadonlyMap<K, A>, f: (a: A) => B): Map<K, B> => {
  const out = new Map<K, B>()
  for (const [k, a] of self) out.set(k, f(a))
  return out
}

const reduce = <K, A, B>(self: ReadonlyMap<K, A>, b: B, f: (b: B, a: A) => B): B => {
  for (const a of self.values()) b = f(b, a)
  return b
}

// The values are copied first: an iterator can be stepped once, and `rest` may be called any number of times.
const reduceRightLazy = <K, A, B>(self: ReadonlyMap<K, A>, b: () => B, f: (b: () => B, a: A) => B): B =>
  ArrayFoldable.reduceRightLazy([...self.values()], b, f)

/** The entries of the result. Each value is paired with its key inside the applicative. */
const traverseEntries =
  <F extends TypeLambda>(F: Applicative<F>) =>
  <K, A, R, O, E, B>(self: ReadonlyMap<K, A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, Array<[K, B]>> =>
    ArrayTraversable.traverse(F)([...self], ([k, a]) => F.map(f(a), (b): [K, B] => [k, b]))

// `Kind` of a generic applicative is invariant in its target, so a traversal that gives a `Map` is not one that gives
// a `ReadonlyMap`: each builds its result at its own type.
const traverse =
  <F extends TypeLambda>(F: Applicative<F>) =>
  <K, A, R, O, E, B>(self: ReadonlyMap<K, A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, Map<K, B>> =>
    F.map(traverseEntries(F)(self, f), entries => new Map(entries))

const traverseReadonly =
  <F extends TypeLambda>(F: Applicative<F>) =>
  <K, A, R, O, E, B>(self: ReadonlyMap<K, A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, ReadonlyMap<K, B>> =>
    F.map(traverseEntries(F)(self, f), (entries): ReadonlyMap<K, B> => new Map(entries))

// The key type is a parameter of the TypeLambda, so there is an instance for each key type.
export const MapCovariant = <K>(): Covariant<MapTypeLambda<K>> => makeCovariant<MapTypeLambda<K>>(map)
export const MapFoldable = <K>(): Foldable<MapTypeLambda<K>> => makeFoldable<MapTypeLambda<K>>(reduce, reduceRightLazy)
export const MapTraversable = <K>(): Traversable<MapTypeLambda<K>> => makeTraversable<MapTypeLambda<K>>(traverse)

export const ReadonlyMapCovariant = <K>(): Covariant<ReadonlyMapTypeLambda<K>> =>
  makeCovariant<ReadonlyMapTypeLambda<K>>(map)
export const ReadonlyMapFoldable = <K>(): Foldable<ReadonlyMapTypeLambda<K>> =>
  makeFoldable<ReadonlyMapTypeLambda<K>>(reduce, reduceRightLazy)
export const ReadonlyMapTraversable = <K>(): Traversable<ReadonlyMapTypeLambda<K>> =>
  makeTraversable<ReadonlyMapTypeLambda<K>>(traverseReadonly)
