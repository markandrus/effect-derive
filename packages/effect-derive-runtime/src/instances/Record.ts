/**
 * Covariant, Foldable and Traversable instances for records: plain objects that are used as dictionaries, such as
 * `Record<string, A>` or `{ [key: string]: A }`. The instances are over the values. Only own, enumerable properties
 * are visited: the string keys first, in the order of `Object.keys`, and then the symbol keys, in the order of
 * `Object.getOwnPropertySymbols`.
 *
 * The key type is a type parameter of the TypeLambda, so each instance is a function that you call with the key
 * type: `RecordCovariant<'a' | 'b'>()`.
 *
 * The module also exports the plain functions that generated code calls directly: `mapRecord`, `reduceRecord` and
 * `traverseRecord`. The instances are built from them.
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Applicative } from '../typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../typeclass/Covariant.ts'
import { type Foldable, make as makeFoldable } from '../typeclass/Foldable.ts'
import { make as makeTraversable, type Traversable } from '../typeclass/Traversable.ts'
import { traverseArray } from './Array.ts'

/**
 * The TypeLambda for records with the keys `K`: `RecordTypeLambda<'a' | 'b'>` stands for `Record<'a' | 'b', _>`.
 *
 * `K` is an ordinary type parameter of this interface. It is not one of the four parameters that every TypeLambda
 * has (`In`, `Out2`, `Out1` and `Target`), which `Kind` fills in. You choose `K` where you name the TypeLambda, for
 * example in `Covariant<RecordTypeLambda<'a' | 'b'>>`, and `Kind` fills in the value type later:
 *
 *     Kind<RecordTypeLambda<'a' | 'b'>, unknown, never, never, number>  // Record<'a' | 'b', number>
 *
 * `ReadonlyRecordTypeLambda` in `effect/Record` is declared the same way.
 */
export interface RecordTypeLambda<K extends PropertyKey = string> extends TypeLambda {
  readonly type: Record<K, this['Target']>
}

/**
 * Returns the own, enumerable keys of a record: the string keys in the order of `Object.keys`, and then the symbol
 * keys in the order of `Object.getOwnPropertySymbols`. `mapRecord`, `reduceRecord` and `traverseRecord` all visit the
 * values in this order.
 */
const keys = <K extends PropertyKey>(self: Record<K, unknown>): Array<K> => {
  const symbols = Object.getOwnPropertySymbols(self).filter(k => Object.prototype.propertyIsEnumerable.call(self, k))
  // Every key that is returned reads a property of `self`. A number key is returned as the string that it is stored
  // as, which reads the same property, and every other key is returned unchanged.
  return [...Object.keys(self), ...symbols] as Array<K>
}

/**
 * Sets a property of the result. Assigning to a key named `__proto__` would change the object's prototype instead
 * of adding a property, so that key is defined with `Object.defineProperty`.
 */
const set = <K extends PropertyKey, B>(out: Record<K, B>, k: K, b: B): void => {
  if (k === '__proto__')
    Object.defineProperty(out, k, { value: b, enumerable: true, writable: true, configurable: true })
  else out[k] = b
}

/** Maps every value with `f` and returns a new plain object with the same keys. */
export const mapRecord = <K extends PropertyKey, A, B>(self: Record<K, A>, f: (a: A) => B): Record<K, B> => {
  // The object starts empty, and the loop below sets every key that `self` has.
  const out = {} as Record<K, B>
  for (const k of keys(self)) set(out, k, f(self[k]))
  return out
}

/** A strict left fold over the values: string keys first, then symbol keys. The keys are not passed to `f`. */
export const reduceRecord = <K extends PropertyKey, A, B>(self: Record<K, A>, b: B, f: (b: B, a: A) => B): B => {
  for (const k of keys(self)) b = f(b, self[k])
  return b
}

/**
 * Calls `f` on every value, string keys first and then symbol keys, and returns a new plain object with the same keys
 * inside the applicative `F`.
 */
export const traverseRecord =
  <F extends TypeLambda>(F: Applicative<F>) =>
  <K extends PropertyKey, A, R, O, E, B>(
    self: Record<K, A>,
    f: (a: A) => Kind<F, R, O, E, B>
  ): Kind<F, R, O, E, Record<K, B>> => {
    const ks = keys(self)
    // Traverse the values as an array, then build the record from the results in one step.
    return F.map(
      traverseArray(F)(ks, k => f(self[k])),
      bs => {
        // The object starts empty, and the loop below sets every key that `self` has.
        const out = {} as Record<K, B>
        for (const [i, k] of ks.entries()) set(out, k, bs[i])
        return out
      }
    )
  }

/**
 * The Covariant instance for `Record<K, _>`. Call it with the key type, which is `string` when you leave it out:
 * `RecordCovariant<'a' | 'b'>().map(record, f)`.
 */
export const RecordCovariant = <K extends PropertyKey = string>(): Covariant<RecordTypeLambda<K>> =>
  makeCovariant<RecordTypeLambda<K>>(mapRecord)
/** The Foldable instance for `Record<K, _>`. It folds the values in the order of {@link reduceRecord}. */
export const RecordFoldable = <K extends PropertyKey = string>(): Foldable<RecordTypeLambda<K>> =>
  makeFoldable<RecordTypeLambda<K>>(reduceRecord)
/** The Traversable instance for `Record<K, _>`. See {@link traverseRecord}. */
export const RecordTraversable = <K extends PropertyKey = string>(): Traversable<RecordTypeLambda<K>> =>
  makeTraversable<RecordTypeLambda<K>>(traverseRecord)
