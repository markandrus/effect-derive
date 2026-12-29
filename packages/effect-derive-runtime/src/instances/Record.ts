import type { Kind, TypeLambda } from '../HKT.ts'

import type { Applicative } from '../typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../typeclass/Covariant.ts'
import { type Foldable, make as makeFoldable } from '../typeclass/Foldable.ts'
import { make as makeTraversable, type Traversable } from '../typeclass/Traversable.ts'
import { reduceRightLazyArray, traverseArray } from './Array.ts'

/**
 * The key type is a parameter of the TypeLambda, so each instance is a function of it: `RecordCovariant<'a' | 'b'>()`.
 * Only own, enumerable, string-keyed properties are visited.
 */
export interface RecordTypeLambda<K extends PropertyKey = string> extends TypeLambda {
  readonly type: Record<K, this['Target']>
}

// `Object.keys` gives strings. Each is a key of `self` and reads the property that `K` names: a number key is stored
// as its string, and symbol keys are not visited.
const keys = <K extends PropertyKey>(self: Record<K, unknown>): Array<K> => Object.keys(self) as Array<K>

/** Assigning to a key named `__proto__` would set the prototype and lose the entry, so that one is defined. */
const set = <K extends PropertyKey, B>(out: Record<K, B>, k: K, b: B): void => {
  if (k === '__proto__')
    Object.defineProperty(out, k, { value: b, enumerable: true, writable: true, configurable: true })
  else out[k] = b
}

// The functions that the instances below are made of. Generated code calls them directly.

export const mapRecord = <K extends PropertyKey, A, B>(self: Record<K, A>, f: (a: A) => B): Record<K, B> => {
  // Empty for now: the loop below sets every key that `self` has.
  const out = {} as Record<K, B>
  for (const k of keys(self)) set(out, k, f(self[k]))
  return out
}

export const reduceRecord = <K extends PropertyKey, A, B>(self: Record<K, A>, b: B, f: (b: B, a: A) => B): B => {
  for (const k of keys(self)) b = f(b, self[k])
  return b
}

export const reduceRightLazyRecord = <K extends PropertyKey, A, B>(
  self: Record<K, A>,
  b: () => B,
  f: (b: () => B, a: A) => B
): B => reduceRightLazyArray(keys(self), b, (rest, k) => f(rest, self[k]))

export const traverseRecord =
  <F extends TypeLambda>(F: Applicative<F>) =>
  <K extends PropertyKey, A, R, O, E, B>(
    self: Record<K, A>,
    f: (a: A) => Kind<F, R, O, E, B>
  ): Kind<F, R, O, E, Record<K, B>> => {
    const ks = keys(self)
    // The values are collected as an array's are, and the record is built once from all of them.
    return F.map(
      traverseArray(F)(ks, k => f(self[k])),
      bs => {
        // Empty for now: the loop below sets every key that `self` has.
        const out = {} as Record<K, B>
        for (const [i, k] of ks.entries()) set(out, k, bs[i])
        return out
      }
    )
  }

// The key type is a parameter of the TypeLambda, so there is an instance for each key type.
export const RecordCovariant = <K extends PropertyKey = string>(): Covariant<RecordTypeLambda<K>> =>
  makeCovariant<RecordTypeLambda<K>>(mapRecord)
export const RecordFoldable = <K extends PropertyKey = string>(): Foldable<RecordTypeLambda<K>> =>
  makeFoldable<RecordTypeLambda<K>>(reduceRecord, reduceRightLazyRecord)
export const RecordTraversable = <K extends PropertyKey = string>(): Traversable<RecordTypeLambda<K>> =>
  makeTraversable<RecordTypeLambda<K>>(traverseRecord)
