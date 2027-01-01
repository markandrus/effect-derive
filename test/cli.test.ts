import * as assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { describe, test } from 'node:test'

describe('the command line', () => {
  const root = path.resolve(import.meta.dirname, '..')
  const script = path.join(root, 'packages/effect-derive/src/cli.ts')

  /**
   * Removes the warnings that Node.js prints itself, about running TypeScript and about `fs.globSync`, so that the
   * tests compare only the tool's own output.
   */
  const withoutWarnings = (stderr: string): string =>
    stderr.replace(/^\(node:\d+\) ExperimentalWarning: .*\n|^\(Use `node --trace-warnings.*\n/gm, '')

  /** Creates a new temporary directory, writes the given files into it and returns its path. */
  const directory = (files: Record<string, string>): string => {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'effect-derive-'))
    for (const [name, contents] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
      fs.writeFileSync(path.join(dir, name), contents)
    }
    return dir
  }

  const cli = (dir: string, ...args: Array<string>) => {
    const run = spawnSync(process.execPath, ['-C', 'effect-derive-source', script, ...args], {
      cwd: dir,
      encoding: 'utf8'
    })
    return {
      status: run.status,
      stdout: run.stdout,
      errors: withoutWarnings(run.stderr),
      list: (): Array<string> => fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort(),
      read: (name: string): string => fs.readFileSync(path.join(dir, name), 'utf8')
    }
  }

  const good = '// @derive Covariant\nexport type Good<A> = { a: A }\n'
  const plain = 'export type Good<A> = { a: A }\n'

  test('--help prints the usage, with every option', () => {
    const { stdout, status } = cli(root, '--help')
    assert.strictEqual(status, 0)
    assert.match(stdout, /^Usage: effect-derive \[options\] <file\.ts>\.\.\.\n/)
    assert.deepStrictEqual(
      stdout.match(/^ {2}--[a-z-]+/gm)?.map(option => option.trim()),
      [
        '--allow-unlawful',
        '--check',
        '--header',
        '--import-extension',
        '--out',
        '--tsconfig',
        '--vendor',
        '--help',
        '--version'
      ]
    )
    // Without file arguments, the tool prints the same usage text and exits with status 1.
    assert.deepStrictEqual([cli(root).stdout, cli(root).status], [stdout, 1])
  })

  test('--version prints the version of the package', () => {
    const { version } = JSON.parse(fs.readFileSync(path.join(root, 'packages/effect-derive/package.json'), 'utf8'))
    assert.strictEqual(cli(root, '--version').stdout, `${version}\n`)
  })

  describe('a usage error is reported in one line, without a stack trace, and nothing is written', () => {
    const cases: Array<[args: Array<string>, message: string]> = [
      [['Missing.ts'], 'effect-derive: No such file: Missing.ts\n'],
      [['sub'], "effect-derive: sub is a directory; give files, or a pattern such as 'sub/**/*.ts'\n"],
      [['nothing/*.ts'], 'effect-derive: No such file: nothing/*.ts\n'],
      [['--nonsense', 'Good.ts'], "effect-derive: Unknown option '--nonsense'; --help lists the options\n"],
      [
        ['--import-extension', 'tsx', 'Good.ts'],
        'effect-derive: --import-extension must be ".ts", ".js" or "none", not "tsx"\n'
      ],
      [['--tsconfig', 'missing.json', 'Good.ts'], 'effect-derive: No such file: missing.json\n']
    ]
    for (const [args, message] of cases) {
      test(args.join(' '), () => {
        const run = cli(directory({ 'Good.ts': good, 'sub/Other.ts': good }), ...args)
        assert.deepStrictEqual([run.errors, run.status], [message, 1])
        assert.deepStrictEqual(run.list(), ['Good.ts', 'sub', 'sub/Other.ts'])
      })
    }
  })

  test('a pattern in quotes is expanded, a file given twice is read once, and generated files are not read as sources', () => {
    const dir = directory({ 'src/A.ts': good, 'src/deep/B.ts': good, 'src/Plain.ts': 'export const x = 1\n' })
    const first = cli(dir, 'src/**/*.ts', 'src/A.ts')
    assert.deepStrictEqual([first.stdout, first.status], ['wrote src/A.derived.ts\nwrote src/deep/B.derived.ts\n', 0])
    assert.strictEqual(cli(dir, 'src/**/*.ts').stdout, first.stdout)
  })

  test('--check writes nothing, and fails for a generated file that is out of date, missing or left over', () => {
    const dir = directory({ 'A.ts': good, 'B.ts': good, 'C.ts': good })
    cli(dir, '*.ts')
    assert.deepStrictEqual([cli(dir, '--check', '*.ts').errors, cli(dir, '--check', '*.ts').status], ['', 0])
    fs.appendFileSync(path.join(dir, 'A.derived.ts'), '\n')
    fs.rmSync(path.join(dir, 'B.derived.ts'))
    fs.writeFileSync(path.join(dir, 'C.ts'), plain)
    const run = cli(dir, '--check', '*.ts')
    assert.strictEqual(run.status, 1)
    assert.strictEqual(
      run.errors,
      'stale A.derived.ts\nstale B.derived.ts\nleft over C.derived.ts\neffect-derive: run again without --check to update these\n'
    )
    assert.ok(!run.list().includes('B.derived.ts') && run.list().includes('C.derived.ts'))
  })

  test('a generated file whose source no longer has a directive is removed, if the tool wrote it', () => {
    const dir = directory({ 'Good.ts': good, 'Other.ts': plain, 'Other.derived.ts': 'export const mine = 1\n' })
    cli(dir, 'Good.ts')
    fs.writeFileSync(path.join(dir, 'Good.ts'), plain)
    const run = cli(dir, 'Good.ts', 'Other.ts')
    assert.deepStrictEqual([run.stdout, run.status], ['removed Good.derived.ts\n', 0])
    assert.strictEqual(run.errors, 'effect-derive: no "// @derive" directive in the 2 file(s) read\n')
    assert.deepStrictEqual(run.list(), ['Good.ts', 'Other.derived.ts', 'Other.ts'])
  })

  test('a file that the tool did not write is not overwritten', () => {
    const run = cli(directory({ 'Good.ts': good, 'Good.derived.ts': 'export const mine = 1\n' }), 'Good.ts')
    assert.strictEqual(run.status, 1)
    assert.match(run.errors, /^effect-derive: Good\.derived\.ts exists and was not written by this tool/)
    assert.strictEqual(run.read('Good.derived.ts'), 'export const mine = 1\n')
  })

  test('every error of a run is reported, with a path relative to the working directory, and nothing is written', () => {
    const dir = directory({
      'Good.ts': good,
      'src/Bad.ts': '// @derive Covariant\nexport type One<A> = { s: WeakSet<A> }\n',
      'src/Worse.ts': '// @derrive Covariant\nexport type Three<A> = { a: A }\n'
    })
    const run = cli(dir, 'Good.ts', 'src/Bad.ts', 'src/Worse.ts')
    assert.deepStrictEqual([run.status, run.stdout], [1, ''])
    const errors = run.errors.split(/^(?=effect-derive: )/m)
    assert.strictEqual(errors.length, 2)
    assert.match(
      errors[0],
      /^effect-derive: No Covariant instance is known for WeakSet\.[\s\S]*\n {4}at src\/Bad\.ts:2:27\n$/
    )
    assert.strictEqual(
      errors[1],
      'effect-derive: Unknown directive "@derrive"; did you mean "@derive"?\n    at src/Worse.ts:1:1\n'
    )
    assert.deepStrictEqual(run.list(), ['Good.ts', 'src', 'src/Bad.ts', 'src/Worse.ts'])
  })

  test('--allow-unlawful applies to every type, as the directive does to one', () => {
    const dir = directory({ 'Field.ts': '// @derive Covariant\nexport type Field<A> = { value: A | null }\n' })
    const without = cli(dir, 'Field.ts')
    assert.strictEqual(without.status, 1)
    assert.match(without.errors, /"A \| null" is not a lawful functor position/)
    const run = cli(dir, '--allow-unlawful', 'Field.ts')
    assert.strictEqual(run.status, 0)
    assert.match(run.read('Field.derived.ts'), /self\.value === null \? null : f\(self\.value\)/)
  })

  test('--header adds each line below the first line of the generated file', () => {
    const run = cli(directory({ 'Good.ts': good }), '--header', '// biome-ignore-all lint: generated', '--header', '/* eslint-disable */', 'Good.ts') // biome-ignore format: one call
    assert.deepStrictEqual(run.read('Good.derived.ts').split('\n').slice(1, 3), [
      '// biome-ignore-all lint: generated',
      '/* eslint-disable */'
    ])
  })

  describe('--out', () => {
    test('writes where the pattern says, and imports the source and the other generated files from there', () => {
      const dir = directory({
        'src/Good.ts': good,
        'src/User.ts':
          "import type { Good } from './Good.ts'\n// @derive Covariant\nexport type User<A> = { good: Good<A> }\n"
      })
      const run = cli(dir, '--out', '{dir}/gen/{name}.ts', 'src/Good.ts', 'src/User.ts')
      assert.strictEqual(run.stdout, 'wrote src/gen/Good.ts\nwrote src/gen/User.ts\n')
      assert.match(run.read('src/gen/User.ts'), /from "\.\.\/User\.ts"\n/)
      assert.match(run.read('src/gen/User.ts'), /import \{ mapGood \} from "\.\/Good\.ts"\n/)
      // The pattern `src/**/*.ts` also matches the generated files in `src/gen`. The tool recognises them as its
      // own outputs and does not read them as sources.
      assert.strictEqual(cli(dir, '--out', '{dir}/gen/{name}.ts', '--check', 'src/**/*.ts').status, 0)
    })

    test('two sources with the same generated file are an error, and nothing is written', () => {
      const run = cli(directory({ 'a/X.ts': good, 'b/X.ts': good }), '--out', 'gen/{name}.ts', 'a/X.ts', 'b/X.ts')
      assert.strictEqual(run.status, 1)
      assert.match(run.errors, /a\/X\.ts and b\/X\.ts would both be written to gen\/X\.ts/)
      assert.deepStrictEqual(run.list(), ['a', 'a/X.ts', 'b', 'b/X.ts'])
    })

    test('a source whose path matches the pattern is not read, and the tool says so', () => {
      const dir = directory({ 'src/gen/A.ts': good, 'src/B.ts': good })
      const run = cli(dir, '--out', '{dir}/gen/{name}.ts', 'src/gen/A.ts', 'src/B.ts')
      assert.deepStrictEqual([run.stdout, run.status], ['wrote src/gen/B.ts\n', 0])
      assert.strictEqual(
        run.errors,
        'effect-derive: skipped src/gen/A.ts: its path matches the output pattern "{dir}/gen/{name}.ts", so it is taken for a generated file and is not read. Rename it, or give another pattern with --out\n'
      )
      // The generated file `src/gen/B.ts` matches the pattern as well, and is left out without a message.
      const again = cli(dir, '--out', '{dir}/gen/{name}.ts', 'src/gen/B.ts')
      assert.strictEqual(
        again.errors,
        'effect-derive: every file given matches the output pattern, so no file was read\n'
      )
    })
  })

  describe('--vendor', () => {
    const list =
      "// @derive Covariant, Foldable, BaseFunctor, Recursive\n// @derive Covariant for ListF\nexport type List<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: List<A> }\n"
    const use = `
import { cataList, ListInstances } from './List.derived.ts'
const list = { type: 'Cons' as const, head: 1, tail: { type: 'Cons' as const, head: 2, tail: { type: 'Nil' as const } } }
const sum = ListInstances.Foldable.reduce(list, 0, (total, n) => total + n)
console.log(sum + cataList<number, number>(layer => (layer.type === 'Nil' ? 0 : 1 + layer.tail))(list))
`
    const files = { 'src/List.ts': list, 'src/use.ts': use, 'package.json': '{ "type": "module" }' }
    const args = ['--vendor', 'src/runtime', '--import-extension', '.ts', 'src/List.ts']

    test('copies the runtime modules that the generated files import, and the generated code runs without the package', () => {
      const dir = directory(files)
      const run = cli(dir, ...args)
      assert.deepStrictEqual([run.errors, run.status], ['', 0])
      // `dual` and `Invariant` are there because the modules that the generated file names import them.
      // The instances of Map, Set and the other built-in types are not: this type holds none of them.
      const copied = ['Function', 'HKT', 'data/Cofree', 'data/Free', 'dual', 'internal/family', 'internal/hylo', 'typeclass/Corecursive', 'typeclass/Covariant', 'typeclass/CovariantFamily', 'typeclass/Foldable', 'typeclass/Invariant', 'typeclass/Recursive'] // biome-ignore format: one list
      assert.deepStrictEqual(
        run.stdout.split('\n').slice(1, -1),
        [...copied.map(module => `${module}.ts`), 'LICENSE.md'].map(file => `wrote src/runtime/${file}`)
      )
      assert.match(run.read('src/List.derived.ts'), /from "\.\/runtime\/typeclass\/Covariant\.ts"\n/)
      assert.match(
        run.read('src/runtime/typeclass/Covariant.ts'),
        /^\/\/ @generated by effect-derive \S+ from @markandrus\/effect-derive-runtime\/typeclass\/Covariant\. Do not edit\.\n[\s\S]*from '\.\.\/HKT\.ts'\n/
      )
      assert.match(run.read('src/runtime/LICENSE.md'), /Effectful Technologies/)
      // The temporary directory has no node_modules, so the program can only load the copied modules.
      const program = spawnSync(process.execPath, ['src/use.ts'], { cwd: dir, encoding: 'utf8' })
      assert.deepStrictEqual([withoutWarnings(program.stderr), program.stdout], ['', '5\n'])
      // A second run writes the same bytes, and --check accepts them.
      assert.deepStrictEqual([cli(dir, ...args).stdout, cli(dir, '--check', ...args).status], [run.stdout, 0])
    })

    test('--check fails for a copied module that is out of date, missing or left over; a run removes the left-over one', () => {
      const dir = directory({ ...files, 'src/runtime/mine.ts': 'export const mine = 1\n' })
      cli(dir, ...args)
      fs.appendFileSync(path.join(dir, 'src/runtime/HKT.ts'), '\n')
      fs.rmSync(path.join(dir, 'src/runtime/dual.ts'))
      fs.writeFileSync(
        path.join(dir, 'src/List.ts'),
        list.replace(', BaseFunctor, Recursive', '').replace('// @derive Covariant for ListF\n', '')
      )
      const run = cli(dir, '--check', ...args)
      assert.strictEqual(run.status, 1)
      assert.deepStrictEqual(run.errors.split('\n').slice(0, -2), [
        'stale src/List.derived.ts',
        'stale src/runtime/HKT.ts',
        'stale src/runtime/dual.ts',
        ...['Function', 'data/Cofree', 'data/Free', 'internal/family', 'internal/hylo', 'typeclass/Corecursive', 'typeclass/CovariantFamily', 'typeclass/Recursive'].map(module => `left over src/runtime/${module}.ts`) // biome-ignore format: one list
      ])
      // The run removes the modules that nothing needs any more, and leaves the file that it did not write.
      assert.match(cli(dir, ...args).stdout, /^removed src\/runtime\/data\/Cofree\.ts$/m)
      assert.strictEqual(cli(dir, '--check', ...args).status, 0)
      assert.strictEqual(run.read('src/runtime/mine.ts'), 'export const mine = 1\n')
    })

    test('a file in the directory that the tool did not copy there is not overwritten, and nothing is written', () => {
      const dir = directory({ ...files, 'src/runtime/dual.ts': 'export const mine = 1\n' })
      const run = cli(dir, ...args)
      assert.deepStrictEqual(
        [run.errors, run.status],
        [
          'effect-derive: src/runtime/dual.ts exists and was not copied there by --vendor, so it is not overwritten; move it, or give --vendor another directory\n',
          1
        ]
      )
      assert.ok(!run.list().includes('src/List.derived.ts'))
    })

    test('the files of a run must import with one extension, because the copied modules have only one', () => {
      const dir = directory({
        ...files,
        'src/Other.ts': `import './use'\n${good}`,
        'src/Third.ts': `import './use.js'\n${good}`
      })
      const run = cli(dir, '--vendor', 'src/runtime', 'src/Other.ts', 'src/Third.ts')
      assert.match(
        run.errors,
        /^effect-derive: The files of this run import with different extensions \(src\/Other\.ts gives "", src\/Third\.ts gives "\.js"\)/
      )
      assert.strictEqual(run.status, 1)
    })
  })

  describe('--tsconfig', () => {
    const files = {
      'tsconfig.json': '{ "compilerOptions": { "strict": true, "paths": { "#model/*": ["./model/*"] } } }',
      'model/Maybe.ts': "export type Maybe<A> = { type: 'Nothing' } | { type: 'Just'; value: A }\n",
      'app/Entry.ts':
        "import type { Maybe } from '#model/Maybe.ts'\n// @derive Covariant\nexport type Entry<A> = { value: Maybe<A> }\n"
    }

    test('names the file whose options resolve imports; the default is the nearest tsconfig.json above', () => {
      const dir = directory({ ...files, 'other/tsconfig.json': '{}' })
      const inApp = cli(path.join(dir, 'app'), 'Entry.ts')
      assert.deepStrictEqual([inApp.errors, inApp.status], ['', 0])
      assert.match(inApp.read('Entry.derived.ts'), /function mapMaybe</)

      const elsewhere = cli(path.join(dir, 'other'), '../app/Entry.ts')
      assert.match(elsewhere.errors, /No Covariant instance is known for Maybe/)
      assert.strictEqual(cli(path.join(dir, 'other'), '--tsconfig', '../tsconfig.json', '../app/Entry.ts').status, 0)
    })
  })

  describe('--import-extension', () => {
    const written = (run: { read: (name: string) => string }): string =>
      /from "\.\/Good([^"]*)"/.exec(run.read('Good.derived.ts'))![1]
    const tsconfig = (compilerOptions: object): string => JSON.stringify({ compilerOptions })

    test('accepts .ts, .js and none', () => {
      for (const [extension, expected] of [
        ['.ts', '.ts'],
        ['.js', '.js'],
        ['none', '']
      ]) {
        assert.strictEqual(written(cli(directory({ 'Good.ts': good }), '--import-extension', extension, 'Good.ts')), expected) // biome-ignore format: short
      }
    })

    test('defaults to what the tsconfig.json asks for, and to .ts without one', () => {
      const cases: Array<[compilerOptions: object | null, extension: string]> = [
        [null, '.ts'],
        [{ module: 'nodenext' }, '.js'],
        [{ module: 'esnext', moduleResolution: 'nodenext' }, '.js'],
        [{ module: 'preserve', moduleResolution: 'bundler' }, ''],
        [{ module: 'commonjs' }, ''],
        [{ module: 'nodenext', rewriteRelativeImportExtensions: true }, '.ts']
      ]
      for (const [compilerOptions, extension] of cases) {
        const config: Record<string, string> =
          compilerOptions == null ? {} : { 'tsconfig.json': tsconfig(compilerOptions) }
        const run = cli(directory({ 'Good.ts': good, ...config }), 'Good.ts')
        assert.deepStrictEqual([run.errors, written(run)], ['', extension], JSON.stringify(compilerOptions))
      }
    })

    test("the file's own first relative import comes before the tsconfig.json, and the option before both", () => {
      const dir = directory({
        'Good.ts': `import './other'\n${good}`,
        'other.ts': 'export {}\n',
        'tsconfig.json': tsconfig({ module: 'nodenext' })
      })
      assert.strictEqual(written(cli(dir, 'Good.ts')), '')
      assert.strictEqual(written(cli(dir, '--import-extension', '.ts', 'Good.ts')), '.ts')
    })
  })
})
