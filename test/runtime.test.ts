import * as assert from 'node:assert'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, test } from 'node:test'
import * as url from 'node:url'

import * as Option from 'effect/Option'

import { dual } from '../packages/effect-derive-runtime/src/dual.ts'

const root = path.join(import.meta.dirname, '..')

/** Every import, re-export or dynamic import of the `effect` package that is not `import type` or `export type`. */
const valueImport =
  /\b(?:import|export)\s+(?!type\b)[^;'"]*?\bfrom\s*['"]effect(?:\/[^'"]*)?['"]|(?<![.\w])import\s*\(?\s*['"]effect(?:\/[^'"]*)?['"]/g

const runtime = 'packages/effect-derive-runtime/src'

// The instances for Effect's own Option and Effect cannot do without the package: they have to build its values.
const allowed = new Set([`${runtime}/instances/Option.ts`, `${runtime}/instances/Effect.ts`])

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

  test('is imported for its types only, by both packages and by every generated example', () => {
    const files = [
      ...fs.globSync('packages/*/src/**/*.ts', { cwd: root }),
      ...fs.globSync('example/**/*.derived.ts', { cwd: root })
    ].filter(file => !allowed.has(file))
    assert.ok(files.includes(`${runtime}/typeclass/Covariant.ts`) && files.includes('example/Field.derived.ts'))
    assert.ok(files.includes('packages/effect-derive/src/derive/emit.ts'))
    const offending = files.flatMap(file =>
      (fs.readFileSync(path.join(root, file), 'utf8').match(valueImport) ?? []).map(found => `${file}: ${found}`)
    )
    assert.deepStrictEqual(offending, [])
  })

  // The encoding is the runtime's own `HKT`, so a project that has no Option or Effect in its types has no need of
  // the package, for its types either.
  test('is not imported at all outside the two instance modules and the generated files of types that hold an Option', () => {
    const anyImport = /\bfrom\s*['"]effect(?:\/[^'"]*)?['"]/
    const derived = fs.globSync('example/**/*.derived.ts', { cwd: root })
    const files = [...fs.globSync('packages/*/src/**/*.ts', { cwd: root }), ...derived].filter(
      file => !allowed.has(file) && anyImport.test(fs.readFileSync(path.join(root, file), 'utf8'))
    )
    assert.deepStrictEqual(files, ['example/Wrapped.derived.ts'])
    assert.ok(derived.length > 30 && !anyImport.test("import('effect')") && anyImport.test('from "effect/HKT"'))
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

  test('instances/Option and instances/Effect are the modules that load it', () => {
    for (const file of allowed) {
      assert.match(fs.readFileSync(path.join(root, file), 'utf8'), new RegExp(valueImport.source))
    }
  })

  test('the runtime has no dependencies, and its exports list exactly its public modules', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, runtime, '../package.json'), 'utf8'))
    assert.strictEqual(manifest.dependencies, undefined)
    // Only `instances/Option` and `instances/Effect` need it, so a project that uses neither installs nothing.
    assert.deepStrictEqual(manifest.peerDependencies, { effect: '>=3.0.0 <5' })
    assert.deepStrictEqual(manifest.peerDependenciesMeta, { effect: { optional: true } })
    const modules = fs
      .globSync('{HKT,{typeclass,instances,data}/*}.ts', { cwd: path.join(root, runtime) })
      .map(file => `./${file.replace(/\.ts$/, '')}`)
    assert.ok(modules.includes('./HKT') && modules.includes('./typeclass/Covariant'))
    assert.deepStrictEqual(Object.keys(manifest.exports).sort(), [...modules, './package.json'].sort())
    // The source for this repository, then an ES module and a CommonJS build with the types of each.
    for (const module of modules) {
      const built = (kind: string) => ({
        types: `./lib/${kind}/${module.slice(2)}.d.ts`,
        default: `./lib/${kind}/${module.slice(2)}.js`
      })
      assert.deepStrictEqual(manifest.exports[module], {
        'effect-derive-source': `./src/${module.slice(2)}.ts`,
        import: built('esm'),
        require: built('cjs')
      })
    }
    // For `moduleResolution: node`, which does not read `exports`.
    const patterns = [...new Set(modules.map(module => module.slice(2).replace(/\/.*$/, '/*')))].sort()
    assert.deepStrictEqual(manifest.typesVersions, {
      '*': Object.fromEntries(patterns.map(pattern => [pattern, [`./lib/cjs/${pattern}.d.ts`]]))
    })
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
