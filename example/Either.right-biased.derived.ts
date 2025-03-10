import * as covariant from "@effect/typeclass/Covariant"
import { dual } from "effect/Function"
import { type TypeLambda } from "effect/HKT"

import { type Right, type Either } from "./Either.ts"

interface RightTypeLambda extends TypeLambda {
  readonly type: Right<this["Target"]>
}

const Rightmap: {
  <A, B>(f: (a: A) => B): (self: Right<A>) => Right<B>
  <A, B>(self: Right<A>, f: (a: A) => B): Right<B>
} = dual(
  2,
  <A, B>(self: Right<A>, f: (a: A) => B): Right<B> => {
    return { ...self, "value": f(self["value"]) }
  }
)

const Rightimap = covariant.imap<RightTypeLambda>(Rightmap)

const RightCovariant: covariant.Covariant<RightTypeLambda> = {
  imap: Rightimap,
  map: Rightmap
}

export interface EitherTypeLambda extends TypeLambda {
  readonly type: Either<this["Out1"], this["Target"]>
}

export const map: {
  <A, B>(f: (a: A) => B): <X0>(self: Either<X0, A>) => Either<X0, B>
  <X0, A, B>(self: Either<X0, A>, f: (a: A) => B): Either<X0, B>
} = dual(
  2,
  <X0, A, B>(self: Either<X0, A>, f: (a: A) => B): Either<X0, B> => {
    switch (self["case"]) {
      case "Left":
        return self
      case "Right":
        return { ...self, "value": f(self["value"]) }
      default:
        throw new Error(`Unknown tag "${self["case"]}"`)
    }
  }
)

const imap = covariant.imap<EitherTypeLambda>(map)

export const Covariant: covariant.Covariant<EitherTypeLambda> = {
  imap,
  map
}
