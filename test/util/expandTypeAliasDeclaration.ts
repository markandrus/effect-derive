import * as assert from 'node:assert'
import { describe, it, test } from 'node:test'
import { Project, type TypeReferenceNode } from 'ts-morph'

import { expandTypeAliasDeclaration, findHoleIndex } from '../../src/util/expandTypeAliasDeclaration.ts'

describe('expandTypeAliasDeclaration', () => {
  function test(name: string, text: string, expected: string[]): void {
    it(name, () => {
      const project = new Project()
      const sourceFile = project.createSourceFile('foo.ts', text)
      const tyNode = sourceFile.getTypeAliases()[0]
      const expanded = expandTypeAliasDeclaration(tyNode, 0)
      const actual = [...expanded].map(_ => _.getName()).slice(1)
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
      ['Bar']
    )

    test(
      'Foo -> [Bar, Baz, Qux]',
      `\
type Foo<A> = { foo: Bar<Baz<Qux<A>>> } 
type Bar<B> = { bar: B }
type Baz<C> = { baz: C }
type Qux<D> = { qux: D }
`,
      ['Bar', 'Baz', 'Qux']
    )
  })
})

describe('findHoleIndex', () => {
  function getTypeReferenceNode(text: string): TypeReferenceNode {
    const sourceFile = new Project().createSourceFile('foo.ts', text)
    return sourceFile.getVariableDeclarations()[0].getTypeNodeOrThrow() as TypeReferenceNode
  }

  function test(typ: string, expected: number): void {
    it(typ, () => {
      const tyNode = getTypeReferenceNode(`const foo: ${typ} = null as any`)
      const actual = findHoleIndex(tyNode, 'A')
      assert.equal(actual, expected)
    })
  }

  describe('positive cases', () => {
    test('Foo<A>', 0)
    test('Foo<A, B>', 0)
    test('Foo<B, A>', 1)
    test('Foo<C, B, A>', 2)

    test('Foo<B, Bar<A>>', 1)
    test('Foo<B, Bar<Baz<A>>>', 1)

    test('Foo<Array<A>>', 0)
    test('Foo<ReadonlyArray<A>>', 0)

    test('Foo<A[]>', 0)
    test('Foo<readonly A[]>', 0)

    // test('Foo<[A, A]>', 0)
  })

  describe('negative cases', () => {
    test('Foo', -1)
    test('Foo<B>', -1)

    it('Foo<A, A>', () => {
      const tyNode = getTypeReferenceNode('const foo: Foo<A, A> = null as any')
      assert.throws(() => findHoleIndex(tyNode, 'A'), new Error('Type parameter appears too many times in Foo<A, A>'))
    })

    it.skip('Either<L, Either<R, L>>', () => {
      const tyNode = getTypeReferenceNode('const either: Either<L, Either<R, L>> = null as any')
      assert.throws(() => findHoleIndex(tyNode, 'R'), new Error('TODO'))
    })
  })
})
