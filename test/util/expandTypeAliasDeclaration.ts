import * as assert from 'node:assert'
import { describe, it } from 'node:test'
import { Project } from 'ts-morph'

import { expandTypeAliasDeclaration } from '../../src/util/expandTypeAliasDeclaration.ts'

describe('expandTypeAliasDeclaration', () => {
  function test(name: string, text: string, expected: Array<[string, number]> | Error): void {
    it(name, () => {
      const project = new Project()
      const sourceFile = project.createSourceFile('foo.ts', text)
      const tyNode = sourceFile.getTypeAliases()[0]

      if (expected instanceof Error) {
        assert.throws(() => expandTypeAliasDeclaration(tyNode, 0), expected)
        return
      }

      const expanded = expandTypeAliasDeclaration(tyNode, 0)
      const actual = [...expanded].map(([tyAliasDecl, holeIndex]) => [tyAliasDecl.getName(), holeIndex]).slice(1)
      assert.deepEqual(actual, expected)
    })
  }

  describe('positive cases', () => {
    test(
      'Foo -> []',
      `\
type Foo<A> = { foo: A }
`,
      []
    )

    test(
      'Foo -> []',
      `\
type Foo<A>
  = { foo: A }
  | { bar: Bar<number> }

type Bar<B> = { bar: B }
`,
      []
    )

    test(
      'Foo -> [Bar]',
      `\
type Foo<A>  
  = { foo: Foo<A> }
  | { bar: Bar<A> }

type Bar<B> = { bar: B }
`,
      [['Bar', 0]]
    )

    test(
      'Foo -> [Bar, Baz, Qux]',
      `\
type Foo<A> = { foo: Bar<Baz<Qux<A>>> } 
type Bar<B> = { bar: B }
type Baz<C> = { baz: C }
type Qux<D> = { qux: D }
`,
      [
        ['Bar', 0],
        ['Baz', 0],
        ['Qux', 0]
      ]
    )
  })

  describe('negative cases', () => {
    test(
      'Foo -> [Bar, Baz, Qux]',
      `\
type Foo<A, B> = { ab: Foo<A, B> } | { ba: Foo<B, A> }
`,
      new Error('Hole appears at index 0 and 1 for type Foo')
    )
  })
})
