import * as assert from 'node:assert'
import { describe, it } from 'node:test'
import { Project } from 'ts-morph'

import { type GuessDiscriminatorResult, guessDiscriminator } from '../../src/util/guessDiscriminator.ts'

describe('guessDiscriminator', () => {
  function test(text: string, expected: GuessDiscriminatorResult): void {
    it(text, () => {
      const project = new Project()
      const sourceFile = project.createSourceFile('foo.ts', text)
      const tyAliasDecl = sourceFile.getTypeAliases()[0]
      const actual = guessDiscriminator(tyAliasDecl)
      assert.deepEqual(actual, expected)
    })
  }

  describe('positive cases', () => {
    test('type Foo<A> = { foo: A }', { type: 'unnecessary' })

    test('type Foo<A> = { case: 1, type: "x" } | { case: 2, type: "y" }', {
      type: 'necessary',
      chosen: 'case',
      choices: ['case', 'type']
    })

    test(`type Foo<A> = { x: 1, y: 1 } | { x: 1, y: '1' }`, { type: 'necessary', chosen: 'y', choices: ['y'] })

    test(`type Foo<A> = L<A> | R<A>; type L<A> = { case: 'L' }; type R<A> = { case: 'R' }`, {
      type: 'necessary',
      chosen: 'case',
      choices: ['case']
    })

    test('type Foo<A> = { x: 1, a: string } | { x: 1, b: string }', { type: 'error' })
  })
})
