import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import { Project, type TypeAliasDeclaration } from 'ts-morph'

import deriveTypeLambda from '../../src/derive/TypeLambda.ts'

const inFile = 'foo.ts'
const forType = 'Foo'

function createTypeAliasDeclaration(decl: string): TypeAliasDeclaration {
  return new Project().createSourceFile(inFile, decl).getTypeAliases()[0]
}

describe('TypeLambda', () => {
  describe('deriveTypeLambda', () => {
    describe('positive cases', () => {
      test(forType, () => {
        const actual = deriveTypeLambda(
          inFile,
          forType,
          0,
          new Map(),
          createTypeAliasDeclaration(`type ${forType} = number`)
        ).toString()

        assert.equal(
          actual,
          `\
import type { TypeLambda } from "effect/HKT"

import type { ${forType} } from "${inFile}"

export interface ${forType}TypeLambda extends TypeLambda {
  readonly type: ${forType}
}
`
        )
      })

      test(`${forType}<A>`, () => {
        const actual = deriveTypeLambda(
          inFile,
          forType,
          0,
          new Map(),
          createTypeAliasDeclaration(`type ${forType}<A> = A`)
        ).toString()

        assert.equal(
          actual,
          `\
import type { TypeLambda } from "effect/HKT"

import type { ${forType} } from "${inFile}"

export interface ${forType}TypeLambda extends TypeLambda {
  readonly type: ${forType}<this["Target"]>
}
`
        )
      })

      test(`${forType}<B, A>`, () => {
        const actual = deriveTypeLambda(
          inFile,
          forType,
          0,
          new Map(),
          createTypeAliasDeclaration(`type ${forType}<B, A> = A`)
        ).toString()

        assert.equal(
          actual,
          `\
import type { TypeLambda } from "effect/HKT"

import type { ${forType} } from "${inFile}"

export interface ${forType}TypeLambda extends TypeLambda {
  readonly type: ${forType}<this["Out1"], this["Target"]>
}
`
        )
      })

      test(`${forType}<C, B, A>`, () => {
        const actual = deriveTypeLambda(
          inFile,
          forType,
          0,
          new Map(),
          createTypeAliasDeclaration(`type ${forType}<C, B, A> = A`)
        ).toString()

        assert.equal(
          actual,
          `\
import type { TypeLambda } from "effect/HKT"

import type { ${forType} } from "${inFile}"

export interface ${forType}TypeLambda extends TypeLambda {
  readonly type: ${forType}<this["Out2"], this["Out1"], this["Target"]>
}
`
        )
      })
    })

    describe('negative cases', () => {
      test(`${forType}<D, C, B, A>`, () => {
        assert.throws(
          () =>
            deriveTypeLambda(
              inFile,
              forType,
              0,
              new Map(),
              createTypeAliasDeclaration(`type ${forType}<D, C, B, A> = A`)
            ),
          new Error(
            "At most 3 type parameters are supported when deriving TypeLambda, due to limitations in effect's HKT encoding"
          )
        )
      })
    })
  })
})
