import type { Kind, TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import type { Applicative } from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import type { Corecursive } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { make as makeCovariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import type { Traversable } from '@markandrus/effect-derive-runtime/typeclass/Traversable'
import * as fc from 'fast-check'

export interface ArbitraryTypeLambda extends TypeLambda {
  readonly type: fc.Arbitrary<this['Target']>
}

export const ArbitraryApplicative: Applicative<ArbitraryTypeLambda> = {
  ...makeCovariant<ArbitraryTypeLambda>((self, f) => self.map(f)),
  of: a => fc.constant(a),
  product: (self, that) => fc.tuple(self, that)
}

/**
 * A generator of a recursive type from a seed: the coalgebra generates one layer whose children are seeds, and each
 * of those is unfolded in turn. This is a monadic `ana`, with `chain` of fast-check's `Arbitrary` as its bind.
 */
export const anaArbitrary =
  <T, F extends TypeLambda, R, O, E>(T: Corecursive<T, F, R, O, E>, F: Traversable<F>) =>
  <A>(coalg: (a: A) => fc.Arbitrary<Kind<F, R, O, E, A>>): ((a: A) => fc.Arbitrary<T>) => {
    const traverse = F.traverse(ArbitraryApplicative)
    return function go(a: A): fc.Arbitrary<T> {
      return coalg(a).chain(layer => traverse(layer, go).map(T.embed))
    }
  }
