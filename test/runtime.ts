import * as assert from 'node:assert'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, test } from 'node:test'
import * as url from 'node:url'

import * as Option from 'effect/Option'

import { dual } from '../src/runtime/dual.ts'

const root = path.join(import.meta.dirname, '..')

/** Every import, re-export or dynamic import of the `effect` package that is not `import type` or `export type`. */
const valueImport =
  /\b(?:import|export)\s+(?!type\b)[^;'"]*?\bfrom\s*['"]effect(?:\/[^'"]*)?['"]|(?<![.\w])import\s*\(?\s*['"]effect(?:\/[^'"]*)?['"]/g

// The instances for Effect's own Option cannot do without Effect: they have to build Options.
const allowed = new Set(['src/instances/Option.ts'])

describe('the effect package', () => {
  test('the pattern finds value imports and leaves type imports alone', () => {
    const found = (source: string): number => source.match(valueImport)?.length ?? 0
    assert.strictEqual(found("import type { Kind } from 'effect/HKT'\nexport type { TypeLambda } from 'effect/HKT'"), 0)
    assert.strictEqual(found('import type * as Option from "effect/Option"'), 0)
    assert.strictEqual(found("import { dual } from 'effect/Function'"), 1)
    assert.strictEqual(found("import {\n  type Kind,\n  dual\n} from 'effect'"), 1)
    // Under verbatimModuleSyntax this one still loads the module.
    assert.strictEqual(found("import { type Kind } from 'effect/HKT'"), 1)
    assert.strictEqual(found('import * as O from "effect/Option"'), 1)
    assert.strictEqual(found("export * from 'effect/Option'"), 1)
    assert.strictEqual(found("import 'effect'"), 1)
    assert.strictEqual(found("await import('effect/Option')"), 1)
    assert.strictEqual(found("import { x } from 'effect-other'"), 0)
    assert.strictEqual(found("ctx.import('effect/HKT', 'Kind', true)"), 0)
  })

  test('is imported for its types only, by src and by every generated example', () => {
    const files = [
      ...fs.globSync('src/**/*.ts', { cwd: root }),
      ...fs.globSync('example/**/*.derived.ts', { cwd: root })
    ].filter(file => !allowed.has(file))
    assert.ok(files.includes('src/typeclass/Covariant.ts') && files.includes('example/trampoline/List.derived.ts'))
    const offending = files.flatMap(file =>
      (fs.readFileSync(path.join(root, file), 'utf8').match(valueImport) ?? []).map(found => `${file}: ${found}`)
    )
    assert.deepStrictEqual(offending, [])
  })

  // `pnpm test:effect3` is only worth its name if its hook reaches the process of every test file.
  test('is Effect 3 under test/effect3.ts and Effect 4 otherwise', () => {
    const expected = process.execArgv.some(arg => arg.endsWith('effect3.ts')) ? '3' : '4'
    // Effect 3 has a package.json of one line in dist/esm, so go up to the one with a name.
    const manifest = (dir: string): { name?: string; version: string } | undefined =>
      fs.existsSync(path.join(dir, 'package.json'))
        ? JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
        : undefined
    let dir = path.dirname(url.fileURLToPath(import.meta.resolve('effect/Option')))
    while (manifest(dir)?.name === undefined) dir = path.dirname(dir)
    const { name, version } = manifest(dir)!
    assert.strictEqual(name, 'effect')
    assert.strictEqual(version.split('.')[0], expected)
    assert.strictEqual('fromNullishOr' in Option, expected === '4')
  })

  test('src/instances/Option.ts is the one module that loads it', () => {
    assert.match(fs.readFileSync(path.join(root, 'src/instances/Option.ts'), 'utf8'), valueImport)
  })
})

describe('dual', () => {
  const minus = dual<(b: number) => (a: number) => number, (a: number, b: number) => number>(2, (a, b) => a - b)
  const clamp = dual<(lo: number, hi: number) => (n: number) => number, (n: number, lo: number, hi: number) => number>(
    3,
    (n, lo, hi) => Math.min(hi, Math.max(lo, n))
  )

  test('data-first and data-last agree', () => {
    assert.strictEqual(minus(5, 2), 3)
    assert.strictEqual(minus(2)(5), 3)
    assert.strictEqual(clamp(7, 0, 5), 5)
    assert.strictEqual(clamp(0, 5)(7), 5)
  })

  test('goes by the number of arguments, not by whether they are defined', () => {
    const second = dual<(b: unknown) => (a: unknown) => unknown, (a: unknown, b: unknown) => unknown>(2, (_, b) => b)
    assert.strictEqual(second(1, undefined), undefined)
  })
})
