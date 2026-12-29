import { Project, ts } from 'ts-morph'

import { deriveSourceFile, type Options } from '../packages/effect-derive/src/derive/derive.ts'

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
