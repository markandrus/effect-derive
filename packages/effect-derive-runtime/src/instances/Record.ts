import type { Kind, TypeLambda } from 'effect/HKT'

import type { Applicative } from '../typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../typeclass/Covariant.ts'
import { type Foldable, make as makeFoldable } from '../typeclass/Foldable.ts'
import { make as makeTraversable, type Traversable } from '../typeclass/Traversable.ts'
import { ArrayFoldable, ArrayTraversable } from './Array.ts'

/**
 * The key type is a parameter of the TypeLambda, so each instance is a function of it: `RecordCovariant<'a' | 'b'>()`.
 * Only own, enumerable, string-keyed properties are visited.
 */
export interface RecordTypeLambda<K extends PropertyKey = string> extends TypeLambda {
  readonly type: Record<K, this['Target']>
}

const keys = <K extends PropertyKey>(self: Record<K, unknown>): Array<K> => Object.keys(self) as Array<K>

/** Assigning to a key named `__proto__` would set the prototype and lose the entry, so that one is defined. */
const set = <K extends PropertyKey, B>(out: Record<K, B>, k: K, b: B): void => {
  if (k === '__proto__')
    Object.defineProperty(out, k, { value: b, enumerable: true, writable: true, configurable: true })
  else out[k] = b
}

const map = <K extends PropertyKey, A, B>(self: Record<K, A>, f: (a: A) => B): Record<K, B> => {
  const out = {} as Record<K, B>
  for (const k of keys(self)) set(out, k, f(self[k]))
  return out
}

const reduce = <K extends PropertyKey, A, B>(self: Record<K, A>, b: B, f: (b: B, a: A) => B): B => {
  for (const k of keys(self)) b = f(b, self[k])
  return b
}

const reduceRightLazy = <K extends PropertyKey, A, B>(self: Record<K, A>, b: () => B, f: (b: () => B, a: A) => B): B =>
  ArrayFoldable.reduceRightLazy(keys(self), b, (rest, k) => f(rest, self[k]))

const traverse =
  <F extends TypeLambda>(F: Applicative<F>) =>
  <K extends PropertyKey, A, R, O, E, B>(
    self: Record<K, A>,
    f: (a: A) => Kind<F, R, O, E, B>
  ): Kind<F, R, O, E, Record<K, B>> => {
    const ks = keys(self)
    // The values are collected as an array's are, and the record is built once from all of them.
    return F.map(
      ArrayTraversable.traverse(F)(ks, k => f(self[k])),
      bs => {
        const out = {} as Record<K, B>
        for (const [i, k] of ks.entries()) set(out, k, bs[i])
        return out
      }
    )
  }

// One instance serves every key type: the functions above never look at it.
const covariant = makeCovariant<RecordTypeLambda<PropertyKey>>(map)
const foldable = makeFoldable<RecordTypeLambda<PropertyKey>>(reduce, reduceRightLazy)
const traversable = makeTraversable<RecordTypeLambda<PropertyKey>>(traverse)

export const RecordCovariant = <K extends PropertyKey = string>(): Covariant<RecordTypeLambda<K>> =>
  covariant as unknown as Covariant<RecordTypeLambda<K>>

export const RecordFoldable = <K extends PropertyKey = string>(): Foldable<RecordTypeLambda<K>> =>
  foldable as unknown as Foldable<RecordTypeLambda<K>>

export const RecordTraversable = <K extends PropertyKey = string>(): Traversable<RecordTypeLambda<K>> =>
  traversable as unknown as Traversable<RecordTypeLambda<K>>
