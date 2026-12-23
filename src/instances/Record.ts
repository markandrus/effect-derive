import type { Kind, TypeLambda } from 'effect/HKT'

import type { Applicative } from '../typeclass/Applicative.ts'

// `Record<K, A>` cannot be given a TypeLambda that preserves `K`, so these are plain data-first functions with the
// same calling convention as the type class instances. Only own, enumerable, string-keyed properties are visited.

const keys = <K extends PropertyKey>(self: Record<K, unknown>): Array<K> => Object.keys(self) as Array<K>

export const RecordCovariant = {
  map: <K extends PropertyKey, A, B>(self: Record<K, A>, f: (a: A) => B): Record<K, B> => {
    const out = {} as Record<K, B>
    for (const k of keys(self)) out[k] = f(self[k])
    return out
  }
}

export const RecordFoldable = {
  reduce: <K extends PropertyKey, A, B>(self: Record<K, A>, b: B, f: (b: B, a: A) => B): B => {
    for (const k of keys(self)) b = f(b, self[k])
    return b
  }
}

export const RecordTraversable = {
  traverse:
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
}
