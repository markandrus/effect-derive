import * as assert from 'node:assert'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, test } from 'node:test'

import { type Options, deriveFiles } from '../src/derive/derive.ts'

describe('examples', () => {
  const dir = path.resolve(import.meta.dirname, '../example')
  const runtime = path.resolve(import.meta.dirname, '../src/*.ts')
  // Everything in a directory, generated files included, as a glob on the command line would give.
  const inputs = (dir: string): Array<string> =>
    fs
      .readdirSync(dir)
      .filter(file => file.endsWith('.ts'))
      .map(file => path.join(dir, file))

  // The runs of `pnpm generate`: example/lax holds what only derives with --allow-unlawful.
  const runs: Array<[dir: string, options: Options, outputs: number]> = [
    [dir, { runtime }, 22],
    [path.join(dir, 'lax'), { runtime, allowUnlawful: true }, 1]
  ]
  for (const [from, options, outputs] of runs) {
    test(`the checked-in .derived.ts files are up to date, in ${path.relative(path.dirname(dir), from)}`, () => {
      const results = deriveFiles(inputs(from), options)
      assert.strictEqual(results.length, outputs)
      for (const result of results) {
        assert.strictEqual(fs.readFileSync(result.path, 'utf8'), result.contents, path.basename(result.path))
      }
    })
  }

  test('the generated code has no any and no unknown', () => {
    for (const from of [dir, path.join(dir, 'lax')]) {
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
