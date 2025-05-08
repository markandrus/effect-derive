import * as covariant from "@effect/typeclass/Covariant"
import { dual } from "effect/Function"
import type { TypeLambda } from "effect/HKT"

import type { Right, Either } from "./Either.ts"

interface RightTypeLambda extends TypeLambda {
  readonly type: Right<this["Target"]>
}

export interface EitherTypeLambda extends TypeLambda {
  readonly type: Either<this["Out1"], this["Target"]>
}

const Right$map: {
  <A, B>(f: (a: A) => B): (self: Right<A>) => Right<B>
  <A, B>(self: Right<A>, f: (a: A) => B): Right<B>
} = dual(
  2,
  <A, B>(self: Right<A>, f: (a: A) => B): Right<B> => {
    return {
      ...self,
      "value": f(self["value"])
    }
  }
)

const Right$imap = covariant.imap<RightTypeLambda>(Right$map)

const RightCovariant: covariant.Covariant<RightTypeLambda> = {
  imap: Right$imap,
  map: Right$map
}

export const map: {
  <A, B>(f: (a: A) => B): <X0>(self: Either<X0, A>) => Either<X0, B>
  <X0, A, B>(self: Either<X0, A>, f: (a: A) => B): Either<X0, B>
} = dual(
  2,
  <X0, A, B>(self: Either<X0, A>, f: (a: A) => B): Either<X0, B> => {
    switch (self["case"]) {
      case 'Right':
        return RightCovariant.map(self, f)
      default:
        return self
    }
  }
)

export const imap = covariant.imap<EitherTypeLambda>(map)

export const Covariant: covariant.Covariant<EitherTypeLambda> = {
  imap,
  map
}
