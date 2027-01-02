// Copies the sources of the runtime package, and its licence, into the generator package: from
// `packages/effect-derive-runtime/src` to `packages/effect-derive/src/runtime`. The copy is not committed. The
// generator needs it for two things: its own generated files import it by relative path, and `--vendor` copies from
// it into the user's project.
//
// With `--check`, the script writes nothing, and fails when the copy differs from the sources.
//
// Usage: node scripts/copy-runtime.js [--check]
import * as fs from 'node:fs'
import * as path from 'node:path'

const packages = path.resolve(import.meta.dirname, '../packages')
const from = path.join(packages, 'effect-derive-runtime')
const to = path.join(packages, 'effect-derive/src/runtime')

const args = process.argv.slice(2)
if (args.some(arg => arg !== '--check') || args.length > 1) {
  console.error('Usage: node scripts/copy-runtime.js [--check]')
  process.exit(1)
}

/** Returns the files in a directory, at any depth, as paths relative to it. */
const list = dir =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(dir, path.join(entry.parentPath, entry.name)))

/** The source of each file of the copy, by its path in the copy. */
const files = new Map([
  ...list(path.join(from, 'src')).map(file => [file, path.join(from, 'src', file)]),
  ['LICENSE.md', path.join(from, 'LICENSE.md')]
])

if (args.length === 0) {
  fs.rmSync(to, { recursive: true, force: true })
  for (const [file, source] of files) {
    fs.mkdirSync(path.dirname(path.join(to, file)), { recursive: true })
    fs.copyFileSync(source, path.join(to, file))
  }
} else {
  const copied = fs.existsSync(to) ? list(to) : []
  const stale = [
    ...[...files].filter(([file, source]) => {
      const copy = path.join(to, file)
      return !fs.existsSync(copy) || !fs.readFileSync(copy).equals(fs.readFileSync(source))
    }),
    ...copied.filter(file => !files.has(file)).map(file => [file])
  ]
  for (const [file] of stale) console.error(`stale ${path.relative(process.cwd(), path.join(to, file))}`)
  if (stale.length > 0) {
    console.error(
      'copy-runtime: the copy differs from packages/effect-derive-runtime; run "pnpm generate" to update it'
    )
    process.exit(1)
  }
}
