import * as assert from 'node:assert'
import { describe, it } from 'node:test'
import { Project } from 'ts-morph'

import { toSumsOfProducts } from '../../src/util/toSumsOfProducts.ts'

describe('toSumsOfProducts', () => {
  function test(text: string, expected: string): void {
    it(text, () => {
      const sourceFile = new Project().createSourceFile('test.ts', text)
      const tyAliasDecl = sourceFile.getTypeAliases()[0]
      const sumsOfProducts = toSumsOfProducts(tyAliasDecl)

      let actual = ''
      for (const [decl, sumOfProducts] of sumsOfProducts) {
        if (actual !== '') {
          actual += '\n'
        }

        actual += `- name: ${decl.getType().getText()}\n`

        if (Array.isArray(sumOfProducts.objects)) {
          const [discriminator, tyNodes] = sumOfProducts.objects
          actual += `  discriminator: ${discriminator}\n`
          actual += '  products:\n'
          for (const [value, tyNode] of tyNodes) {
            actual += `  - type: ${tyNode.getText()}\n`
            actual += `    value: ${value}\n`
          }
        } else {
          actual += `  type: ${sumOfProducts.objects.getText()}\n`
        }
      }

      assert.deepEqual(actual, expected)
    })
  }

  describe('positive cases', () => {
    test(
      `
type Foo<A>
  = { case: "foo"; foo: A }
  | Bar<A>

type Bar<B>
  = { case: "bar", bar: Foo<Qux<B>> }
  | { case: "baz", baz: B }
  
type Qux<C>
  = { qux: C }
`,
      `\
- name: Bar<B>
  discriminator: case
  products:
  - type: { case: "bar", bar: Foo<Qux<B>> }
    value: "bar"
  - type: { case: "baz", baz: B }
    value: "baz"

- name: Foo<A>
  discriminator: case
  products:
  - type: { case: "foo"; foo: A }
    value: "foo"
  - type: Bar<A>
    value: "bar"
  - type: Bar<A>
    value: "baz"
`
    )
  })
})
