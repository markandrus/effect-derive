import type { Kind, TypeLambda } from 'effect/HKT'

import type { Applicative } from '../typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../typeclass/Covariant.ts'
import { type Foldable, make as makeFoldable } from '../typeclass/Foldable.ts'
import { type Traversable, make as makeTraversable } from '../typeclass/Traversable.ts'

/**
 * The key type is a parameter of the TypeLambda, so each instance is a function of it: `RecordCovariant<'a' | 'b'>()`.
 * Only own, enumerable, string-keyed properties are visited.
 */
export interface RecordTypeLambda<K extends PropertyKey = string> extends TypeLambda {
  readonly type: Record<K, this['Target']>
}

const keys = <K extends PropertyKey>(self: Record<K, unknown>): Array<K> => Object.keys(self) as Array<K>

// Object.fromEntries defines each property, so a key named `__proto__` is kept; assigning to it would be lost.
const map = <K extends PropertyKey, A, B>(self: Record<K, A>, f: (a: A) => B): Record<K, B> =>
  Object.fromEntries(keys(self).map(k => [k, f(self[k])])) as Record<K, B>

const reduce = <K extends PropertyKey, A, B>(self: Record<K, A>, b: B, f: (b: B, a: A) => B): B => {
  for (const k of keys(self)) b = f(b, self[k])
  return b
}

const traverse =
  <F extends TypeLambda>(F: Applicative<F>) =>
  <K extends PropertyKey, A, R, O, E, B>(
    self: Record<K, A>,
    f: (a: A) => Kind<F, R, O, E, B>
  ): Kind<F, R, O, E, Record<K, B>> => {
    let acc: Kind<F, R, O, E, Record<K, B>> = F.of<Record<K, B>, R, O, E>({} as Record<K, B>)
    for (const k of keys(self)) {
      acc = F.map(F.product(acc, f(self[k])), ([out, b]): Record<K, B> => ({ ...out, [k]: b }))
    }
    return acc
  }

// One instance serves every key type: the functions above never look at it.
const covariant = makeCovariant<RecordTypeLambda<PropertyKey>>(map)
const foldable = makeFoldable<RecordTypeLambda<PropertyKey>>(reduce)
const traversable = makeTraversable<RecordTypeLambda<PropertyKey>>(traverse)

export const RecordCovariant = <K extends PropertyKey = string>(): Covariant<RecordTypeLambda<K>> =>
  covariant as unknown as Covariant<RecordTypeLambda<K>>

export const RecordFoldable = <K extends PropertyKey = string>(): Foldable<RecordTypeLambda<K>> =>
  foldable as unknown as Foldable<RecordTypeLambda<K>>

export const RecordTraversable = <K extends PropertyKey = string>(): Traversable<RecordTypeLambda<K>> =>
  traversable as unknown as Traversable<RecordTypeLambda<K>>
