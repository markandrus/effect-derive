import * as assert from 'node:assert'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, test } from 'node:test'

import { Project } from 'ts-morph'

import { deriveFiles, deriveSourceFile } from '../packages/effect-derive/src/derive/derive.ts'

describe('examples', () => {
  const dir = path.resolve(import.meta.dirname, '../example')
  // Everything in the directory, generated files included, as a glob on the command line would give.
  const inputs = fs
    .readdirSync(dir)
    .filter(file => file.endsWith('.ts'))
    .map(file => path.join(dir, file))
  const sources = inputs.filter(file => !file.endsWith('.derived.ts'))

  test('the checked-in .derived.ts files are up to date, and there is one for every source', () => {
    const results = deriveFiles(inputs)
    assert.strictEqual(results.length, sources.length)
    for (const result of results) {
      assert.strictEqual(fs.readFileSync(result.path, 'utf8'), result.contents, path.basename(result.path))
    }
  })

  test('test/example/derived.ts exports every one of them', () => {
    const exported = fs.readFileSync(path.join(import.meta.dirname, 'example/derived.ts'), 'utf8')
    for (const file of sources) assert.ok(exported.includes(`/${path.basename(file, '.ts')}.derived.ts'`), file)
  })

  test('the generated code has no any and no unknown', () => {
    for (const file of inputs.filter(file => file.endsWith('.derived.ts'))) {
      // But for the record of sorts of a family, which says that anything may stand for a sort.
      const code = fs.readFileSync(file, 'utf8').replace(/^export type \w+Sorts = \{ (\w+: unknown(; )?)+ \}$/gm, '')
      assert.doesNotMatch(code, /\b(any|unknown)\b/, file)
    }
    assert.match(fs.readFileSync(path.join(dir, 'Syntax.derived.ts'), 'utf8'), /^export type SyntaxSorts = \{/m)
  })

  test('the instances are marked as pure, so that a bundler can drop the unused ones', () => {
    const list = fs.readFileSync(path.join(dir, 'List.derived.ts'), 'utf8')
    assert.strictEqual(list.match(/: \/\*#__PURE__\*\/ make\w+</g)?.length, 7)
  })

  test('example/Field.ts derives only because of its @allow-unlawful directive', () => {
    const project = new Project({ useInMemoryFileSystem: true })
    const source = fs.readFileSync(path.join(dir, 'Field.ts'), 'utf8')
    assert.match(source, /^\/\/ @allow-unlawful$/m)
    const without = project.createSourceFile('/Field.ts', source.replace('// @allow-unlawful\n', ''))
    assert.throws(() => deriveSourceFile(without), /accept this with a line "\/\/ @allow-unlawful" above Field/)
  })

  test('a file derived on its own does not import the functions of another', () => {
    const [together] = deriveFiles([path.join(dir, 'Zipper.ts'), path.join(dir, 'List.ts')])
    assert.match(together.contents, /import \{ mapList, [\w, ]+ \} from "\.\/List\.derived\.ts"/)
    assert.doesNotMatch(together.contents, /ListInstances|function mapList</)
    const [alone] = deriveFiles([path.join(dir, 'Zipper.ts')])
    assert.doesNotMatch(alone.contents, /List\.derived/)
    assert.match(alone.contents, /function mapList</)
  })

  test('"out" moves the generated files, and files it matches are not read as sources', () => {
    const out = '{dir}/__generated__/{name}.derived.ts'
    const generated = path.join(dir, '__generated__', 'List.derived.ts')
    const results = deriveFiles([path.join(dir, 'List.ts'), generated, path.join(dir, 'Peano.derived.ts')], { out })
    assert.deepStrictEqual(
      results.map(result => result.path),
      [generated]
    )
    assert.match(results[0].contents, /from "\.\.\/List\.ts"/)
    assert.match(results[0].contents, /from "@markandrus\/effect-derive-runtime\/typeclass\/Covariant"/)
  })
})
