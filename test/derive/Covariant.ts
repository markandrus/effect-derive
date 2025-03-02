import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import { Project, type TypeAliasDeclaration } from 'ts-morph'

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
    describe('positive cases', () => {})

    describe('negative cases', () => {
      test('Foo', () => {
        assert.throws(
          () =>
            deriveCovariant(
              inFile,
              forType,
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
      const mapFunctions = []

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
