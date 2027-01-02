import * as assert from 'node:assert'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, test } from 'node:test'

import { deriveFiles } from '../packages/effect-derive/src/derive/derive.ts'
import { derive } from './helpers.ts'

const root = path.resolve(import.meta.dirname, '..')

describe('the generated files of example and test/fixtures', () => {
  // These are the files that `pnpm generate` gives the tool for the two directories: every `.ts` file, including
  // the generated ones.
  const inputs = ['example', 'test/fixtures'].flatMap(dir =>
    fs
      .readdirSync(path.join(root, dir))
      .filter(file => file.endsWith('.ts'))
      .map(file => path.join(root, dir, file))
  )
  const results = deriveFiles(inputs, { tsConfigFilePath: path.join(root, 'tsconfig.json') })

  test('are up to date, and there is one for every source', () => {
    // Every source has a generated file except boxes.ts and reexport.ts, which have no directive. That is the `- 2`.
    assert.strictEqual(results.length, inputs.filter(file => !file.endsWith('.derived.ts')).length - 2)
    for (const result of results) {
      assert.strictEqual(fs.readFileSync(result.path, 'utf8'), result.contents, path.relative(root, result.path))
    }
  })

  test('have no any and no unknown', () => {
    // The one exception is the record of sorts of a family, such as
    // `export type SyntaxSorts = { Expr: unknown; Stmt: unknown }`. Its `unknown` says that any type can stand for
    // a sort.
    const sorts = /^export type \w+Sorts = \{ (\w+: unknown(; )?)+ \}$/
    const offending = results.flatMap(({ path: file, contents }) =>
      contents
        .split('\n')
        .filter(line => /\b(any|unknown)\b/.test(line) && !sorts.test(line))
        .map(line => `${path.relative(root, file)}: ${line}`)
    )
    assert.deepStrictEqual(offending, [])
  })

  test('a file that is derived alone has the functions of the types it imports, and not an import of them', () => {
    const [alone] = deriveFiles([path.join(root, 'test/fixtures/crossA.ts')])
    const together = results.find(result => result.path === alone.path)
    assert.match(alone.contents, /^function traversePong</m)
    assert.match(together?.contents ?? '', /^import \{ .*\btraversePong\b.* \} from "\.\/crossB\.derived\.ts"$/m)
  })

  test('directives for one base functor may be on separate lines', () => {
    const out = derive(
      '// @derive BaseFunctor\n// @derive Recursive\n// @derive Covariant for NF\nexport type N = { t: "Z" } | { t: "S"; n: N }\n'
    )
    assert.match(out ?? '', /^export function cataN</m)
  })

  test('a family over several type parameters has an identity record for them, and one for its sorts', () => {
    const out = derive(`export type T<A, B> = { a: A; b: B; us: U<A, B>[] }
export type U<A, B> = { t: T<A, B> }
// @family
// @derive BaseFunctor
// @derive Bicovariant for FF over A, B
export type F<A, B> = { T: T<A, B>; U: U<A, B> }
`)
    assert.match(
      out ?? '',
      /^export function identityFFOverAB<A, B>\(\): \{ A: \(a: A\) => A; B: \(a: B\) => B \} \{$/m
    )
    assert.match(out ?? '', /^export function identityFF<R extends FSorts>\(\): \{ \[K in keyof R & keyof FSorts\]: /m)
  })

  test('a member without children has an alias, unless it is a member at two lists of type arguments', () => {
    const out = derive(`export interface Lit<A> { type: 'Lit'; value: A }
export interface Skip { type: 'Skip' }
export interface Box<T> { type: 'Box'; value: T }
export interface Neg<A> { type: 'Neg'; arg: Expr<A> }
export type Expr<A> = Lit<A> | Neg<A> | Box<A> | { type: 'Do'; stmt: Stmt<A> }
export type Stmt<A> = Skip | Box<string> | { type: 'Run'; expr: Expr<A> }
// @family
// @derive BaseFunctor
// @derive Covariant for SyntaxF
export type Syntax<A> = { Expr: Expr<A>; Stmt: Stmt<A> }
`)
    assert.match(out ?? '', /^export type SyntaxF_Lit<A, _R extends SyntaxSorts> = Lit<A>$/m)
    assert.match(out ?? '', /^export type SyntaxF_Skip<_A, _R extends SyntaxSorts> = Skip$/m)
    assert.match(out ?? '', /^ {2}\| SyntaxF_Lit<A, R>\n {2}\| SyntaxF_Neg<A, R>\n {2}\| Box<A>$/m)
    assert.doesNotMatch(out ?? '', /SyntaxF_Box|mapSyntaxF_Lit|mapSyntaxF_Skip/)
  })

  test('a template literal without substitutions counts as a string when union members are told apart', () => {
    const out = derive('// @derive Covariant\nexport type T<A> = `a` | { a: A }\n')
    assert.match(out ?? '', /typeof self === "string"/)
  })

  test('a source file without a directive has no generated file', () => {
    assert.strictEqual(derive('export type Plain<A> = { a: A }\n'), null)
    assert.match(derive('// @derive Covariant\nexport type Good<A> = { a: A }\n') ?? '', /^export function mapGood</m)
  })
})

test('the options "vendor" and "runtime" of deriveFiles cannot be given together', () => {
  // `pnpm generate:check` covers what "runtime" does: the generator's own generated files are derived with it.
  assert.throws(
    () => deriveFiles([], { vendor: 'a', runtime: 'b' }),
    /^DeriveErrors: The options "vendor" and "runtime" both name the directory that generated files import the runtime from; give one of them$/
  )
})
