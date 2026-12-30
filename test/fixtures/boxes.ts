// Hand-written instances for the classes and types in instance.ts. The `// @instance` directives in instance.ts
// refer to the exports of this file. This file has no directive, so it has no generated file.

import type { Kind, TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import type { Applicative } from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import { make as makeContravariant } from '@markandrus/effect-derive-runtime/typeclass/Contravariant'
import { type Covariant, make as makeCovariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import { type Foldable, make as makeFoldable } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import { make as makeInvariant } from '@markandrus/effect-derive-runtime/typeclass/Invariant'
import { make as makeTraversable, type Traversable } from '@markandrus/effect-derive-runtime/typeclass/Traversable'
import * as O from 'effect/Option'
import { type Bag, Cell, type Pair, Sink } from './instance.ts'

/**
 * Covariant, Foldable and Traversable instances for Effect's `Option` in one object, so that a single `@instance`
 * directive can name it.
 */
export const OptionInstance: Covariant<O.OptionTypeLambda> &
  Foldable<O.OptionTypeLambda> &
  Traversable<O.OptionTypeLambda> = {
  ...makeCovariant<O.OptionTypeLambda>((self, f) => (O.isSome(self) ? O.some(f(self.value)) : O.none())),
  ...makeFoldable<O.OptionTypeLambda>((self, b, f) => (O.isSome(self) ? f(b, self.value) : b)),
  ...makeTraversable<O.OptionTypeLambda>(
    <F extends TypeLambda>(F: Applicative<F>) =>
      <A, R, E, O_, B>(self: O.Option<A>, f: (a: A) => Kind<F, R, O_, E, B>): Kind<F, R, O_, E, O.Option<B>> =>
        O.isSome(self) ? F.map(f(self.value), (b): O.Option<B> => O.some(b)) : F.of<O.Option<B>, R, O_, E>(O.none())
  )
}

export interface BagTypeLambda extends TypeLambda {
  readonly type: Bag<this['Target']>
}

export const BagFoldable: Foldable<BagTypeLambda> = makeFoldable<BagTypeLambda>((self, b, f) => self.items.reduce(f, b))

export interface SinkTypeLambda extends TypeLambda {
  readonly type: Sink<this['Target']>
}

/**
 * This object has the same name as the type `Sinks` in instance.ts. The instance is one of its properties, so the
 * directive refers to it with a dotted path: `"./boxes.ts#Sinks.Contravariant"`.
 */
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
