import { Project } from 'ts-morph'

import { type Options, deriveSourceFile } from '../../packages/effect-derive/src/derive/derive.ts'

/** Generated code on one line, as it is before long lines are broken. */
export const flat = (code: string): string =>
  code
    .replace(/\s*\n\s*/g, ' ')
    .replace(/([([]) /g, '$1')
    .replace(/ ([)\]])/g, '$1')

/** Derive for one source file that exists only in memory, as `/Foo.ts`. */
export function derive(source: string, options?: Options): string | null {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } })
  return deriveSourceFile(project.createSourceFile('/Foo.ts', source), options)
}

export const these = (directives: string): string => `${directives}\nexport type These<A, B> = { a: A; b: B }`
