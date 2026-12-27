import type { TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import { make as makeCovariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import { type Monad, make as makeMonad } from '@markandrus/effect-derive-runtime/typeclass/Monad'
import * as fc from 'fast-check'

export interface ArbitraryTypeLambda extends TypeLambda {
  readonly type: fc.Arbitrary<this['Target']>
}

/** fast-check's `Arbitrary` is a monad: `chain` picks the next generator from a generated value. */
export const ArbitraryMonad: Monad<ArbitraryTypeLambda> = makeMonad<ArbitraryTypeLambda>(
  {
    ...makeCovariant<ArbitraryTypeLambda>((self, f) => self.map(f)),
    of: a => fc.constant(a),
    product: (self, that) => fc.tuple(self, that)
  },
  (self, f) => self.chain(f)
)
