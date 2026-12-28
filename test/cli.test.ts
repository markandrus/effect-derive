import * as assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { describe, test } from 'node:test'

describe('the command line', () => {
  const root = path.resolve(import.meta.dirname, '..')
  const script = path.join(root, 'packages/effect-derive/src/cli.ts')
  const cli = (...args: Array<string>) =>
    spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' })

  test('an option that does not exist is an error', () => {
    for (const option of ['--lax', '--runtime', '--default-over', '--nonsense']) {
      const run = cli(option, 'example/List.ts')
      assert.strictEqual(run.status, 1)
      assert.match(run.stderr, new RegExp(`^effect-derive: Unknown option '${option}'; --help lists the options$`, 'm'))
      assert.doesNotMatch(run.stderr, /\n {4}at /)
    }
  })

  test('--help prints what README.md shows', () => {
    const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8')
    const shown = /```\n(Usage: [\s\S]*?)```/.exec(readme)![1]
    assert.strictEqual(cli('--help').stdout, shown)
  })

  test('--version prints the version of the package', () => {
    const { version } = JSON.parse(fs.readFileSync(path.join(root, 'packages/effect-derive/package.json'), 'utf8'))
    assert.strictEqual(cli('--version').stdout, `${version}\n`)
  })

  /** Node's own warnings, about running TypeScript and about fs.globSync, are not the tool's. */
  const withoutWarnings = (stderr: string): string =>
    stderr.replace(/^\(node:\d+\) ExperimentalWarning: .*\n|^\(Use `node --trace-warnings.*\n/gm, '')

  /** Run in a directory of its own, with these files in it. */
  const inDirectory = (files: Record<string, string>, ...args: Array<string>) => {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'effect-derive-'))
    for (const [name, contents] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
      fs.writeFileSync(path.join(dir, name), contents)
    }
    const run = spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' })
    const list = (): Array<string> => fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()
    return { ...run, dir, list, errors: withoutWarnings(run.stderr) }
  }

  const good = '// @derive Covariant\nexport type Good<A> = { a: A }\n'

  describe('mistakes in how it is called are one line each, without a stack trace', () => {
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
        const run = inDirectory({ 'Good.ts': good, 'sub/Other.ts': good }, ...args)
        assert.strictEqual(run.errors, message)
        assert.strictEqual(run.status, 1)
        assert.deepStrictEqual(run.list(), ['Good.ts', 'sub', 'sub/Other.ts'])
      })
    }
  })

  test('a pattern in quotes is expanded, and generated files it matches are not read as sources', () => {
    const files = { 'src/A.ts': good, 'src/deep/B.ts': good, 'src/Plain.ts': 'export const x = 1\n' }
    const first = inDirectory(files, 'src/**/*.ts')
    assert.strictEqual(first.stdout, 'wrote src/A.derived.ts\nwrote src/deep/B.derived.ts\n')
    assert.strictEqual(first.status, 0)
    const check = () =>
      spawnSync(process.execPath, [script, '--check', 'src/**/*.ts'], { cwd: first.dir, encoding: 'utf8' })
    assert.strictEqual(check().status, 0)
    fs.appendFileSync(path.join(first.dir, 'src/A.derived.ts'), '\n')
    fs.rmSync(path.join(first.dir, 'src/deep/B.derived.ts'))
    const again = check()
    assert.strictEqual(again.status, 1)
    assert.strictEqual(
      withoutWarnings(again.stderr),
      'stale src/A.derived.ts\nstale src/deep/B.derived.ts\neffect-derive: run again without --check to update these\n'
    )
  })

  test('--import-extension accepts .ts, .js and none', () => {
    for (const [extension, written] of [
      ['.ts', './Good.ts'],
      ['.js', './Good.js'],
      ['none', './Good']
    ]) {
      const run = inDirectory({ 'Good.ts': good }, '--import-extension', extension, 'Good.ts')
      assert.strictEqual(run.status, 0)
      assert.match(fs.readFileSync(path.join(run.dir, 'Good.derived.ts'), 'utf8'), new RegExp(`from "${written}"\n`))
    }
  })

  test('every error of a run is reported, with the place relative to where it runs, and nothing is written', () => {
    const run = inDirectory(
      {
        'Good.ts': good,
        'src/Bad.ts':
          '// @derive Covariant\nexport type One<A> = { s: WeakSet<A> }\n// @derive Covariant\nexport type Two<A> = {\n  ok: A\n  test: (a: A) => boolean\n}\n',
        'src/Worse.ts': '// @derrive Covariant\nexport type Three<A> = { a: A }\n'
      },
      'Good.ts',
      'src/Bad.ts',
      'src/Worse.ts'
    )
    assert.strictEqual(run.status, 1)
    assert.strictEqual(run.stdout, '')
    const errors = run.errors.split(/^(?=effect-derive: )/m)
    assert.strictEqual(errors.length, 3)
    assert.match(
      errors[0],
      /^effect-derive: No Covariant instance is known for WeakSet\.[\s\S]*\n {4}at src\/Bad\.ts:2:27\n$/
    )
    assert.match(errors[1], /^effect-derive: [^\n]*function parameter[^\n]*\n {4}at src\/Bad\.ts:6:\d+\n$/)
    assert.strictEqual(
      errors[2],
      'effect-derive: Unknown directive "@derrive"; did you mean "@derive"?\n    at src/Worse.ts:1:1\n'
    )
    assert.deepStrictEqual(run.list(), ['Good.ts', 'src', 'src/Bad.ts', 'src/Worse.ts'])
  })

  test('--allow-unlawful accepts for every type what the directive accepts for one', () => {
    const files = { 'Field.ts': '// @derive Functor\nexport type Field<A> = { value: A | null }\n' }
    const without = inDirectory(files, 'Field.ts')
    assert.strictEqual(without.status, 1)
    assert.match(without.errors, /"A \| null" is not a lawful functor position/)
    const run = inDirectory(files, '--allow-unlawful', 'Field.ts')
    assert.strictEqual(run.status, 0)
    assert.match(
      fs.readFileSync(path.join(run.dir, 'Field.derived.ts'), 'utf8'),
      /self\.value === null \? null : f\(self\.value\)/
    )
  })

  test('a run that finds no directive says so, and succeeds', () => {
    const run = inDirectory({ 'A.ts': 'export type A = 1\n', 'B.ts': 'export type B = 2\n' }, 'A.ts', 'B.ts')
    assert.strictEqual(run.status, 0)
    assert.strictEqual(run.errors, 'effect-derive: no "// @derive" directive in the 2 file(s) given\n')
    assert.strictEqual(inDirectory({ 'A.ts': 'export type A = 1\n' }, '--check', 'A.ts').errors, '')
  })

  test('two sources with one output are an error, and nothing is written', () => {
    const run = inDirectory({ 'a/X.ts': good, 'b/X.ts': good }, '--out', 'gen/{name}.ts', 'a/X.ts', 'b/X.ts')
    assert.strictEqual(run.status, 1)
    assert.match(run.errors, /a\/X\.ts and b\/X\.ts would both be written to gen\/X\.ts/)
    assert.deepStrictEqual(run.list(), ['a', 'a/X.ts', 'b', 'b/X.ts'])
  })

  test('a file given twice is read once', () => {
    assert.strictEqual(inDirectory({ 'Good.ts': good }, 'Good.ts', '*.ts').stdout, 'wrote Good.derived.ts\n')
  })

  test('a file that the tool did not write is not overwritten', () => {
    const run = inDirectory({ 'Good.ts': good, 'Good.derived.ts': 'export const mine = 1\n' }, 'Good.ts')
    assert.strictEqual(run.status, 1)
    assert.match(run.errors, /Good\.derived\.ts exists and was not written by this tool/)
    assert.strictEqual(fs.readFileSync(path.join(run.dir, 'Good.derived.ts'), 'utf8'), 'export const mine = 1\n')
  })

  describe('an output whose source has no directive any more', () => {
    const derived = (dir: string): string => path.join(dir, 'Good.derived.ts')
    const rerun = (dir: string, ...args: Array<string>) =>
      spawnSync(process.execPath, [script, ...args, 'Good.ts'], { cwd: dir, encoding: 'utf8' })

    test('fails --check, which says how to update', () => {
      const { dir } = inDirectory({ 'Good.ts': good }, 'Good.ts')
      assert.strictEqual(rerun(dir, '--check').status, 0)
      fs.writeFileSync(path.join(dir, 'Good.ts'), 'export type Good<A> = { a: A }\n')
      const check = rerun(dir, '--check')
      assert.strictEqual(check.status, 1)
      assert.strictEqual(
        withoutWarnings(check.stderr),
        'left over Good.derived.ts\neffect-derive: run again without --check to update these\n'
      )
      assert.ok(fs.existsSync(derived(dir)))
    })

    test('is removed by a run without --check, if the tool wrote it', () => {
      const { dir } = inDirectory({ 'Good.ts': good }, 'Good.ts')
      fs.writeFileSync(path.join(dir, 'Good.ts'), 'export type Good<A> = { a: A }\n')
      const run = rerun(dir)
      assert.strictEqual(run.status, 0)
      assert.match(run.stdout, /^removed Good\.derived\.ts\n$/)
      assert.ok(!fs.existsSync(derived(dir)))
    })

    test('is left alone if it is not a generated file', () => {
      const { dir } = inDirectory({ 'Good.ts': 'export type Good = 1\n', 'Good.derived.ts': 'export const mine = 1\n' })
      assert.strictEqual(rerun(dir, '--check').status, 0)
      assert.strictEqual(rerun(dir).status, 0)
      assert.strictEqual(fs.readFileSync(derived(dir), 'utf8'), 'export const mine = 1\n')
    })
  })

  describe('the tsconfig.json whose options resolve imports', () => {
    const files = {
      'tsconfig.json': '{ "compilerOptions": { "strict": true, "paths": { "#model/*": ["./model/*"] } } }',
      'model/Maybe.ts': "export type Maybe<A> = { type: 'Nothing' } | { type: 'Just'; value: A }\n",
      'app/Entry.ts':
        "import type { Maybe } from '#model/Maybe.ts'\n// @derive Covariant\nexport type Entry<A> = { value: Maybe<A> }\n"
    }

    test('is the nearest one above the working directory, when --tsconfig is not given', () => {
      const { dir } = inDirectory(files)
      const run = spawnSync(process.execPath, [script, 'Entry.ts'], { cwd: path.join(dir, 'app'), encoding: 'utf8' })
      assert.strictEqual(withoutWarnings(run.stderr), '')
      assert.match(fs.readFileSync(path.join(dir, 'app/Entry.derived.ts'), 'utf8'), /function mapMaybe</)
    })

    test('is needed for an import that only its paths explain', () => {
      const { 'tsconfig.json': _, ...withoutIt } = files
      const run = inDirectory(withoutIt, 'app/Entry.ts')
      assert.strictEqual(run.status, 1)
      assert.match(run.errors, /No Covariant instance is known for Maybe/)
    })
  })

  describe('the extension of the imports of a source file that has no relative import', () => {
    const written = (run: { dir: string }): string =>
      /from "\.\/Good([^"]*)"/.exec(fs.readFileSync(path.join(run.dir, 'Good.derived.ts'), 'utf8'))![1]
    const tsconfig = (compilerOptions: object): string => JSON.stringify({ compilerOptions })

    test('is what the compiler options of the tsconfig.json ask for', () => {
      const cases: Array<[compilerOptions: object, extension: string]> = [
        [{ module: 'nodenext' }, '.js'],
        [{ module: 'node16' }, '.js'],
        [{ module: 'node18' }, '.js'],
        [{ module: 'node20' }, '.js'],
        [{ module: 'esnext', moduleResolution: 'nodenext' }, '.js'],
        [{ module: 'preserve', moduleResolution: 'bundler' }, ''],
        [{ module: 'preserve' }, ''],
        [{ module: 'commonjs', moduleResolution: 'node10' }, ''],
        [{ module: 'nodenext', allowImportingTsExtensions: true, noEmit: true }, '.ts'],
        [{ module: 'nodenext', rewriteRelativeImportExtensions: true }, '.ts'],
        [{ module: 'preserve', moduleResolution: 'bundler', allowImportingTsExtensions: true, noEmit: true }, '.ts']
      ]
      for (const [compilerOptions, extension] of cases) {
        const run = inDirectory({ 'Good.ts': good, 'tsconfig.json': tsconfig(compilerOptions) }, 'Good.ts')
        assert.strictEqual(run.errors, '', JSON.stringify(compilerOptions))
        assert.strictEqual(written(run), extension, JSON.stringify(compilerOptions))
      }
    })

    test('is read from the tsconfig.json that --tsconfig names, and from what it extends', () => {
      const run = inDirectory(
        {
          'Good.ts': good,
          'tsconfig.json': tsconfig({ module: 'preserve', moduleResolution: 'bundler' }),
          'config/base.json': tsconfig({ module: 'nodenext' }),
          'config/tsconfig.build.json': JSON.stringify({ extends: './base.json' })
        },
        '--tsconfig',
        'config/tsconfig.build.json',
        'Good.ts'
      )
      assert.strictEqual(written(run), '.js')
    })

    test('is .ts without a tsconfig.json', () => {
      assert.strictEqual(written(inDirectory({ 'Good.ts': good }, 'Good.ts')), '.ts')
    })

    test("gives way to the file's own first relative import, and both to --import-extension", () => {
      const files = {
        'Good.ts': `import './other'\n${good}`,
        'other.ts': 'export {}\n',
        'tsconfig.json': tsconfig({ module: 'nodenext' })
      }
      assert.strictEqual(written(inDirectory(files, 'Good.ts')), '')
      assert.strictEqual(written(inDirectory(files, '--import-extension', '.ts', 'Good.ts')), '.ts')
      const plain = { 'Good.ts': good, 'tsconfig.json': tsconfig({ module: 'nodenext' }) }
      assert.strictEqual(written(inDirectory(plain, '--import-extension', 'none', 'Good.ts')), '')
    })
  })
})
