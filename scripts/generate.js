// Regenerates every generated file of the repository: the copy of the runtime in the generator package, and the
// `*.derived.ts` files. `pnpm generate` runs it. With `--check` (`pnpm generate:check`), it writes nothing, and fails
// when one of those files is stale.
//
// The order matters. The generator imports its own generated files, and they import the copy of the runtime, so the
// copy is made first.
//
// Usage: node scripts/generate.js [--check]
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const check = process.argv.slice(2)
if (check.some(arg => arg !== '--check') || check.length > 1) {
  console.error('Usage: node scripts/generate.js [--check]')
  process.exit(1)
}

/** Runs Node.js on a script of the repository, and stops with the script's status when it fails. */
const run = (...args) => {
  const { status } = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' })
  if (status !== 0) process.exit(status ?? 1)
}
const derive = (...args) => run('-C', 'effect-derive-source', 'packages/effect-derive/src/cli.ts', ...check, ...args)

// A checkout that was installed without scripts has no copy yet. The copy is not committed, so a missing one is not a
// stale file: `--check` makes it then, and compares it only when it exists.
const copied = fs.existsSync(path.join(root, 'packages/effect-derive/src/runtime'))
run('scripts/copy-runtime.js', ...(copied ? check : []))
// The examples and the fixtures import the runtime package, as a user's files do.
derive('example/*.ts', 'test/fixtures/*.ts')
// The generator's own files import the copy of the runtime. The generator then needs no package to run. The option
// for this (`runtime`) is not on the command line, so the files are derived with `deriveFiles`. The generator is
// imported here, and not at the top, because it cannot be loaded before the copy exists.
const { deriveFiles } = await import('../packages/effect-derive/src/index.ts')
const own = ['Doc.ts', 'Type.ts', 'Shape.ts', 'Code.ts'].map(file =>
  path.join(root, 'packages/effect-derive/src/derive', file)
)
const results = deriveFiles(own, {
  runtime: path.join(root, 'packages/effect-derive/src/runtime'),
  tsConfigFilePath: path.join(root, 'tsconfig.json')
})
if (results.length !== own.length) {
  console.error(`generate: expected a generated file for each of ${own.length} sources, and got ${results.length}`)
  process.exit(1)
}
let stale = 0
for (const result of results) {
  const file = path.relative(root, result.path)
  if (check.length === 0) {
    fs.writeFileSync(result.path, result.contents)
    console.log(`wrote ${file}`)
  } else if (!fs.existsSync(result.path) || fs.readFileSync(result.path, 'utf8') !== result.contents) {
    console.error(`stale ${file}`)
    stale++
  }
}
if (stale > 0) {
  console.error('generate: run `pnpm generate` to update these')
  process.exit(1)
}
