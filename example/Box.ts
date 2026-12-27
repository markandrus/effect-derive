import type { Kind, TypeLambda } from '@markandrus/effect-derive-runtime/HKT'

import type { Applicative } from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import { type Covariant, make as makeCovariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import { type Foldable, make as makeFoldable } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import { type Traversable, make as makeTraversable } from '@markandrus/effect-derive-runtime/typeclass/Traversable'

/** A class, which the deriver cannot see inside; its instances are written by hand below. */
export class Box<A> {
  readonly value: A

  constructor(value: A) {
    this.value = value
  }
}

export interface BoxTypeLambda extends TypeLambda {
  readonly type: Box<this['Target']>
}

export const BoxCovariant: Covariant<BoxTypeLambda> = makeCovariant<BoxTypeLambda>(
  (self, f) => new Box(f(self.value))
)

export const BoxFoldable: Foldable<BoxTypeLambda> = makeFoldable<BoxTypeLambda>((self, b, f) => f(b, self.value))

export const BoxTraversable: Traversable<BoxTypeLambda> = makeTraversable<BoxTypeLambda>(
  <F extends TypeLambda>(F: Applicative<F>) =>
    <A, R, O, E, B>(self: Box<A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, Box<B>> =>
      F.map(f(self.value), b => new Box(b))
)

// @derive Covariant, Foldable, Traversable
// @instance Covariant Box from "./Box.ts#BoxCovariant"
// @instance Foldable Box from "./Box.ts#BoxFoldable"
// @instance Traversable Box from "./Box.ts#BoxTraversable"
export type Crate<A> = { boxes: ReadonlyArray<Box<A>>; spare: Box<A> | null }
