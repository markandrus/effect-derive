import * as path from 'node:path'

import { Project, ts } from 'ts-morph'

import { deriveSourceFile, type Options } from '../../packages/effect-derive/src/derive/derive.ts'

/** Generated code on one line, as it is before long lines are broken. */
export const flat = (code: string): string =>
  code
    .replace(/\s*\n\s*/g, ' ')
    .replace(/([([]) /g, '$1')
    .replace(/ ([)\]])/g, '$1')

/** Derive for one source file that exists only in memory, as `/Foo.ts`. */
export function derive(source: string, options?: Options): string | null {
  // The target is named because the default differs between versions of TypeScript, and decides whether `Map` and
  // other types of the standard library are declared.
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { strict: true, target: ts.ScriptTarget.ESNext }
  })
  return deriveSourceFile(project.createSourceFile('/Foo.ts', source), options)
}

export const these = (directives: string): string => `${directives}\nexport type These<A, B> = { a: A; b: B }`

/**
 * Derive for one source file and compile it with what is generated, against the runtime's sources and in the
 * project's own configuration. Returns the generated code and what the compiler says of the two files.
 */
export function compile(source: string, options?: Options): { code: string; errors: Array<string> } {
  const project = new Project({
    tsConfigFilePath: path.resolve(import.meta.dirname, '../../tsconfig.json'),
    skipAddingFilesFromTsConfig: true
  })
  // Neither file is written to disk.
  const input = project.createSourceFile(path.join(import.meta.dirname, '__Source.ts'), source)
  const code = deriveSourceFile(input, options)!
  const output = project.createSourceFile(path.join(import.meta.dirname, '__Source.derived.ts'), code)
  const errors = [input, output].flatMap(file =>
    file.getPreEmitDiagnostics().map(diagnostic => {
      const text = diagnostic.getMessageText()
      return `${file.getBaseName()}:${diagnostic.getLineNumber()}: ${typeof text === 'string' ? text : text.getMessageText()}`
    })
  )
  return { code, errors }
}
