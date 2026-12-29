// The instances that instance.ts supplies with `// @instance`, written by hand. No directive here.

import type { TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import { make as makeContravariant } from '@markandrus/effect-derive-runtime/typeclass/Contravariant'
import { type Covariant, make as makeCovariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import { make as makeInvariant } from '@markandrus/effect-derive-runtime/typeclass/Invariant'
import { Cell, type Pair, Sink } from './instance.ts'

export interface SinkTypeLambda extends TypeLambda {
  readonly type: Sink<this['Target']>
}

/** Named as a type of instance.ts is, and with the instance as a property. */
export const Sinks = {
  Contravariant: makeContravariant<SinkTypeLambda>((self, f) => new Sink(b => self.put(f(b))))
}

export interface CellTypeLambda extends TypeLambda {
  readonly type: Cell<this['Target']>
}

export const CellInvariant = makeInvariant<CellTypeLambda>((self, to) => new Cell(to(self.value)))

export interface PairFirstTypeLambda extends TypeLambda {
  readonly type: Pair<this['Target'], this['Out1']>
}

export interface PairSecondTypeLambda extends TypeLambda {
  readonly type: Pair<this['Out1'], this['Target']>
}

export const First: Covariant<PairFirstTypeLambda> = makeCovariant<PairFirstTypeLambda>((self, f) => ({
  x: f(self.x),
  y: self.y
}))

export const Second: Covariant<PairSecondTypeLambda> = makeCovariant<PairSecondTypeLambda>((self, f) => ({
  x: self.x,
  y: f(self.y)
}))
