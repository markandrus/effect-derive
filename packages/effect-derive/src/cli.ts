import * as fs from 'node:fs'
import * as path from 'node:path'
import * as url from 'node:url'
import * as util from 'node:util'
import { deriveFiles, generated, outputPath } from './derive/derive.ts'
import { DeriveErrors } from './derive/errors.ts'

const usage = `\
Usage: effect-derive [options] <file.ts>...

Writes <file>.derived.ts next to every file that has a type with a "// @derive" directive. The output for one file
imports the instances that the other files given derive, so give the same files every time.

Options:
  --allow-unlawful           Treat every type as if it had a "// @allow-unlawful" directive: accept the type
                             parameter where it cannot be told from the rest of a union at runtime ("A | null",
                             "a?: A", "A | string"). The derived map then breaks the composition law
  --check                    Do not write; exit with status 1 if any output is missing, stale or left over
  --header <line>            A line to put under the first line of every output, as given; may be repeated.
                             For comments that switch your linter or formatter off for the file
  --import-extension <ext>   Extension for imports of your sources: .ts, .js or none (default: what the source
                             file's own first relative import uses; without one, what the tsconfig.json asks
                             for: .ts with allowImportingTsExtensions or rewriteRelativeImportExtensions, .js
                             with node16 to nodenext module resolution, otherwise none)
  --out <pattern>            Where to write, with {dir} and {name} for the source file's directory and name
                             (default "{dir}/{name}.derived.ts")
  --tsconfig <path>          The tsconfig.json whose compiler options resolve imports (default: the nearest one
                             in the working directory or above it)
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

  const files = expand(positionals)
  const results = deriveFiles(files, {
    importExtension: extension === 'none' ? '' : extension,
    allowUnlawful: values['allow-unlawful'],
    header: values.header,
    out: values.out,
    tsConfigFilePath: values.tsconfig ?? nearestTsconfig(process.cwd())
  })

  // Outputs of an earlier run for files that have no directive any more. They are removed, or reported by `--check`.
  const leftOver = files
    .map(file => outputPath(file, values.out))
    .filter(output => !results.some(result => result.path === output))
    .filter(output => fs.existsSync(output) && isGenerated(output))

  const foreign = results.find(result => fs.existsSync(result.path) && !isGenerated(result.path))
  if (foreign != null) {
    throw new UsageError(
      `${relative(foreign.path)} exists and was not written by this tool, so it is not overwritten; move it, or write somewhere else with --out`
    )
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
  if (results.length === 0) {
    process.stderr.write(`effect-derive: no "// @derive" directive in the ${files.length} file(s) given\n`)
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
