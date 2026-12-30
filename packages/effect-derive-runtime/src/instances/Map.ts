/**
 * Covariant, Foldable and Traversable instances for `Map` and `ReadonlyMap`, over the values. Keys and their order
 * are kept.
 *
 * The key type is a type parameter of the TypeLambda, so each instance is a function that you call with the key
 * type: `MapCovariant<string>()`.
 *
 * The module also exports the plain functions that the instances are built from (`mapMap`, `reduceMap`,
 * `reduceRightLazyMap`, `traverseMap`, `traverseReadonlyMap`). Generated code calls these directly.
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import { reduceRightLazyIterable, traverseIterable } from '../internal/iterable.ts'
import type { Applicative } from '../typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../typeclass/Covariant.ts'
import { type Foldable, make as makeFoldable } from '../typeclass/Foldable.ts'
import { make as makeTraversable, type Traversable } from '../typeclass/Traversable.ts'

export interface MapTypeLambda<K = unknown> extends TypeLambda {
  readonly type: Map<K, this['Target']>
}

export interface ReadonlyMapTypeLambda<K = unknown> extends TypeLambda {
  readonly type: ReadonlyMap<K, this['Target']>
}

export const mapMap = <K, A, B>(self: ReadonlyMap<K, A>, f: (a: A) => B): Map<K, B> => {
  const out = new Map<K, B>()
  for (const [k, a] of self) out.set(k, f(a))
  return out
}

export const reduceMap = <K, A, B>(self: ReadonlyMap<K, A>, b: B, f: (b: B, a: A) => B): B => {
  for (const a of self.values()) b = f(b, a)
  return b
}

export const reduceRightLazyMap = <K, A, B>(self: ReadonlyMap<K, A>, b: () => B, f: (b: () => B, a: A) => B): B =>
  reduceRightLazyIterable(self.values(), b, f)

/** Traverses the values and returns the entries of the result. Each new value is paired with its key. */
const traverseEntries =
  <F extends TypeLambda>(F: Applicative<F>) =>
  <K, A, R, O, E, B>(self: ReadonlyMap<K, A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, Array<[K, B]>> =>
    traverseIterable(F)(self, ([k, a]) => F.map(f(a), (b): [K, B] => [k, b]))

// `traverseMap` and `traverseReadonlyMap` differ only in their result type. `Kind` of a generic applicative is
// invariant in its target, so a function that returns a `Map` in `F` cannot be used as one that returns a
// `ReadonlyMap` in `F`.
export const traverseMap =
  <F extends TypeLambda>(F: Applicative<F>) =>
  <K, A, R, O, E, B>(self: ReadonlyMap<K, A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, Map<K, B>> =>
    F.map(traverseEntries(F)(self, f), entries => new Map(entries))

export const traverseReadonlyMap =
  <F extends TypeLambda>(F: Applicative<F>) =>
  <K, A, R, O, E, B>(self: ReadonlyMap<K, A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, ReadonlyMap<K, B>> =>
    F.map(traverseEntries(F)(self, f), (entries): ReadonlyMap<K, B> => new Map(entries))

export const MapCovariant = <K>(): Covariant<MapTypeLambda<K>> => makeCovariant<MapTypeLambda<K>>(mapMap)
export const MapFoldable = <K>(): Foldable<MapTypeLambda<K>> =>
  makeFoldable<MapTypeLambda<K>>(reduceMap, reduceRightLazyMap)
export const MapTraversable = <K>(): Traversable<MapTypeLambda<K>> => makeTraversable<MapTypeLambda<K>>(traverseMap)

export const ReadonlyMapCovariant = <K>(): Covariant<ReadonlyMapTypeLambda<K>> =>
  makeCovariant<ReadonlyMapTypeLambda<K>>(mapMap)
export const ReadonlyMapFoldable = <K>(): Foldable<ReadonlyMapTypeLambda<K>> =>
  makeFoldable<ReadonlyMapTypeLambda<K>>(reduceMap, reduceRightLazyMap)
export const ReadonlyMapTraversable = <K>(): Traversable<ReadonlyMapTypeLambda<K>> =>
  makeTraversable<ReadonlyMapTypeLambda<K>>(traverseReadonlyMap)
