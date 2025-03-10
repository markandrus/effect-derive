import * as assert from 'node:assert'
import { describe, it } from 'node:test'
import { Project, type TypeReferenceNode } from 'ts-morph'

import { type FindHoleIndexResult, findHoleIndex } from '../../src/util/findHoleIndex.ts'

describe('findHoleIndex', () => {
  function getTypeReferenceNode(text: string): TypeReferenceNode {
    const sourceFile = new Project().createSourceFile('foo.ts', text)
    return sourceFile.getVariableDeclarations()[0].getTypeNodeOrThrow() as TypeReferenceNode
  }

  function test(typ: string, expected: FindHoleIndexResult): void {
    it(typ, () => {
      const tyNode = getTypeReferenceNode(`const foo: ${typ} = null as any`)
      const actual = findHoleIndex(tyNode, 'A')
      assert.deepEqual(actual, expected)
    })
  }

  describe('positive cases', () => {
    test('Foo<A>', { type: 'one', holeIndex: 0 })
    test('Foo<A, B>', { type: 'one', holeIndex: 0 })
    test('Foo<B, A>', { type: 'one', holeIndex: 1 })
    test('Foo<C, B, A>', { type: 'one', holeIndex: 2 })

    test('Foo<B, Bar<A>>', { type: 'one', holeIndex: 1 })
    test('Foo<B, Bar<Baz<A>>>', { type: 'one', holeIndex: 1 })

    test('Foo<Array<A>>', { type: 'one', holeIndex: 0 })
    test('Foo<ReadonlyArray<A>>', { type: 'one', holeIndex: 0 })

    test('Foo<A[]>', { type: 'one', holeIndex: 0 })
    test('Foo<readonly A[]>', { type: 'one', holeIndex: 0 })

    // test('Foo<[A, A]>', { type: 'one', holeIndex: 0 })
  })

  describe('negative cases', () => {
    test('Foo', { type: 'none' })
    test('Foo<B>', { type: 'none' })

    test('Foo<A, A>', { type: 'many', holeIndices: [0, 1] })

    it.skip('Either<L, Either<R, L>>', () => {
      const tyNode = getTypeReferenceNode('const either: Either<L, Either<R, L>> = null as any')
      assert.equal(findHoleIndex(tyNode, 'R'), new Error('TODO'))
    })
  })
})
