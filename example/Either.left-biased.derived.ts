import * as covariant from "@effect/typeclass/Covariant"
import { dual } from "effect/Function"
import type { TypeLambda } from "effect/HKT"

import type { Left, Either } from "./Either.ts"

interface LeftTypeLambda extends TypeLambda {
  readonly type: Left<this["Target"]>
}

export interface EitherTypeLambda extends TypeLambda {
  readonly type: Either<this["Out1"], this["Target"]>
}

const Left$map: {
  <A, B>(f: (a: A) => B): (self: Left<A>) => Left<B>
  <A, B>(self: Left<A>, f: (a: A) => B): Left<B>
} = dual(
  2,
  <A, B>(self: Left<A>, f: (a: A) => B): Left<B> => {
    return {
      ...self,
      "value": f(self["value"])
    }
  }
)

const Left$imap = covariant.imap<LeftTypeLambda>(Left$map)

const LeftCovariant: covariant.Covariant<LeftTypeLambda> = {
  imap: Left$imap,
  map: Left$map
}

export const map: {
  <A, B>(f: (a: A) => B): <X1>(self: Either<A, X1>) => Either<B, X1>
  <A, X1, B>(self: Either<A, X1>, f: (a: A) => B): Either<B, X1>
} = dual(
  2,
  <A, X1, B>(self: Either<A, X1>, f: (a: A) => B): Either<B, X1> => {
    switch (self["case"]) {
      case 'Left':
        return LeftCovariant.map(self, f)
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
