import * as covariant from "@effect/typeclass/Covariant"
import { dual } from "effect/Function"
import type { TypeLambda } from "effect/HKT"

import type { Expanded, Pure, Roll } from "./Expanded.ts"

export interface ExpandedTypeLambda extends TypeLambda {
  readonly type: Expanded<this["Target"]>
}

interface PureTypeLambda extends TypeLambda {
  readonly type: Pure<this["Target"]>
}

interface RollTypeLambda extends TypeLambda {
  readonly type: Roll<this["Target"]>
}

export const map: {
  <A, B>(f: (a: A) => B): (self: Expanded<A>) => Expanded<B>
  <A, B>(self: Expanded<A>, f: (a: A) => B): Expanded<B>
} = dual(
  2,
  <A, B>(self: Expanded<A>, f: (a: A) => B): Expanded<B> => {
    switch (self["case"]) {
      case 'pure':
        return {
          ...self,
          "pure": PureCovariant.map(self["pure"], f)
        }
      case 'roll':
        return {
          ...self,
          "roll": RollCovariant.map(self["roll"], f)
        }
      default:
        return self
    }
  }
)

export const imap = covariant.imap<ExpandedTypeLambda>(map)

export const Covariant: covariant.Covariant<ExpandedTypeLambda> = {
  imap,
  map
}

const Pure$map: {
  <A, B>(f: (a: A) => B): (self: Pure<A>) => Pure<B>
  <A, B>(self: Pure<A>, f: (a: A) => B): Pure<B>
} = dual(
  2,
  <A, B>(self: Pure<A>, f: (a: A) => B): Pure<B> => {
    return {
      ...self,
      "value": f(self["value"])
    }
  }
)

const Pure$imap = covariant.imap<PureTypeLambda>(Pure$map)

const PureCovariant: covariant.Covariant<PureTypeLambda> = {
  imap: Pure$imap,
  map: Pure$map
}

const Roll$map: {
  <A, B>(f: (a: A) => B): (self: Roll<A>) => Roll<B>
  <A, B>(self: Roll<A>, f: (a: A) => B): Roll<B>
} = dual(
  2,
  <A, B>(self: Roll<A>, f: (a: A) => B): Roll<B> => {
    return {
      ...self,
      "value": Covariant.map(self["value"], f)
    }
  }
)

const Roll$imap = covariant.imap<RollTypeLambda>(Roll$map)

const RollCovariant: covariant.Covariant<RollTypeLambda> = {
  imap: Roll$imap,
  map: Roll$map
}
