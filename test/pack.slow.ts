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

// What a user gets: the two packages as they would be published, installed from their tarballs into a project
// outside this repository, where nothing resolves through the workspace.
describe('the packed packages', () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'effect-derive-pack-'))
  const tarballs: Record<string, string> = {}

  test('pack with what they need and nothing else', () => {
    for (const name of ['effect-derive', 'effect-derive-runtime']) {
      run(path.join(root, 'packages', name), 'pnpm', 'pack', '--pack-destination', dir)
      const tarball = fs.readdirSync(dir).find(file => file.startsWith(`markandrus-${name}-`) && file.endsWith('.tgz'))
      assert.ok(tarball, name)
      tarballs[name] = path.join(dir, tarball)
    }

    const files = (name: string): Array<string> => run(dir, 'tar', '-tzf', tarballs[name]).trim().split('\n')
    const cli = files('effect-derive')
    for (const file of ['package.json', 'README.md', 'bin/effect-derive.js', 'lib/cli.js', 'lib/index.d.ts']) {
      assert.ok(cli.includes(`package/${file}`), file)
    }
    const runtime = files('effect-derive-runtime')
    for (const file of ['README.md', 'lib/typeclass/Covariant.js', 'lib/typeclass/Covariant.d.ts.map', 'lib/dual.js']) {
      assert.ok(runtime.includes(`package/${file}`), file)
    }
    for (const file of [...cli, ...runtime]) assert.match(file, /^package\/(package\.json|README\.md|(bin|lib|src)\/)/)
  })

  test('install into a project, where the tool runs and its output type-checks and runs', () => {
    const write = (file: string, contents: string): void => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
      fs.writeFileSync(path.join(dir, file), contents)
    }
    write(
      'package.json',
      JSON.stringify({
        name: 'scratch',
        private: true,
        type: 'module',
        dependencies: {
          '@markandrus/effect-derive-runtime': `file:${tarballs['effect-derive-runtime']}`,
          effect: installed('effect')
        },
        devDependencies: {
          '@markandrus/effect-derive': `file:${tarballs['effect-derive']}`,
          typescript: installed('typescript')
        }
      })
    )
    write(
      'tsconfig.json',
      JSON.stringify({
        include: ['src'],
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: 'es2022',
          module: 'nodenext',
          allowImportingTsExtensions: true,
          skipLibCheck: false
        }
      })
    )
    write(
      'src/Tree.ts',
      `// @derive Functor, Foldable, Traversable
// @derive BaseFunctor, Recursive
export type Tree<A> = { type: 'Leaf'; value: A } | { type: 'Node'; children: ReadonlyArray<Tree<A>> }
`
    )
    write(
      'src/main.ts',
      `import { PromiseApplicative } from '@markandrus/effect-derive-runtime/instances/Promise'
import { TreeInstances, cataTree, mapTree, reduceTree } from './Tree.derived.ts'
import type { Tree } from './Tree.ts'

const tree: Tree<number> = { type: 'Node', children: [{ type: 'Leaf', value: 1 }, { type: 'Leaf', value: 2 }] }
const doubled = await TreeInstances.Traversable.traverse(PromiseApplicative)(mapTree(tree, n => n * 2), async n => n + 1)
const depth = cataTree(tree, (layer): number => (layer.type === 'Leaf' ? 1 : 1 + Math.max(0, ...layer.children)))
console.log(JSON.stringify([reduceTree(doubled, 0, (sum, n) => sum + n), depth]))
`
    )

    run(dir, 'pnpm', 'install', '--prefer-offline', '--ignore-workspace')
    assert.strictEqual(run(dir, 'pnpm', 'exec', 'effect-derive', 'src/*.ts'), 'wrote src/Tree.derived.ts\n')
    assert.strictEqual(run(dir, 'pnpm', 'exec', 'effect-derive', '--check', 'src/*.ts'), '')
    run(dir, 'pnpm', 'exec', 'tsc')
    assert.strictEqual(run(dir, process.execPath, 'src/main.ts'), '[8,2]\n')
  })

  test('the runtime without Option and Effect does not load the effect package', () => {
    const loaded = run(
      dir,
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
