import * as covariant from "@effect/typeclass/Covariant"
import { dual } from "effect/Function"
import { type TypeLambda } from "effect/HKT"

import { type Pure, type Roll, type Expanded } from "./Expanded.ts"

interface PureTypeLambda extends TypeLambda {
  readonly type: Pure<this["Target"]>
}

const Puremap: {
  <A, B>(f: (a: A) => B): (self: Pure<A>) => Pure<B>
  <A, B>(self: Pure<A>, f: (a: A) => B): Pure<B>
} = dual(
  2,
  <A, B>(self: Pure<A>, f: (a: A) => B): Pure<B> => {
    return { ...self, "value": f(self["value"]) }
  }
)

const Pureimap = covariant.imap<PureTypeLambda>(Puremap)

const PureCovariant: covariant.Covariant<PureTypeLambda> = {
  imap: Pureimap,
  map: Puremap
}

interface RollTypeLambda extends TypeLambda {
  readonly type: Roll<this["Target"]>
}

const Rollmap: {
  <A, B>(f: (a: A) => B): (self: Roll<A>) => Roll<B>
  <A, B>(self: Roll<A>, f: (a: A) => B): Roll<B>
} = dual(
  2,
  <A, B>(self: Roll<A>, f: (a: A) => B): Roll<B> => {
    return { ...self, "value": map(self["value"], f) }
  }
)

const Rollimap = covariant.imap<RollTypeLambda>(Rollmap)

const RollCovariant: covariant.Covariant<RollTypeLambda> = {
  imap: Rollimap,
  map: Rollmap
}

export interface ExpandedTypeLambda extends TypeLambda {
  readonly type: Expanded<this["Target"]>
}

export const map: {
  <A, B>(f: (a: A) => B): (self: Expanded<A>) => Expanded<B>
  <A, B>(self: Expanded<A>, f: (a: A) => B): Expanded<B>
} = dual(
  2,
  <A, B>(self: Expanded<A>, f: (a: A) => B): Expanded<B> => {
    switch (self["case"]) {
      case "pure":
        return { ...self, "pure": PureCovariant.map(self["pure"], f) }
      case "roll":
        return { ...self, "roll": RollCovariant.map(self["roll"], f) }
      default:
        throw new Error(`Unknown tag "${self["case"]}"`)
    }
  }
)

const imap = covariant.imap<ExpandedTypeLambda>(map)

export const Covariant: covariant.Covariant<ExpandedTypeLambda> = {
  imap,
  map
}
