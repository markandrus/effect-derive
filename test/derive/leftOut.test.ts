import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import { derive, flat } from './helpers.ts'

const pair = 'export type Pair<X, Y = X> = { x: X; y: Y }\n'

describe('type arguments left to their defaults', () => {
  test('are written out when they hold what the others are given', () => {
    const out = flat(derive(`${pair}// @derive Functor\nexport type T<A> = { p: Pair<A> }`)!)
    assert.match(out, /p: mapPairOverXY<A, A, B, B>\(self\.p, \{ X: f, Y: f \}\)/)
  })

  test('are left alone when they do not depend on the type parameter', () => {
    const out = derive(
      'export type Tag<X, N = string> = { x: X; n: N }\n// @derive Functor\nexport type T<A> = { t: Tag<A> }'
    )!
    assert.match(out, /mapTagOverX\(self\.t, f\)/)
  })

  test('may depend on one another', () => {
    const chain = 'export type Three<X, Y = X[], Z = { y: Y }> = { x: X; y: Y; z: Z }\n'
    const out = flat(derive(`${chain}// @derive Foldable\nexport type T<A> = { t: Three<A> }`)!)
    assert.match(out, /reduceThreeOverXYZ<A, A\[\], \{ y: A\[\] \}, B>/)
  })

  test('are filled in for contramap and imap, one argument after the other', () => {
    const out = derive(
      'export type Fns<X, Y = X> = { x: (x: X) => void; y: Y }\n// @derive Invariant\nexport type T<A> = { p: Fns<A> }'
    )!
    assert.match(out, /mapFns<B, A, B>\(contramapFnsOverX<A, A, B>\(self\.p, from\), to\)/)
  })

  test('in an inherited type are those of the parent, whatever the names of the child', () => {
    const out = derive(
      'export interface Base<A, B = A[]> { b: B }\n// @derive Functor\nexport interface T<A, X> extends Base<X> { a: A }'
    )!
    assert.match(out, /b: self\.b\.map<B>\(a => f\(a\)\)/)
  })

  test('an error elsewhere in such a type is reported where it is written', () => {
    assert.throws(
      () => derive(`${pair}// @derive Functor\nexport type T<A> = {\n  p: Pair<A>\n  q: { r: Partial<A> }\n}`),
      /Unsupported type: "Partial<A>"[\s\S]*at \/Foo\.ts:5:11/
    )
  })
})

describe('this', () => {
  test('is the interface at its own type parameters', () => {
    const list = (tail: string): string =>
      `// @derive Functor, Foldable, Traversable\nexport interface List<A> { head: A; tail: ${tail} | null }`
    assert.strictEqual(derive(list('this')), derive(list('List<A>')))
  })

  test('in a type predicate that names it stays as it is, and an indexed one is an error', () => {
    assert.throws(
      () => derive('// @derive Functor\nexport interface T<A> { a: A; b: this["a"] }'),
      /Unsupported type syntax \(IndexedAccessType\)/
    )
    assert.match(derive('// @derive Functor\nexport interface T<A> { a: A; is(): this is string }')!, /a: f\(self\.a\)/)
  })
})

describe('directives that would do nothing are errors', () => {
  const box = 'export type Box<A> = { a: A }\n'
  test('@instance for a class that does not exist, or a type that nothing refers to', () => {
    const t = (directive: string): string =>
      `${box}// @instance ${directive} from "./x.ts#x"\n// @derive Functor\nexport type T<A> = { b: Box<A> }`
    assert.throws(() => derive(t('Functr Box')), /Unknown class "Functr" in @instance/)
    assert.throws(() => derive(t('Functor Bxo')), /The @instance directive for Bxo is not used/)
    assert.match(derive(t('Functor Box'))!, /x\.map\(self\.b, f\)/)
  })

  test('"over" and "as" for a base functor alone', () => {
    const t = (rest: string): string =>
      `// @derive BaseFunctor, Recursive ${rest}\nexport type T<A> = { a: A; next: T<A>[] }`
    assert.throws(() => derive(t('over A')), /BaseFunctor, Recursive take no "over"/)
    assert.throws(() => derive(t('as Foo')), /BaseFunctor, Recursive take no "as"/)
  })
})

test('@discriminator is about the unions that have the property, and the others are told apart as usual', () => {
  const out = derive(
    "// @discriminator id\n// @derive Functor\nexport type T<A> = { id: 1; type: 'x'; v: { t: 'p'; a: A } | { t: 'q' } } | { id: 2; type: 'y' }"
  )!
  assert.match(out, /switch \(self\.id\)/)
  assert.match(out, /self\.v\.t === "p"/)
})
