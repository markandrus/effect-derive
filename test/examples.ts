import * as assert from 'node:assert'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, test } from 'node:test'

import { type Options, deriveFiles, outputPath } from '../src/derive/derive.ts'

describe('examples', () => {
  const dir = path.resolve(import.meta.dirname, '../example')
  const runtime = path.resolve(import.meta.dirname, '../src/*.ts')
  // Everything in a directory, generated files included, as a glob on the command line would give.
  const inputs = (dir: string): Array<string> =>
    fs
      .readdirSync(dir)
      .filter(file => file.endsWith('.ts'))
      .map(file => path.join(dir, file))

  // The runs of `pnpm generate`: example/lax holds what only derives with the lax option, and example/trampoline
  // holds what the other value of the recursion option gives for the same sources.
  const trampoline = path.join(dir, 'trampoline')
  const runs: Array<[dir: string, options: Options, outputs: number]> = [
    [dir, { runtime }, 23],
    [path.join(dir, 'lax'), { runtime, allowUnlawful: true }, 1],
    [dir, { runtime, recursion: 'trampoline', out: path.join(trampoline, '{name}.derived.ts') }, 23],
    [
      path.join(dir, 'lax'),
      { runtime, recursion: 'trampoline', allowUnlawful: true, out: path.join(trampoline, 'lax', '{name}.derived.ts') },
      1
    ]
  ]
  for (const [from, options, outputs] of runs) {
    const where = path.relative(path.dirname(dir), path.dirname(outputPath(path.join(from, 'x.ts'), options.out)))
    test(`the checked-in .derived.ts files are up to date, in ${where}`, () => {
      const results = deriveFiles(inputs(from), options)
      assert.strictEqual(results.length, outputs)
      for (const result of results) {
        assert.strictEqual(fs.readFileSync(result.path, 'utf8'), result.contents, path.basename(result.path))
      }
    })
  }

  test('the only warnings are about Parcel in trampoline mode, where it recurs through the instances of Box', () => {
    const warned = runs.map(([from, options]) =>
      deriveFiles(inputs(from), options).flatMap(result =>
        result.warnings.map(
          warning => `${path.basename(result.path)}: ${/^\S+ .*? make \w+/.exec(warning.message)?.[0]}`
        )
      )
    )
    const sites = ['Padded.content:', 'Parcel.inside:']
    assert.deepStrictEqual(warned, [
      [],
      [],
      ['Covariant', 'Foldable', 'Traversable'].flatMap(cls =>
        sites.map(site => `Parcel.derived.ts: ${site} --recursion trampoline does not make ${cls}`)
      ),
      []
    ])
  })

  test('both recursion modes export the same instances, with the same types', () => {
    // But for the step functions that trampoline mode exports for other files (see Forest.ts, Ping.ts and Pong.ts),
    // and for those that it builds the instances of a base functor from as well.
    const exportsOf = (file: string): Array<string> =>
      fs
        .readFileSync(file, 'utf8')
        .split('\n\n')
        .filter(chunk => chunk.startsWith('export ') && !chunk.startsWith('export function '))
        .map(chunk => chunk.replace(/, (map|traverse)\w+_KK\)/g, ')'))
    const stepFunctions: Array<string> = []
    for (const file of fs.readdirSync(dir).filter(file => file.endsWith('.derived.ts'))) {
      assert.deepStrictEqual(exportsOf(path.join(trampoline, file)), exportsOf(path.join(dir, file)), file)
      assert.doesNotMatch(fs.readFileSync(path.join(dir, file), 'utf8'), /export function|KK|Bounce/, file)
      for (const [, name] of fs.readFileSync(path.join(trampoline, file), 'utf8').matchAll(/export function (\w+)/g)) {
        stepFunctions.push(`${file}: ${name}`)
      }
    }
    assert.deepStrictEqual(stepFunctions, [
      'List.derived.ts: mapList_KK',
      'List.derived.ts: reduceList_KK',
      'List.derived.ts: traverseList_KK',
      'Ping.derived.ts: mapPing_K',
      'Ping.derived.ts: reducePing_K',
      'Ping.derived.ts: traversePing_K',
      'Pong.derived.ts: mapPong_K',
      'Pong.derived.ts: reducePong_K',
      'Pong.derived.ts: traversePong_K'
    ])
  })

  test('the generated code has no any and no unknown, in either mode', () => {
    for (const from of [dir, path.join(dir, 'lax'), trampoline, path.join(trampoline, 'lax')]) {
      for (const file of fs.readdirSync(from).filter(file => file.endsWith('.derived.ts'))) {
        assert.doesNotMatch(fs.readFileSync(path.join(from, file), 'utf8'), /\b(any|unknown)\b/, file)
      }
    }
  })

  test('example/lax does not derive without the lax option', () => {
    assert.throws(
      () => deriveFiles(inputs(path.join(dir, 'lax')), { runtime }),
      /run with --allow-unlawful to accept this/
    )
  })

  test('a file derived on its own does not import the instances of another', () => {
    const [together] = deriveFiles([path.join(dir, 'Zipper.ts'), path.join(dir, 'List.ts')], { runtime })
    assert.match(together.contents, /import \{ ListInstances \} from "\.\/List\.derived\.ts"/)
    const [alone] = deriveFiles([path.join(dir, 'Zipper.ts')], { runtime })
    assert.doesNotMatch(alone.contents, /ListInstances/)
    assert.match(alone.contents, /function mapList</)
  })

  test('"out" moves the generated files, and files it matches are not read as sources', () => {
    const out = '{dir}/__generated__/{name}.derived.ts'
    const generated = path.join(dir, '__generated__', 'List.derived.ts')
    const results = deriveFiles([path.join(dir, 'List.ts'), generated, path.join(dir, 'Peano.derived.ts')], {
      runtime,
      out
    })
    assert.deepStrictEqual(
      results.map(result => result.path),
      [generated]
    )
    assert.match(results[0].contents, /from "\.\.\/List\.ts"/)
    assert.match(results[0].contents, /from "\.\.\/\.\.\/src\/typeclass\/Covariant\.ts"/)
  })
})
