import type { Kind, TypeLambda } from 'effect/HKT'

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

const traverse =
  <F extends TypeLambda>(F: Applicative<F>) =>
  <K, A, R, O, E, B>(self: ReadonlyMap<K, A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, Map<K, B>> => {
    // Each result is paired with its key inside the applicative, so that the new Map is built from entries.
    const entries = ArrayTraversable.traverse(F)([...self], ([k, a]) => F.map(f(a), (b): [K, B] => [k, b]))
    return F.map(entries, kbs => new Map(kbs))
  }

// One instance serves every key type, and the readonly type as well: the functions above never look at either.
const covariant = makeCovariant<MapTypeLambda>(map)
const foldable = makeFoldable<MapTypeLambda>(reduce, reduceRightLazy)
const traversable = makeTraversable<MapTypeLambda>(traverse)

export const MapCovariant = <K>(): Covariant<MapTypeLambda<K>> => covariant as unknown as Covariant<MapTypeLambda<K>>

export const MapFoldable = <K>(): Foldable<MapTypeLambda<K>> => foldable as unknown as Foldable<MapTypeLambda<K>>

export const MapTraversable = <K>(): Traversable<MapTypeLambda<K>> =>
  traversable as unknown as Traversable<MapTypeLambda<K>>

export const ReadonlyMapCovariant = <K>(): Covariant<ReadonlyMapTypeLambda<K>> =>
  covariant as unknown as Covariant<ReadonlyMapTypeLambda<K>>

export const ReadonlyMapFoldable = <K>(): Foldable<ReadonlyMapTypeLambda<K>> =>
  foldable as unknown as Foldable<ReadonlyMapTypeLambda<K>>

export const ReadonlyMapTraversable = <K>(): Traversable<ReadonlyMapTypeLambda<K>> =>
  traversable as unknown as Traversable<ReadonlyMapTypeLambda<K>>
