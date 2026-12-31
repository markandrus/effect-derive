import * as fs from 'node:fs'
import * as path from 'node:path'
import * as url from 'node:url'
import * as util from 'node:util'
import { defaultOut, deriveFiles, generated, isOutput, outputPath } from './derive/derive.ts'
import { DeriveErrors } from './derive/errors.ts'
import { isVendored } from './derive/vendor.ts'

const usage = `\
Usage: effect-derive [options] <file.ts>...

Writes <file>.derived.ts next to every file that has a type with a "// @derive" directive. A generated file imports
the functions that the other files of the run derive, so give the same files on every run.

Options:
  --allow-unlawful           Treat every type as if it had a "// @allow-unlawful" directive
  --check                    Write nothing; exit with status 1 if a generated file is missing, stale or left over
  --header <line>            Add a line below the first line of every generated file; may be repeated
  --import-extension <ext>   The extension for imports of your sources: .ts, .js or none (default: the extension
                             of the source file's own relative imports, or else the one your tsconfig.json needs)
  --out <pattern>            The path of the generated file, with {dir} and {name} for the directory and the name
                             of the source file (default "{dir}/{name}.derived.ts")
  --tsconfig <path>          The tsconfig.json whose compiler options resolve imports (default: the nearest one)
  --vendor <dir>             Copy the modules of the runtime that the generated files import into this directory,
                             as TypeScript sources, and import them from there by relative path
  --help                     Print this
  --version                  Print the version
`

const parse = (args: Array<string>) =>
  util.parseArgs({
    args,
    allowPositionals: true,
    options: {
      'allow-unlawful': { type: 'boolean' },
      check: { type: 'boolean' },
      header: { type: 'string', multiple: true },
      help: { type: 'boolean', short: 'h' },
      'import-extension': { type: 'string' },
      out: { type: 'string' },
      tsconfig: { type: 'string' },
      vendor: { type: 'string' },
      version: { type: 'boolean' }
    }
  })

/** An error in the command-line arguments. It is reported as one line, without a stack trace. */
class UsageError extends Error {}

/**
 * Returns the files that the arguments name. Each argument is a file, or a glob pattern that the shell did not expand
 * (because it was quoted, for example). Throws a `UsageError` for a directory and for an argument that matches no file.
 */
function expand(patterns: Array<string>): Array<string> {
  return patterns.flatMap(pattern => {
    const stat = fs.statSync(pattern, { throwIfNoEntry: false })
    if (stat?.isFile()) return [pattern]
    if (stat?.isDirectory()) {
      throw new UsageError(`${pattern} is a directory; give files, or a pattern such as '${pattern}/**/*.ts'`)
    }
    const files = /[*?[{]/.test(pattern) ? fs.globSync(pattern) : []
    if (files.length === 0) throw new UsageError(`No such file: ${pattern}`)
    return files.sort()
  })
}

/**
 * Returns the path of the `tsconfig.json` in the directory `from`, or in the nearest directory above it that has one.
 */
function nearestTsconfig(from: string): string | undefined {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'tsconfig.json')
    if (fs.existsSync(candidate)) return candidate
    if (dir === path.dirname(dir)) return undefined
  }
}

/** Returns whether a file starts with the first line that this tool writes. */
const isGenerated = (file: string): boolean => fs.readFileSync(file, 'utf8').startsWith(generated)

/**
 * Returns the files in the directory of `--vendor` that an earlier run copied there, at any depth. Any other file in
 * the directory is the user's own, and the tool leaves it alone.
 */
function vendoredIn(dir: string): Array<string> {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.join(entry.parentPath, entry.name))
    .filter(file => isVendored(fs.readFileSync(file, 'utf8')))
    .sort()
}

const relative = (file: string): string => path.relative(process.cwd(), file) || '.'

function run(argv: Array<string>): number {
  let parsed: ReturnType<typeof parse>
  try {
    parsed = parse(argv)
  } catch (error) {
    if (!(error instanceof TypeError && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS'))) throw error
    // Keep only the first sentence of Node's message. The rest explains how to pass a file whose name starts with a
    // dash.
    throw new UsageError(`${error.message.split('. ')[0]}; --help lists the options`)
  }
  const { positionals, values } = parsed

  if (values.version) {
    const manifest = fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')
    process.stdout.write(`${JSON.parse(manifest).version}\n`)
    return 0
  }
  if (values.help || positionals.length === 0) {
    process.stdout.write(usage)
    return values.help ? 0 : 1
  }

  const extension = values['import-extension']
  if (extension != null && !['.ts', '.js', 'none'].includes(extension)) {
    throw new UsageError(`--import-extension must be ".ts", ".js" or "none", not "${extension}"`)
  }
  if (values.tsconfig != null && !fs.existsSync(values.tsconfig)) {
    throw new UsageError(`No such file: ${values.tsconfig}`)
  }

  const vendorDir = values.vendor == null ? undefined : path.resolve(values.vendor)
  if (vendorDir != null && fs.statSync(vendorDir, { throwIfNoEntry: false })?.isFile()) {
    throw new UsageError(`${values.vendor} is a file; --vendor takes a directory`)
  }

  const files = expand(positionals)
  // `deriveFiles` does not read a file whose path matches the output pattern, which is how `src/**/*.ts` leaves out the
  // generated files. A file that this tool did not write, and whose path matches all the same, is a source that the
  // user expects to be read, so the user is told that it is not.
  const outputs = files.filter(file => isOutput(file, values.out))
  for (const file of outputs.filter(output => !isGenerated(output))) {
    process.stderr.write(
      `effect-derive: skipped ${relative(file)}: its path matches the output pattern "${values.out ?? defaultOut}", so it is taken for a generated file and is not read. Rename it, or give another pattern with --out\n`
    )
  }
  const results = deriveFiles(files, {
    importExtension: extension === 'none' ? '' : extension,
    allowUnlawful: values['allow-unlawful'],
    header: values.header,
    out: values.out,
    tsConfigFilePath: values.tsconfig ?? nearestTsconfig(process.cwd()),
    vendor: values.vendor
  })
  const written = new Set(results.map(result => result.path))
  /** Returns whether a result is a copy of a file of the runtime, and not a generated file. */
  const isCopy = (file: string): boolean => vendorDir != null && !path.relative(vendorDir, file).startsWith('..')

  // Files of an earlier run that this run does not write: the output of a source that has no directive any more, and
  // a copy of a runtime module that no generated file needs any more. They are removed, or reported by `--check`.
  const leftOver = [
    ...files
      .map(file => outputPath(file, values.out))
      .filter(output => !written.has(output) && fs.existsSync(output) && isGenerated(output)),
    ...(vendorDir == null ? [] : vendoredIn(vendorDir).filter(file => !written.has(file)))
  ]

  for (const { path: file } of results) {
    if (!fs.existsSync(file)) continue
    if (isCopy(file) && !isVendored(fs.readFileSync(file, 'utf8'))) {
      throw new UsageError(
        `${relative(file)} exists and was not copied there by --vendor, so it is not overwritten; move it, or give --vendor another directory`
      )
    }
    if (!isCopy(file) && !isGenerated(file)) {
      throw new UsageError(
        `${relative(file)} exists and was not written by this tool, so it is not overwritten; move it, or write somewhere else with --out`
      )
    }
  }

  if (values.check) {
    const stale = results.filter(
      result => !fs.existsSync(result.path) || fs.readFileSync(result.path, 'utf8') !== result.contents
    )
    for (const result of stale) process.stderr.write(`stale ${relative(result.path)}\n`)
    for (const output of leftOver) process.stderr.write(`left over ${relative(output)}\n`)
    if (stale.length + leftOver.length === 0) return 0
    process.stderr.write('effect-derive: run again without --check to update these\n')
    return 1
  }

  for (const result of results) {
    fs.mkdirSync(path.dirname(result.path), { recursive: true })
    fs.writeFileSync(result.path, result.contents)
    process.stdout.write(`wrote ${relative(result.path)}\n`)
  }
  for (const output of leftOver) {
    fs.rmSync(output)
    process.stdout.write(`removed ${relative(output)}\n`)
  }
  const read = files.length - outputs.length
  if (results.length === 0 && read > 0) {
    process.stderr.write(`effect-derive: no "// @derive" directive in the ${read} file(s) read\n`)
  }
  if (read === 0) {
    process.stderr.write('effect-derive: every file given matches the output pattern, so no file was read\n')
  }
  return 0
}

export function main(argv = process.argv.slice(2)): void {
  try {
    process.exitCode = run(argv)
  } catch (error) {
    process.exitCode = 1
    if (error instanceof DeriveErrors) {
      for (const { reason, file, line, column } of error.errors) {
        const at = file == null ? '' : `\n    at ${relative(file)}:${line}:${column}`
        process.stderr.write(`effect-derive: ${reason}${at}\n`)
      }
    } else if (error instanceof UsageError) {
      process.stderr.write(`effect-derive: ${error.message}\n`)
    } else {
      // Any other error, such as a file that cannot be read or written. Print its message without the stack trace.
      process.stderr.write(`effect-derive: ${error instanceof Error ? error.message : String(error)}\n`)
    }
  }
}

if (import.meta.url.startsWith('file:') && process.argv[1] === url.fileURLToPath(import.meta.url)) {
  main()
}
