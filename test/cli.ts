import * as assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, test } from 'node:test'

describe('the command line', () => {
  const root = path.resolve(import.meta.dirname, '..')
  const cli = (...args: Array<string>) =>
    spawnSync(process.execPath, ['src/cli.ts', '--runtime', './src/*.ts', ...args], { cwd: root, encoding: 'utf8' })

  test('--recursion chooses the mode', () => {
    const out = ['--out', 'example/trampoline/{name}.derived.ts']
    const run = cli('--check', '--recursion', 'trampoline', ...out, 'example/EvenOdd.ts')
    assert.strictEqual(run.status, 0, run.stderr)
    // The same check for another mode finds that output stale.
    const other = cli('--check', '--recursion', 'recursive', ...out, 'example/EvenOdd.ts')
    assert.strictEqual(other.status, 1)
    assert.match(other.stderr, /stale example\/trampoline\/EvenOdd\.derived\.ts/)
  })

  test('--recursion with an unknown mode is an error', () => {
    const run = cli('--recursion', 'stack', 'example/List.ts')
    assert.strictEqual(run.status, 1)
    assert.match(run.stderr, /effect-derive: Unknown recursion mode "stack"; expected one of recursive, trampoline/)
  })

  test('a warning goes to stderr, once, and the files are written; with --fail-on-warning it is an error', () => {
    const dir = fs.mkdtempSync(path.join(root, 'test', '.tmp-'))
    try {
      // Foo recurs through the List of the other file, which makes the tool generate both files twice.
      const list = path.join(dir, 'List.ts')
      fs.writeFileSync(
        list,
        "// @derive Covariant\nexport type List<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: List<A> }\n"
      )
      const file = path.join(dir, 'Foo.ts')
      fs.writeFileSync(
        file,
        'import type { List } from "./List.ts"\n// @instance Covariant Bag from "./Foo.ts#Mine"\n// @derive Covariant\nexport type Foo<A> = { a: A; next: Bag<Foo<A>>; kids: List<Foo<A>> }\nexport declare class Bag<A> { a: A }\n'
      )
      const derived = path.join(dir, 'Foo.derived.ts')
      const warning =
        /^effect-derive: warning: Foo\.next: --recursion trampoline does not make Covariant stack-safe here\. [^\n]*\n {4}at [^\n]*Foo\.ts:4$/gm

      const failing = cli('--recursion', 'trampoline', '--fail-on-warning', list, file)
      assert.strictEqual(failing.status, 1)
      assert.match(
        failing.stderr,
        /^effect-derive: Foo\.next: --recursion trampoline does not make Covariant stack-safe here\./m
      )
      assert.doesNotMatch(failing.stderr, /effect-derive: warning:/)
      assert.ok(!fs.existsSync(derived))

      const run = cli('--recursion', 'trampoline', list, file)
      assert.strictEqual(run.status, 0, run.stderr)
      assert.strictEqual(run.stderr.match(warning)?.length, 1)
      assert.strictEqual(run.stderr.match(/effect-derive: warning:/g)?.length, 1)
      assert.match(run.stdout, /^wrote .*Foo\.derived\.ts$/m)
      assert.match(fs.readFileSync(derived, 'utf8'), /Mine\.map\(self\.next, /)

      // Checking warns as well, and a warning does not make the output stale.
      const check = cli('--check', '--recursion', 'trampoline', list, file)
      assert.strictEqual(check.status, 0, check.stderr)
      assert.strictEqual(check.stderr.match(warning)?.length, 1)

      // Recursive mode has nothing to warn about, with or without --fail-on-warning.
      const recursive = cli('--check', '--fail-on-warning', list, file)
      assert.strictEqual(recursive.status, 1)
      assert.match(recursive.stderr, /^stale /m)
      assert.doesNotMatch(recursive.stderr, /effect-derive: warning:|stack-safe/)
    } finally {
      fs.rmSync(dir, { recursive: true })
    }
  })

  test('an option that does not exist is an error, as are the former names of two that do', () => {
    for (const option of ['--lax', '--strict', '--nonsense']) {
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
})
