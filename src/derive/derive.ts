import * as path from 'node:path'

import { Project, type SourceFile, ts } from 'ts-morph'

import type { Decl } from './Shape.ts'
import { Analyzer, DeriveError, readTags } from './analyze.ts'
import { type Class, Emitter, type InstanceTag } from './emit.ts'

export interface Options {
  /**
   * Where generated code imports the type classes and built-in instances from. `*` stands for the module, for
   * example `typeclass/Covariant`. A value starting with `.` is a path relative to the working directory.
   */
  runtime?: string
  /** Extension used when the generated file imports your sources: `.ts` (the default), `.js` or the empty string. */
  importExtension?: string
}

const holeClasses = ['TypeLambda', 'Covariant', 'Foldable', 'Traversable']
const baseClasses = ['BaseFunctor', 'Recursive', 'Corecursive']

interface DeriveTag {
  classes: Array<string>
  over: string | undefined
}

function parseDeriveTag(text: string, decl: Decl): DeriveTag {
  const match = /^(.*?)(?:\s+over\s+([\w$]+))?$/.exec(text)!
  const classes = match[1].split(/[\s,]+/).filter(cls => cls !== '')
  for (const cls of classes) {
    if (!holeClasses.includes(cls) && !baseClasses.includes(cls)) {
      throw new DeriveError(
        `Unknown class "${cls}" in @derive; expected one of ${[...holeClasses, ...baseClasses].join(', ')}`,
        decl
      )
    }
  }
  if (classes.length === 0) throw new DeriveError('@derive needs at least one class', decl)
  return { classes, over: match[2] }
}

function parseInstanceTag(text: string, decl: Decl): InstanceTag {
  const match =
    /^((?:\w+\s*,\s*)*\w+)\s+([\w$]+)(?:\s+over\s+([\w$]+))?\s+from\s+["']([^"'#]+)#([\w$]+(?:\.[\w$]+)*)["']$/.exec(
      text
    )
  if (match == null) {
    throw new DeriveError(
      `Cannot parse "@instance ${text}"; expected: @instance <Class>[, <Class>] <Type> [over <Param>] from "<module>#<export>"`,
      decl
    )
  }
  return {
    classes: match[1].split(/\s*,\s*/),
    typeName: match[2],
    over: match[3],
    module: match[4],
    exportName: match[5]
  }
}

/** Where the derived code for a source file is written. */
export function outputPath(inputPath: string): string {
  return inputPath.replace(/\.(tsx?)$/, '.derived.$1')
}

/**
 * Generate the contents of the `.derived.ts` file for every `@derive` tag in a source file, or `null` when the file
 * has none.
 */
export function deriveSourceFile(sourceFile: SourceFile, options: Options = {}): string | null {
  const decls: Array<Decl> = [...sourceFile.getTypeAliases(), ...sourceFile.getInterfaces()].sort(
    (a, b) => a.getStart() - b.getStart()
  )

  const roots = decls.flatMap(decl => {
    const tags = readTags(decl, 'derive').map(text => parseDeriveTag(text, decl))
    return tags.length === 0 ? [] : [{ decl, tags }]
  })
  if (roots.length === 0) return null

  const project = sourceFile.getProject()
  const analyzer = new Analyzer()
  const emitter = new Emitter(analyzer, {
    outDir: sourceFile.getDirectoryPath(),
    inputFile: sourceFile,
    instanceTags: decls.flatMap(decl => readTags(decl, 'instance').map(text => parseInstanceTag(text, decl))),
    runtime: options.runtime ?? '@markandrus/effect-derive/*',
    importExtension: options.importExtension ?? '.ts',
    companions: new Set(roots.map(root => root.decl))
  })

  try {
    for (const { decl, tags } of roots) {
      const typeParams = decl.getTypeParameters()

      for (const tag of tags) {
        const wanted = tag.classes.filter(cls => holeClasses.includes(cls))
        if (wanted.length > 0) {
          if (typeParams.length === 0) {
            throw new DeriveError(
              `${decl.getName()} has no type parameters, so ${wanted.join(', ')} cannot be derived`,
              decl
            )
          }
          const holeIndex =
            tag.over == null ? typeParams.length - 1 : typeParams.findIndex(p => p.getName() === tag.over)
          if (holeIndex < 0) throw new DeriveError(`${decl.getName()} has no type parameter named ${tag.over}`, decl)

          const d = analyzer.derivation(decl, holeIndex)
          emitter.typeLambda(d)
          for (const cls of wanted) if (cls !== 'TypeLambda') emitter.instanceOf(cls as Class, d)
        }

        if (tag.classes.some(cls => baseClasses.includes(cls))) {
          emitter.baseFunctor(decl, project, {
            recursive: tag.classes.includes('Recursive'),
            corecursive: tag.classes.includes('Corecursive')
          })
        }
      }
    }
    emitter.finish()
  } finally {
    emitter.dispose(project)
  }

  return emitter.out.toString()
}

/** A project that resolves the imports of the files added to it. */
export function createProject(tsConfigFilePath?: string): Project {
  if (tsConfigFilePath != null) {
    return new Project({ tsConfigFilePath, skipAddingFilesFromTsConfig: true })
  }
  return new Project({
    compilerOptions: {
      allowImportingTsExtensions: true,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      noEmit: true,
      strict: true,
      target: ts.ScriptTarget.ESNext
    }
  })
}

/** Derive for files on disk. Returns the path and contents of each file to write. */
export function deriveFiles(
  filePaths: Array<string>,
  options: Options & { tsConfigFilePath?: string } = {}
): Array<{ path: string; contents: string }> {
  const project = createProject(options.tsConfigFilePath)
  const sourceFiles = filePaths
    .filter(filePath => !/\.derived\.tsx?$/.test(filePath))
    .map(filePath => project.addSourceFileAtPath(path.resolve(filePath)))
  project.resolveSourceFileDependencies()

  const out: Array<{ path: string; contents: string }> = []
  for (const sourceFile of sourceFiles) {
    const contents = deriveSourceFile(sourceFile, options)
    if (contents != null) out.push({ path: outputPath(sourceFile.getFilePath()), contents })
  }
  return out
}
