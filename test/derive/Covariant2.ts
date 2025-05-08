import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import { Project, type TypeAliasDeclaration } from 'ts-morph'

import deriveCovariant from '../../src/derive/Covariant2.ts'
import type { Registries } from '../../src/util/Registry.ts'
import { toSumsOfProducts } from '../../src/util/toSumsOfProducts.ts'

const inFile = 'foo.ts'

function createTypeAliasDeclaration(decl: string): TypeAliasDeclaration {
  return new Project().createSourceFile(inFile, decl).getTypeAliases()[0]
}

describe('Covariant2', () => {
  describe('deriveCovariant', () => {
    describe('positive cases', () => {
      test('expansion works', () => {
        const tyAliasDecl = createTypeAliasDeclaration(`\
type Foo<L, R>
  = Left<L>
  | Right<R>

type Left<A> = { case: 'Left', value: A }
type Right<B> = { case: 'Right', value: Foo<never, B> }
`)

        const sumsOfProducts = toSumsOfProducts(tyAliasDecl, 1)

        const registries: Pick<Registries, 'covariant' | 'typeLambda'> = {
          covariant: new Map(),
          typeLambda: new Map()
        }

        const actual = deriveCovariant('foo.derived.ts', registries, sumsOfProducts, tyAliasDecl)
        assert.equal(
          actual.toString(),
          `\
import * as covariant from "@effect/typeclass/Covariant"
import { dual } from "effect/Function"
import type { TypeLambda } from "effect/HKT"

import type { Right, Foo } from "./foo.ts"

interface RightTypeLambda extends TypeLambda {
  readonly type: Right<this["Target"]>
}

export interface FooTypeLambda extends TypeLambda {
  readonly type: Foo<this["Out1"], this["Target"]>
}

const Right$map: {
  <A, B>(f: (a: A) => B): (self: Right<A>) => Right<B>
  <A, B>(self: Right<A>, f: (a: A) => B): Right<B>
} = dual(
  2,
  <A, B>(self: Right<A>, f: (a: A) => B): Right<B> => {
    return {
      ...self,
      "value": Covariant.map(self["value"], f)
    }
  }
)

const Right$imap = covariant.imap<RightTypeLambda>(Right$map)

const RightCovariant: covariant.Covariant<RightTypeLambda> = {
  imap: Right$imap,
  map: Right$map
}

export const map: {
  <A, B>(f: (a: A) => B): <X0>(self: Foo<X0, A>) => Foo<X0, B>
  <X0, A, B>(self: Foo<X0, A>, f: (a: A) => B): Foo<X0, B>
} = dual(
  2,
  <X0, A, B>(self: Foo<X0, A>, f: (a: A) => B): Foo<X0, B> => {
    switch (self["case"]) {
      case 'Right':
        return RightCovariant.map(self, f)
      default:
        return self
    }
  }
)

export const imap = covariant.imap<FooTypeLambda>(map)

export const Covariant: covariant.Covariant<FooTypeLambda> = {
  imap,
  map
}
`
        )
      })
    })
  })
})
