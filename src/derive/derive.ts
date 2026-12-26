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
  /**
   * Extension used when the generated file imports your sources: `.ts`, `.js` or the empty string. By default, the
   * extension of the source file's first relative import, or `.ts` when it has none.
   */
  importExtension?: string
  /** Which type parameter a `@derive` or `@instance` without `over` means. The default is the last. */
  defaultHole?: 'first' | 'last'
  /**
   * Where the generated file goes. `{dir}` stands for the directory of the source file and `{name}` for its name
   * without the extension. The default is `{dir}/{name}.derived.ts`.
   */
  out?: string
}

const holeClasses = ['TypeLambda', 'Covariant', 'Foldable', 'Traversable']
const baseClasses = ['BaseFunctor', 'Recursive', 'Corecursive']

interface DeriveTag {
  classes: Array<string>
  over: string | undefined
  as: string | undefined
}

function parseDeriveTag(text: string, decl: Decl): DeriveTag {
  const match = /^(.*?)(?:\s+over\s+([\w$]+))?(?:\s+as\s+([\w$]+))?$/.exec(text)!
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
  return { classes, over: match[2], as: match[3] }
}

function parseInstanceTag(text: string, decl: Decl): InstanceTag {
  const match = /^(\w+)\s+([\w$]+)(?:\s+over\s+([\w$]+))?\s+from\s+["']([^"'#]+)#([\w$]+(?:\.[\w$]+)*)["']$/.exec(text)
  if (match == null) {
    throw new DeriveError(
      `Cannot parse "@instance ${text}"; expected: @instance <Class> <Type> [over <Param>] from "<module>#<export>"`,
      decl
    )
  }
  return {
    cls: match[1],
    typeName: match[2],
    over: match[3],
    module: match[4],
    exportName: match[5]
  }
}

const defaultOut = '{dir}/{name}.derived.ts'

/** Where the derived code for a source file is written. */
export function outputPath(inputPath: string, pattern = defaultOut): string {
  const { dir, name } = path.parse(inputPath)
  return path.resolve(pattern.replaceAll('{dir}', dir).replaceAll('{name}', name))
}

/** Whether a path is one that {@link outputPath} produces, so that generated files are not read as sources. */
function isOutput(filePath: string, pattern = defaultOut): boolean {
  const escaped = (pattern.startsWith('{dir}') ? pattern : path.resolve(pattern)).replace(/[.*+?^$()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^${escaped.replaceAll('{dir}', '.*').replaceAll('{name}', '[^/\\\\]*')}$`)
  return re.test(path.resolve(filePath))
}

/** The extension the source file uses in its own relative imports. */
function importExtensionOf(sourceFile: SourceFile): string {
  const specifiers = sourceFile.getImportDeclarations().map(decl => decl.getModuleSpecifierValue())
  const first = specifiers.find(specifier => specifier.startsWith('.'))
  return first == null ? '.ts' : (/\.[jt]s$/.exec(first)?.[0] ?? '')
}

/**
 * Generate the contents of the derived file for every `@derive` directive in a source file, or `null` when the file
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
    outDir: path.dirname(outputPath(sourceFile.getFilePath(), options.out)),
    inputFile: sourceFile,
    instanceTags: decls.flatMap(decl => readTags(decl, 'instance').map(text => parseInstanceTag(text, decl))),
    runtime: options.runtime ?? '@markandrus/effect-derive/*',
    importExtension: options.importExtension ?? importExtensionOf(sourceFile),
    defaultHole: options.defaultHole ?? 'last'
  })

  try {
    for (const { decl, tags } of roots) {
      const typeParams = decl.getTypeParameters()
      const name = decl.getName()
      /** The exported name of the instances over each hole. The first hole derived gets the type's own name. */
      const stems = new Map<number, string>()

      for (const tag of tags) {
        const wanted = tag.classes.filter(cls => holeClasses.includes(cls))
        if (wanted.length > 0) {
          if (typeParams.length === 0) {
            throw new DeriveError(`${name} has no type parameters, so ${wanted.join(', ')} cannot be derived`, decl)
          }
          const defaultIndex = options.defaultHole === 'first' ? 0 : typeParams.length - 1
          const holeIndex = tag.over == null ? defaultIndex : typeParams.findIndex(p => p.getName() === tag.over)
          if (holeIndex < 0) throw new DeriveError(`${name} has no type parameter named ${tag.over}`, decl)

          const first = stems.keys().next().value
          const stem = stems.get(holeIndex) ?? tag.as ?? (first == null ? name : undefined)
          if (stem == null) {
            throw new DeriveError(
              `${name} already has instances over ${typeParams[first!].getName()}; name the ones over ${typeParams[holeIndex].getName()} with "as", for example:\n` +
                `    // @derive ${tag.classes.join(', ')} over ${typeParams[holeIndex].getName()} as ${name}Over${typeParams[holeIndex].getName()}`,
              decl
            )
          }
          if (tag.as != null && tag.as !== stem) {
            throw new DeriveError(
              `${name}'s instances over ${typeParams[holeIndex].getName()} are already named ${stem}; they cannot also be named ${tag.as}`,
              decl
            )
          }
          stems.set(holeIndex, stem)

          const d = analyzer.derivation(decl, holeIndex)
          emitter.typeLambda(d, stem)
          for (const cls of wanted) if (cls !== 'TypeLambda') emitter.instanceOf(cls as Class, d, stem)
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
    .filter(filePath => !isOutput(filePath, options.out))
    .map(filePath => project.addSourceFileAtPath(path.resolve(filePath)))
  project.resolveSourceFileDependencies()

  const out: Array<{ path: string; contents: string }> = []
  for (const sourceFile of sourceFiles) {
    const contents = deriveSourceFile(sourceFile, options)
    if (contents != null) out.push({ path: outputPath(sourceFile.getFilePath(), options.out), contents })
  }
  return out
}
