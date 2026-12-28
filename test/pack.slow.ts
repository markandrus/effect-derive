import * as assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { describe, test } from 'node:test'

const root = path.resolve(import.meta.dirname, '..')

const run = (cwd: string, command: string, ...args: Array<string>): string =>
  execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

/** The version of a dependency that this repository has installed, so that the scratch project can use the same. */
const installed = (name: string): string =>
  JSON.parse(fs.readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8')).version

/** A project that installs the packages, as one of the configurations that the README says are supported. */
type Consumer = {
  name: string
  /** `"type"` of its package.json: an ECMAScript project, or a CommonJS one when absent. */
  type?: 'module'
  /** The version of Effect to install, or none: the project then has no Option or Effect of its own either. */
  effect?: string
  typescript: string
  compilerOptions: Record<string, unknown>
  /** What the project's own imports end in, which the tool is to find out from the compiler options. */
  extension: '.ts' | '.js' | ''
  /** The parameter of the function given to `cataTree`: its type is inferred from TypeScript 5.9 on. */
  layer: string
  /** What Node.js is given: the source, or what the compiler emitted. */
  main: 'src/main.ts' | 'dist/main.js'
}

const strict = {
  strict: true,
  exactOptionalPropertyTypes: true,
  noUncheckedIndexedAccess: true,
  noUnusedLocals: true,
  noUnusedParameters: true,
  target: 'es2022',
  skipLibCheck: false
}
const source = { ...strict, noEmit: true, allowImportingTsExtensions: true }
const emitted = { ...strict, rootDir: 'src', outDir: 'dist' }

const consumers: Array<Consumer> = [
  {
    name: 'esm-nodenext',
    type: 'module',
    effect: installed('effect'),
    typescript: installed('typescript'),
    compilerOptions: { ...source, module: 'nodenext' },
    extension: '.ts',
    layer: 'layer',
    main: 'src/main.ts'
  },
  {
    name: 'esm-bundler',
    type: 'module',
    effect: installed('effect'),
    typescript: installed('typescript'),
    compilerOptions: { ...source, module: 'preserve', moduleResolution: 'bundler' },
    extension: '.ts',
    layer: 'layer',
    main: 'src/main.ts'
  },
  {
    name: 'cjs-node16',
    effect: installed('effect-3'),
    typescript: installed('typescript'),
    compilerOptions: { ...emitted, module: 'node16' },
    extension: '.js',
    layer: 'layer',
    main: 'dist/main.js'
  },
  // Effect 4 is ECMAScript only, which a CommonJS file may import from `nodenext` on, and Node.js 22.12 can load.
  {
    name: 'cjs-nodenext-effect4',
    effect: installed('effect'),
    typescript: installed('typescript'),
    compilerOptions: { ...emitted, module: 'nodenext' },
    extension: '.js',
    layer: 'layer',
    main: 'dist/main.js'
  },
  // Without Effect: nothing that is generated, and nothing of the runtime that it imports, needs a file of it.
  {
    name: 'esm-nodenext-without-effect',
    type: 'module',
    typescript: installed('typescript'),
    compilerOptions: { ...source, module: 'nodenext' },
    extension: '.ts',
    layer: 'layer',
    main: 'src/main.ts'
  },
  {
    name: 'cjs-node16-without-effect',
    typescript: installed('typescript'),
    compilerOptions: { ...emitted, module: 'node16' },
    extension: '.js',
    layer: 'layer',
    main: 'dist/main.js'
  },
  // The oldest that is supported: no `exports`, so the subpaths resolve through `typesVersions`.
  {
    name: 'cjs-node10-typescript5.6',
    effect: installed('effect-3'),
    typescript: '~5.6.3',
    compilerOptions: { ...emitted, module: 'commonjs', moduleResolution: 'node' },
    extension: '',
    layer: 'layer: TreeF<number, number>',
    main: 'dist/main.js'
  }
]

// What a user gets: the two packages as they would be published, installed from their tarballs into projects
// outside this repository, where nothing resolves through the workspace.
describe('the packed packages', () => {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'effect-derive-pack-'))
  const tarballs: Record<string, string> = {}
  const subpath = '@markandrus/effect-derive-runtime/typeclass/Covariant'

  test('pack with what they need and nothing else', () => {
    for (const name of ['effect-derive', 'effect-derive-runtime']) {
      run(path.join(root, 'packages', name), 'pnpm', 'pack', '--pack-destination', tmp)
      const tarball = fs.readdirSync(tmp).find(file => file.startsWith(`markandrus-${name}-`) && file.endsWith('.tgz'))
      assert.ok(tarball, name)
      tarballs[name] = path.join(tmp, tarball)
    }

    const files = (name: string): Array<string> => run(tmp, 'tar', '-tzf', tarballs[name]).trim().split('\n')
    const cli = files('effect-derive')
    for (const file of [
      'package.json',
      'LICENSE',
      'README.md',
      'bin/effect-derive.js',
      'lib/cli.js',
      'lib/index.d.ts'
    ]) {
      assert.ok(cli.includes(`package/${file}`), file)
    }
    const runtime = files('effect-derive-runtime')
    for (const file of [
      'LICENSE',
      'README.md',
      'lib/esm/typeclass/Covariant.js',
      'lib/esm/typeclass/Covariant.d.ts.map',
      'lib/esm/dual.js',
      'lib/cjs/typeclass/Covariant.js',
      'lib/cjs/typeclass/Covariant.d.ts',
      'lib/cjs/package.json'
    ]) {
      assert.ok(runtime.includes(`package/${file}`), file)
    }
    for (const file of [...cli, ...runtime])
      assert.match(file, /^package\/(package\.json|LICENSE|README\.md|(bin|lib|src)\/)/)
  })

  for (const consumer of consumers) {
    const dir = path.join(tmp, consumer.name)
    const { extension } = consumer

    test(`${consumer.name}: the tool runs, and its output type-checks and runs`, () => {
      const write = (file: string, contents: string): void => {
        fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
        fs.writeFileSync(path.join(dir, file), contents)
      }
      write(
        'package.json',
        JSON.stringify({
          name: 'scratch',
          private: true,
          type: consumer.type,
          dependencies: {
            '@markandrus/effect-derive-runtime': `file:${tarballs['effect-derive-runtime']}`,
            ...(consumer.effect === undefined ? {} : { effect: consumer.effect })
          },
          devDependencies: {
            '@markandrus/effect-derive': `file:${tarballs['effect-derive']}`,
            typescript: consumer.typescript
          }
        })
      )
      write('tsconfig.json', JSON.stringify({ include: ['src'], compilerOptions: consumer.compilerOptions }))
      // A layer inside an instance of the runtime: Effect's Option where the project has Effect.
      const wrapper =
        consumer.effect === undefined
          ? {
              imports: `import { IdentityApplicative } from '@markandrus/effect-derive-runtime/instances/Identity'`,
              some: `IdentityApplicative.map(leaf, layer => layer.type) === 'Leaf'`
            }
          : {
              imports: `import { OptionCovariant } from '@markandrus/effect-derive-runtime/instances/Option'
import * as Option from 'effect/Option'`,
              some: `Option.isSome(OptionCovariant.map(Option.some(leaf), layer => layer.type))`
            }
      write(
        'src/Tree.ts',
        `// @derive Functor, Foldable, Traversable
// @derive BaseFunctor, Recursive
export type Tree<A> = { type: 'Leaf'; value: A } | { type: 'Node'; children: ReadonlyArray<Tree<A>> }
`
      )
      // Nothing in these imports anything, so the extension is not theirs to say.
      write(
        'src/Fetched.ts',
        `// @derive Functor, Foldable, Traversable
export type Fetched<A> = { data: A; error?: never } | { error: string; data?: never }

// @derive Functor, Foldable, Traversable
export type Remote<A> =
  | { rows: A[]; more?: Remote<A>; error?: never; pending?: never }
  | { error: string; stale: A[]; rows?: never; pending?: never }
  | { pending: true; rows?: never; error?: never }

// Nothing of \`_A\` to map, fold or traverse, and no child: parameters that the generated code declares and has no use for.
// @derive Functor, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
export type Label<_A> = { text: string }
`
      )
      write(
        'src/Syntax.ts',
        `export type Expr = { type: 'Lit'; value: number } | { type: 'Block'; body: Stmt[]; result: Expr }
export type Stmt = { type: 'Print'; expr: Expr; at: Position }
export type Position = { line: number }

// @family
// @derive BaseFunctor, Recursive, Corecursive
export type Syntax = { Expr: Expr; Stmt: Stmt; Position: Position }
`
      )
      write(
        'src/main.ts',
        `${wrapper.imports}
import { PromiseApplicative } from '@markandrus/effect-derive-runtime/instances/Promise'
import { mapFetched, reduceRemote } from './Fetched.derived${extension}'
import { cata } from '@markandrus/effect-derive-runtime/typeclass/RecursiveFamily'
import { type SyntaxExprF, type SyntaxPositionF, type SyntaxStmtF, SyntaxInstances, cataSyntax } from './Syntax.derived${extension}'
import type { Expr } from './Syntax${extension}'
import { type TreeF, TreeInstances, cataTree, mapTree, reduceTree } from './Tree.derived${extension}'
import type { Tree } from './Tree${extension}'

const tree: Tree<number> = { type: 'Node', children: [{ type: 'Leaf', value: 1 }, { type: 'Leaf', value: 2 }] }
const leaf: TreeF<number, number> = { type: 'Leaf', value: 1 }
const depth = cataTree(tree, (${consumer.layer}): number => (layer.type === 'Leaf' ? 1 : 1 + Math.max(0, ...layer.children)))
const some = ${wrapper.some}
TreeInstances.Traversable.traverse(PromiseApplicative)(mapTree(tree, n => n * 2), async n => n + 1).then(doubled =>
  console.log(JSON.stringify([reduceTree(doubled, 0, (sum, n) => sum + n), depth, some]))
)
if (mapFetched({ data: 1 }, n => n + 1).data !== 2) throw new Error('mapFetched')

// A family: the record of result types is written out, or is inferred from the parameters of the algebras.
type Printed = { Expr: number; Stmt: string[]; Position: number }
const block: Expr = { type: 'Block', body: [{ type: 'Print', expr: { type: 'Lit', value: 1 }, at: { line: 1 } }], result: { type: 'Lit', value: 2 } }
const print = cataSyntax<Printed>({
  Expr: layer => (layer.type === 'Lit' ? layer.value : layer.body.flat().length + layer.result),
  Stmt: layer => ['print ' + layer.expr],
  Position: layer => layer.line
})
const annotated = cataSyntax({
  Expr: (layer: SyntaxExprF<Printed>) => (layer.type === 'Lit' ? layer.value : layer.body.flat().length + layer.result),
  Stmt: (layer: SyntaxStmtF<Printed>) => ['print ' + layer.expr],
  Position: (layer: SyntaxPositionF<Printed>) => layer.line
})
const viaInstances = cata(SyntaxInstances.Recursive)<Printed>({
  Expr: layer => (layer.type === 'Lit' ? layer.value : layer.body.flat().length + layer.result),
  Stmt: layer => ['print ' + layer.expr],
  Position: layer => layer.line
})
if (print.Expr(block) !== 3 || annotated.Expr(block) !== 3 || viaInstances.Expr(block) !== 3) throw new Error('cataSyntax')
if (reduceRemote({ rows: [1], more: { error: 'no', stale: [2] } }, 0, (sum, n) => sum + n) !== 3) throw new Error('reduceRemote')
`
      )

      run(dir, 'pnpm', 'install', '--prefer-offline', '--ignore-workspace')
      assert.strictEqual(fs.existsSync(path.join(dir, 'node_modules/effect')), consumer.effect !== undefined)
      const wrote = 'wrote src/Fetched.derived.ts\nwrote src/Syntax.derived.ts\nwrote src/Tree.derived.ts\n'
      assert.strictEqual(run(dir, 'pnpm', 'exec', 'effect-derive', 'src/*.ts'), wrote)
      assert.strictEqual(run(dir, 'pnpm', 'exec', 'effect-derive', '--check', 'src/*.ts'), '')
      assert.match(
        fs.readFileSync(path.join(dir, 'src/Tree.derived.ts'), 'utf8'),
        new RegExp(` from "./Tree${extension}"`)
      )
      run(dir, 'pnpm', 'exec', 'tsc')
      assert.strictEqual(run(dir, process.execPath, consumer.main), '[8,2,true]\n')
    })

    // Whatever the project is, a file in it may be of either kind (`.cjs`, `.mjs`), and each gets its own build.
    test(`${consumer.name}: require() and import find the CommonJS and the ECMAScript build`, () => {
      const required = run(dir, process.execPath, '-p', `require.resolve('${subpath}')`)
      assert.match(required, /effect-derive-runtime\/lib\/cjs\/typeclass\/Covariant\.js\n$/)
      const imported = run(
        dir,
        process.execPath,
        '--input-type=module',
        '-e',
        `console.log(import.meta.resolve('${subpath}'))`
      )
      assert.match(imported, /effect-derive-runtime\/lib\/esm\/typeclass\/Covariant\.js\n$/)
      if (consumer.main === 'dist/main.js') {
        const mapped = `require('./dist/Tree.derived.js').TreeInstances.Covariant.map({ type: 'Leaf', value: 1 }, n => n + 1).value`
        assert.strictEqual(run(dir, process.execPath, '-p', mapped), '2\n')
      }
    })
  }

  test('the runtime without Option and Effect does not load the effect package', () => {
    const loaded = run(
      path.join(tmp, consumers[0].name),
      process.execPath,
      '--input-type=module',
      '-e',
      `import { registerHooks } from 'node:module'
const seen = []
registerHooks({ resolve: (specifier, context, next) => (seen.push(specifier), next(specifier, context)) })
await import('./src/Tree.derived.ts')
for (const name of ['Array', 'Identity', 'Map', 'Promise', 'Record', 'Set']) {
  await import('@markandrus/effect-derive-runtime/instances/' + name)
}
console.log(seen.length > 6 ? seen.filter(specifier => /^effect(\\/|$)/.test(specifier)).length : 'no hook')`
    )
    assert.strictEqual(loaded, '0\n')
  })
})
