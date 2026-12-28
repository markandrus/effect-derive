import * as assert from 'node:assert'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, test } from 'node:test'

import { compile, flat } from './helpers.ts'

describe('properties that have the name of a local variable of the generated code', () => {
  /**
   * The code for a type compiles when a property of it is called `x1`, or another name of that kind, and is the code
   * for the type with any other name in its place.
   */
  const same = (base: string, type: (name: string) => string): void => {
    const other = compile(type('other'))
    assert.deepStrictEqual(other.errors, [])
    // The names are numbered as they are needed, so which one would be mistaken for the property depends on the type.
    for (const n of [1, 2, 3, 4, 5]) {
      const { code, errors } = compile(type(`${base}${n}`))
      assert.deepStrictEqual(errors, [])
      assert.strictEqual(code, other.code.replaceAll('other', `${base}${n}`))
    }
  }

  test('after a test of what they are in', () => {
    const type = (name: string): string =>
      `// @derive Functor, Foldable, Traversable\nexport type T<A> = { a: { ${name}: A } | null }`
    same('x', type)
    assert.match(compile(type('x1')).code, /self\.a === null \? b\(\) : f\(b, self\.a\.x1\)/)
  })

  test('in a member that a union has to be cast to', () => {
    same(
      'x',
      name => `// @allow-unlawful
// @derive Functor, Foldable, Traversable
export type T<A> = { v: { ${name}: A; b?: never } | { b: A; ${name}?: never } }`
    )
  })

  test('before others, in a fold from the right', () => {
    same(
      'rest',
      name =>
        `// @derive Foldable\nexport type T<A> = { p: { q: { ${name}: A } | null; r: { s: A } | null; t: A } | null; u: A }`
    )
  })

  test('and a $ in a name is not taken for a pattern', () => {
    const { code, errors } = compile(
      '// @derive Functor, Foldable, Traversable\nexport type T<A> = { $$typeof: { $$: A } | null; "$&"?: { $1: A } }'
    )
    assert.deepStrictEqual(errors, [])
    assert.match(flat(code), /self\.\$\$typeof === null \? rest\d\(\) : f\(rest\d, self\.\$\$typeof\.\$\$\)/)
  })
})

describe('the instance of a Map in traverse', () => {
  test('is made where its key type is in scope, whatever the name of the type parameter', () => {
    const type = (K: string): string => `// @derive Traversable\nexport type T<${K}, A> = { m: ReadonlyMap<${K}, A> }`
    const { code, errors } = compile(type('K$'))
    assert.deepStrictEqual(errors, [])
    assert.strictEqual(
      code,
      compile(type('K0')).code.replaceAll('K0', () => 'K$')
    )
  })

  test('is made once when its key type only has the name of a type parameter in it', () => {
    const { code, errors } = compile("// @derive Traversable\nexport type T<A> = { m: ReadonlyMap<'A', A> }")
    assert.deepStrictEqual(errors, [])
    assert.match(code, /const traverseReadonlyMap = ReadonlyMapTraversable<'A'>\(\)\.traverse\(F\)/)
  })
})

describe("the generator's own Shape", () => {
  // The largest type at hand that was not written to be derived: eight kinds of object, recursion through arrays,
  // through other types and through functions, and types of a package. The generator does not use the result.
  test('has a base functor and a fold, and they compile', () => {
    const file = path.resolve(import.meta.dirname, '../../packages/effect-derive/src/derive/Shape.ts')
    const source = fs.readFileSync(file, 'utf8')
    const derived = source.replace(/^export type Shape = /m, '// @derive BaseFunctor, Recursive, Corecursive\n$&')
    assert.notStrictEqual(derived, source)
    const { code, errors } = compile(derived)
    assert.deepStrictEqual(errors, [])
    for (const name of ['mapShapeF', 'reduceShapeF', 'cataShape', 'anaShape']) {
      assert.match(code, new RegExp(`export function ${name}<`))
    }
  })
})
