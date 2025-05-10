import * as assert from 'node:assert'
import { describe, it } from 'node:test'
import { Project } from 'ts-morph'

import { toSumsOfProducts } from '../../src/util/toSumsOfProducts.ts'

describe('toSumsOfProducts', () => {
  function test(text: string, expected: string): void {
    it(text, () => {
      const sourceFile = new Project().createSourceFile('test.ts', text)
      const tyAliasDecl = sourceFile.getTypeAliases()[0]
      const sumsOfProducts = toSumsOfProducts(tyAliasDecl, 0, new Set(['Array', 'ReadonlyArray']))

      let actual = ''
      for (const [decl, sumOfProducts] of sumsOfProducts) {
        if (actual !== '') {
          actual += '\n'
        }

        actual += `- name: ${decl.getType().getText()}\n`
        actual += `  hole: ${sumOfProducts.holeIndex}\n`

        if (Array.isArray(sumOfProducts.objects)) {
          const [discriminator, tyNodes] = sumOfProducts.objects
          actual += `  discriminator: ${discriminator}\n`
          actual += '  products:\n'
          for (const [value, tyNodeWithCompositions] of tyNodes) {
            if (tyNodeWithCompositions.kind === 'TypeLiteral') {
              actual += `  - type: ${tyNodeWithCompositions.tyNode.getText()}\n`
              actual += `    value: ${value}\n`
              if (tyNodeWithCompositions.compositions.size > 0) {
                actual += '    compositions:\n'
                for (const [property, types] of tyNodeWithCompositions.compositions) {
                  actual += `    - property: ${property}\n`
                  actual += `      types: [${types.join(', ')}]\n`
                }
              }
            } else {
              actual += `  - type: ${tyNodeWithCompositions.tyNode.getText()}\n`
              actual += `    value: ${value}\n`
              if (tyNodeWithCompositions.compositions != null) {
                actual += `    composition: [${tyNodeWithCompositions.compositions.join(', ')}]\n`
              }
            }
          }
        } else {
          actual += `  type: ${sumOfProducts.objects.tyNode.getText()}\n`
          if (sumOfProducts.objects.kind === 'TypeLiteral') {
            if (sumOfProducts.objects.compositions.size > 0) {
              actual += '  compositions:\n'
              for (const [property, types] of sumOfProducts.objects.compositions) {
                actual += `  - property: ${property}\n`
                actual += `    types: [${types.join(', ')}]\n`
              }
            }
          } else {
            if (sumOfProducts.objects.compositions != null) {
              actual += `  composition: [${sumOfProducts.objects.compositions.join(', ')}]\n`
            }
          }
        }
      }

      assert.deepEqual(actual, expected)
    })
  }

  describe('positive cases', () => {
    test(
      `\
type Foo<A> = { foo: Bar<A> }
type Bar<B> = { bar: Foo<B> }
`,
      `\
- name: Foo<A>
  hole: 0
  type: { foo: Bar<A> }
  compositions:
  - property: foo
    types: [Bar]

- name: Bar<B>
  hole: 0
  type: { bar: Foo<B> }
  compositions:
  - property: bar
    types: [Foo]
`
    )

    test(
      `\
type Foo<A>
  = { case: "foo", foo: A }
  | Bar<Quux<number, A>>

type Bar<B>
  = { case: "bar", bar: Foo<Qux<B>> }
  | { case: "baz", baz: B }

type Qux<C>
  = { qux: 1, foo: Foo<C> }
  | { qux: 2, bar: Bar<C> }
  | { qux: 3, quux: Quux<string, C> }

type Quux<E, D>
  = { quux: D }
`,
      `\
- name: Bar<B>
  hole: 0
  discriminator: case
  products:
  - type: { case: "bar", bar: Foo<Qux<B>> }
    value: "bar"
    compositions:
    - property: bar
      types: [Foo, Qux]
  - type: { case: "baz", baz: B }
    value: "baz"
    compositions:
    - property: baz
      types: []

- name: Quux<E, D>
  hole: 1
  type: { quux: D }
  compositions:
  - property: quux
    types: []

- name: Foo<A>
  hole: 0
  discriminator: case
  products:
  - type: { case: "foo", foo: A }
    value: "foo"
    compositions:
    - property: foo
      types: []
  - type: Bar<Quux<number, A>>
    value: "bar"
    composition: [Bar, Quux]
  - type: Bar<Quux<number, A>>
    value: "baz"
    composition: [Bar, Quux]

- name: Qux<C>
  hole: 0
  discriminator: qux
  products:
  - type: { qux: 1, foo: Foo<C> }
    value: 1
    compositions:
    - property: foo
      types: [Foo]
  - type: { qux: 2, bar: Bar<C> }
    value: 2
    compositions:
    - property: bar
      types: [Bar]
  - type: { qux: 3, quux: Quux<string, C> }
    value: 3
    compositions:
    - property: quux
      types: [Quux]
`
    )

    test(
      `\
type Foo<A> = Bar<Baz<A>> | Baz<A>

type Bar<B> = { case: 'bar', bar: B }

type Baz<C> = { case: 'baz', baz: C }
`,
      `\
- name: Bar<B>
  hole: 0
  type: { case: 'bar', bar: B }
  compositions:
  - property: bar
    types: []

- name: Baz<C>
  hole: 0
  type: { case: 'baz', baz: C }
  compositions:
  - property: baz
    types: []

- name: Foo<A>
  hole: 0
  discriminator: case
  products:
  - type: Bar<Baz<A>>
    value: 'bar'
    composition: [Bar, Baz]
  - type: Baz<A>
    value: 'baz'
    composition: [Baz]
`
    )

    test(
      `\
type Foo<A> = Bar<Baz<A>>

type Bar<B> = { case: 'bar', bar: B }

type Baz<C> = { case: 'baz', baz: C }
`,
      `\
- name: Bar<B>
  hole: 0
  type: { case: 'bar', bar: B }
  compositions:
  - property: bar
    types: []

- name: Baz<C>
  hole: 0
  type: { case: 'baz', baz: C }
  compositions:
  - property: baz
    types: []

- name: Foo<A>
  hole: 0
  type: Bar<Baz<A>>
  composition: [Bar, Baz]
`
    )

    test(
      `\
type Foo<A> = Bar<A>

type Bar<B> = { case: 'bar', bar: B }
`,
      `\
- name: Bar<B>
  hole: 0
  type: { case: 'bar', bar: B }
  compositions:
  - property: bar
    types: []

- name: Foo<A>
  hole: 0
  type: Bar<A>
  composition: [Bar]
`
    )

    test(
      `\
type Foo<A> = Bar<Baz<A>>

type Bar<B> = { case: 'bar', bar: B }

type Baz<C> = { case: 'baz', baz: C }
`,
      `\
- name: Bar<B>
  hole: 0
  type: { case: 'bar', bar: B }
  compositions:
  - property: bar
    types: []

- name: Baz<C>
  hole: 0
  type: { case: 'baz', baz: C }
  compositions:
  - property: baz
    types: []

- name: Foo<A>
  hole: 0
  type: Bar<Baz<A>>
  composition: [Bar, Baz]
`
    )

    test(
      `\
type Foo<A> = Array<Bar<A>>

type Bar<B> = { bar: B }
`,
      `\
- name: Bar<B>
  hole: 0
  type: { bar: B }
  compositions:
  - property: bar
    types: []

- name: Foo<A>
  hole: 0
  type: Array<Bar<A>>
  composition: [Array, Bar]
`
    )

    test(
      `\
type Foo<A> = Bar<A>[]

type Bar<B> = { bar: B }
`,
      `\
- name: Bar<B>
  hole: 0
  type: { bar: B }
  compositions:
  - property: bar
    types: []

- name: Foo<A>
  hole: 0
  type: Array<Bar<A>>
  composition: [Array, Bar]
`
    )

    test(
      `\
type Foo<A> = readonly Bar<A>[]

type Bar<B> = { bar: B }
`,
      `\
- name: Bar<B>
  hole: 0
  type: { bar: B }
  compositions:
  - property: bar
    types: []

- name: Foo<A>
  hole: 0
  type: ReadonlyArray<Bar<A>>
  composition: [ReadonlyArray, Bar]
`
    )

    test(
      `\
type Foo<A> = { foo: ReadonlyArray<Bar<A>> }

type Bar<B> = { bar: B }
`,
      `\
- name: Foo<A>
  hole: 0
  type: { foo: ReadonlyArray<Bar<A>> }
  compositions:
  - property: foo
    types: [ReadonlyArray, Bar]

- name: Bar<B>
  hole: 0
  type: { bar: B }
  compositions:
  - property: bar
    types: []
`
    )

    test(
      `\
type Foo<A> = { foo: readonly Bar<A>[] }

type Bar<B> = { bar: B }
`,
      `\
- name: Foo<A>
  hole: 0
  type: { foo: ReadonlyArray<Bar<A>> }
  compositions:
  - property: foo
    types: [ReadonlyArray, Bar]

- name: Bar<B>
  hole: 0
  type: { bar: B }
  compositions:
  - property: bar
    types: []
`
    )

    test(
      `\
type Foo<A> = { foo: Bar<Array<Foo<Array<A>>>> }

type Bar<B> = { bar: B }
`,
      `\
- name: Foo<A>
  hole: 0
  type: { foo: Bar<Array<Foo<Array<A>>>> }
  compositions:
  - property: foo
    types: [Bar, Array, Foo, Array]

- name: Bar<B>
  hole: 0
  type: { bar: B }
  compositions:
  - property: bar
    types: []
`
    )

    test(
      `\
type Foo<A, B>
  = L<B>
  | R<A>

type L<X> = { case: 'L', value: X }
type R<Y> = { case: 'R', value: Foo<Y, never> }
`,
      `\
- name: R<Y>
  hole: 0
  type: { case: 'R', value: Foo<Y, never> }
  compositions:
  - property: value
    types: [Foo]

- name: Foo<A, B>
  hole: 0
  discriminator: case
  products:
  - type: R<A>
    value: 'R'
    composition: [R]
`
    )

    test(
      `\
type Foo<A> = {}
`,
      `\
- name: Foo<A>
  hole: 0
  type: {}
`
    )
  })
})
