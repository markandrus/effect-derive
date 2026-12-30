import { Project, ts } from 'ts-morph'

import { deriveSourceFile, type Options } from '../packages/effect-derive/src/derive/derive.ts'

/**
 * Runs the generator on a source string and returns the text of the generated file, or `null` when the source has
 * no directive. The source is an in-memory file named `/Foo.ts`. `files` are other in-memory files that the source
 * can import, by path: a declaration file of a package in `/node_modules`, for example.
 */
export function derive(source: string, options?: Options, files: Record<string, string> = {}): string | null {
  // The target is set explicitly. The default target differs between versions of TypeScript, and the target decides
  // whether `Map` and other types of the standard library are declared.
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { strict: true, target: ts.ScriptTarget.ESNext }
  })
  for (const [path, text] of Object.entries(files)) project.createSourceFile(path, text)
  return deriveSourceFile(project.createSourceFile('/Foo.ts', source), options)
}
