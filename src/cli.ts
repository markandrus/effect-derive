import * as fs from 'node:fs'
import * as path from 'node:path'
import * as url from 'node:url'
import * as util from 'node:util'

import { DeriveError } from './derive/analyze.ts'
import type { Recursion } from './derive/backend/index.ts'
import { deriveFiles } from './derive/derive.ts'

const usage = `\
Usage: effect-derive [options] <file.ts>...

Writes <file>.derived.ts next to every file that has a type with a "// @derive" directive. The output for one file
imports the instances that the other files given derive, so give the same files every time.

Options:
  --allow-unlawful           Accept the type parameter where it cannot be told from the rest of a union at runtime:
                             "A | null", "a?: A", "A | string". The derived map then breaks the composition law
  --check                    Do not write; exit with status 1 if any output is missing or stale
  --default-hole <which>     The type parameter that @derive without "over" means: first or last (default)
  --fail-on-warning          Treat warnings as errors: write nothing and exit with status 1
  --import-extension <ext>   Extension for imports of your sources: .ts, .js or none (default: what the source
                             file's own first relative import uses, or .ts)
  --out <pattern>            Where to write, with {dir} and {name} for the source file's directory and name
                             (default "{dir}/{name}.derived.ts")
  --recursion <how>          How the derived functions and the recursion schemes recurse: recursive, on the call
                             stack (default), or trampoline, which is stack-safe on deep structures
  --runtime <pattern>        Where to import type classes from (default "@markandrus/effect-derive/*")
  --tsconfig <path>          Use this tsconfig.json's compiler options to resolve imports
`

const parse = (args: Array<string>) =>
  util.parseArgs({
    args,
    allowPositionals: true,
    options: {
      'allow-unlawful': { type: 'boolean' },
      check: { type: 'boolean' },
      'default-hole': { type: 'string' },
      'fail-on-warning': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      'import-extension': { type: 'string' },
      out: { type: 'string' },
      recursion: { type: 'string' },
      runtime: { type: 'string' },
      tsconfig: { type: 'string' }
    }
  })

export function main(argv = process.argv.slice(2)): void {
  let parsed: ReturnType<typeof parse>
  try {
    parsed = parse(argv)
  } catch (error) {
    if (!(error instanceof TypeError && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS'))) throw error
    // Node goes on to say how to pass a file whose name starts with a dash.
    process.stderr.write(`effect-derive: ${error.message.split('. ')[0]}; --help lists the options\n`)
    process.exitCode = 1
    return
  }
  const { positionals, values } = parsed

  if (values.help || positionals.length === 0) {
    process.stdout.write(usage)
    process.exitCode = values.help ? 0 : 1
    return
  }

  const extension = values['import-extension']
  const defaultHole = values['default-hole']
  if (defaultHole != null && defaultHole !== 'first' && defaultHole !== 'last') {
    process.stderr.write(`effect-derive: --default-hole must be "first" or "last", not "${defaultHole}"\n`)
    process.exitCode = 1
    return
  }
  let results: ReturnType<typeof deriveFiles>
  try {
    results = deriveFiles(positionals, {
      runtime: values.runtime,
      importExtension: extension === 'none' ? '' : extension,
      defaultHole,
      allowUnlawful: values['allow-unlawful'],
      out: values.out,
      // Checked by deriveFiles, which names the modes there are.
      recursion: values.recursion as Recursion | undefined,
      failOnWarning: values['fail-on-warning'],
      tsConfigFilePath: values.tsconfig
    })
  } catch (error) {
    if (!(error instanceof DeriveError)) throw error
    process.stderr.write(`effect-derive: ${error.message}\n`)
    process.exitCode = 1
    return
  }

  // Two outputs can hold code for the same place in a source, and then both warn about it.
  const warnings = new Set(results.flatMap(result => result.warnings.map(warning => warning.message)))
  for (const warning of warnings) process.stderr.write(`effect-derive: warning: ${warning}\n`)

  for (const result of results) {
    const relative = path.relative(process.cwd(), result.path)
    if (!values.check) {
      fs.mkdirSync(path.dirname(result.path), { recursive: true })
      fs.writeFileSync(result.path, result.contents)
      process.stdout.write(`wrote ${relative}\n`)
    } else if (!fs.existsSync(result.path) || fs.readFileSync(result.path, 'utf8') !== result.contents) {
      process.stderr.write(`stale ${relative}\n`)
      process.exitCode = 1
    }
  }
}

if (import.meta.url.startsWith('file:') && process.argv[1] === url.fileURLToPath(import.meta.url)) {
  main()
}
