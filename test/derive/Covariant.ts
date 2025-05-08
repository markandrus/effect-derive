import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import { Project, type TypeAliasDeclaration } from 'ts-morph'

import { expandTypeAliasDeclaration } from '../../lib/util/expandTypeAliasDeclaration.js'
import deriveCovariant, { buildMapFunction } from '../../src/derive/Covariant.ts'
import type { Registries } from '../../src/util/Registry.ts'

const inFile = 'foo.ts'
const forType = 'Foo'

const registries: Pick<Registries, 'covariant' | 'typeLambda'> = {
  covariant: new Map(),
  typeLambda: new Map()
}

function createTypeAliasDeclaration(decl: string): TypeAliasDeclaration {
  return new Project().createSourceFile(inFile, decl).getTypeAliases()[0]
}

describe('Covariant', () => {
  describe('deriveCovariant', () => {
    describe('positive cases', () => {
      test('expansion works', () => {
        const tyAliasDecl = createTypeAliasDeclaration(`\
type Foo<L, R>
  = Left<L>
  | Right<R>

type Left<A> = { case: 'Left', value: A }
type Right<B> = { case: 'Right', value: Foo<undefined, B> }
`)

        const tyAliasDecls = expandTypeAliasDeclaration(tyAliasDecl, 1)
        tyAliasDecls.delete(tyAliasDecl)

        const registries: Pick<Registries, 'covariant' | 'typeLambda'> = {
          covariant: new Map(),
          typeLambda: new Map()
        }

        for (const [tyAliasDecl, holeIndex] of tyAliasDecls) {
          const name = tyAliasDecl.getName()
          registries.covariant.set(name, [holeIndex, `${name}Covariant.map`])
        }

        const actual = deriveCovariant(inFile, forType, 1, 'case', registries, tyAliasDecl)
        assert.equal(
          actual.toString(),
          `\
import * as covariant from "@effect/typeclass/Covariant"
import { dual } from "effect/Function"
import type { TypeLambda } from "effect/HKT"

import type { Foo } from "foo.ts"

export interface FooTypeLambda extends TypeLambda {
  readonly type: Foo<this["Out1"], this["Target"]>
}

export const map: {
  <A, B>(f: (a: A) => B): <X0>(self: Foo<X0, A>) => Foo<X0, B>
  <X0, A, B>(self: Foo<X0, A>, f: (a: A) => B): Foo<X0, B>
} = dual(
  2,
  <X0, A, B>(self: Foo<X0, A>, f: (a: A) => B): Foo<X0, B> => {
    switch (self["case"]) {
      case "Left":
        return self
      case "Right":
        return { ...self, "value": map(self["value"], f) }
      default:
        throw new Error(\`Unknown tag "\${self["case"]}"\`)
    }
  }
)

const imap = covariant.imap<FooTypeLambda>(map)

export const Covariant: covariant.Covariant<FooTypeLambda> = {
  imap,
  map
}
`
        )
      })
    })

    describe('negative cases', () => {
      test('Foo', () => {
        assert.throws(
          () =>
            deriveCovariant(
              inFile,
              forType,
              0,
              undefined,
              registries,
              createTypeAliasDeclaration(`type ${forType} = number`)
            ),
          new Error('At least one type parameter is required to derive Covariant')
        )
      })

      test('Foo<D, C, B, A>', () => {
        assert.throws(
          () =>
            deriveCovariant(
              inFile,
              forType,
              0,
              undefined,
              registries,
              createTypeAliasDeclaration(`type ${forType}<D, C, B, A> = A`)
            ),
          new Error(
            "At most 3 type parameters are supported when deriving Covariant, due to limitations in effect's HKT encoding"
          )
        )
      })
    })
  })

  describe('buildMapFunction', () => {
    test('[]', () => {
      const memberName = 'a'
      const mapFunctions: string[] = []

      const expected = 'f(self["a"])'
      const actual = buildMapFunction(memberName, mapFunctions)

      assert.equal(actual, expected)
    })

    test('["g"]', () => {
      const memberName = 'a'
      const mapFunctions = ['g']

      const expected = 'g(self["a"], f)'
      const actual = buildMapFunction(memberName, mapFunctions)

      assert.equal(actual, expected)
    })

    test('["h", "g"]', () => {
      const memberName = 'a'
      const mapFunctions = ['h', 'g']

      const expected = 'h(self["a"], _ => g(_, f))'
      const actual = buildMapFunction(memberName, mapFunctions)

      assert.equal(actual, expected)
    })

    test('["i", "g", "h"]', () => {
      const memberName = 'a'
      const mapFunctions = ['i', 'g', 'h']

      const expected = 'i(self["a"], _ => g(_, _ => h(_, f)))'
      const actual = buildMapFunction(memberName, mapFunctions)

      assert.equal(actual, expected)
    })
  })
})
