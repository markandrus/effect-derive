import * as path from 'node:path'

import { Project, type SourceFile, ts } from 'ts-morph'

import type { Decl } from './Shape.ts'
import { Analyzer, DeriveError, DeriveErrors, readDirectives } from './analyze.ts'
import {
  type DeriveTag,
  baseClasses,
  checkDirectives,
  holeClasses,
  parseDeriveTag,
  parseInstanceTag
} from './directives.ts'
import { Emitter, relativeModule } from './emit.ts'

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
  /**
   * Accept the hole in a position it shares with other values that cannot be told from it at runtime: `A | null`,
   * `A | undefined`, `value?: A`, and unions with primitives and arrays such as `A | string`. The derived `map` then
   * breaks the composition law when `A` is, or `f` returns, such a value. The default is false: these are errors.
   */
  allowUnlawful?: boolean
  /**
   * The source files derived in the same run, with the same options. When a field refers to a type that one of them
   * declares, and that type has a `@derive` for the class and type parameter needed, the generated code imports the
   * instances from that file's output instead of deriving a private helper. {@link deriveFiles} sets this itself.
   */
  files?: ReadonlyArray<SourceFile>
}

interface Resolved {
  tag: DeriveTag
  /** The type parameter that the tag's Covariant, Foldable and Traversable are over, when it asks for any. */
  holeIndex: number | undefined
  /** The exported name of the instances over that hole, without its `Instances` or `TypeLambda` suffix. */
  stem: string | undefined
}

/** Which hole each `@derive` directive of a declaration is about, and what the instances over it are called. */
function resolveTags(decl: Decl, defaultHole: 'first' | 'last' = 'last'): Array<Resolved> {
  const typeParams = decl.getTypeParameters()
  const name = decl.getName()
  /** The exported name of the instances over each hole. The first hole derived gets the type's own name. */
  const stems = new Map<number, string>()

  return readDirectives(decl, 'derive').map(text => {
    const tag = parseDeriveTag(text, decl)
    const wanted = tag.classes.filter(cls => holeClasses.includes(cls))
    if (wanted.length === 0) return { tag, holeIndex: undefined, stem: undefined }
    if (typeParams.length === 0) {
      throw new DeriveError(`${name} has no type parameters, so ${wanted.join(', ')} cannot be derived`, decl)
    }
    const defaultIndex = defaultHole === 'first' ? 0 : typeParams.length - 1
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
    return { tag, holeIndex, stem }
  })
}

const defaultOut = '{dir}/{name}.derived.ts'

/** Where the derived code for a source file is written. */
export function outputPath(inputPath: string, pattern = defaultOut): string {
  const { dir, name } = path.parse(path.resolve(inputPath))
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
 * has none. Throws a {@link DeriveErrors} with everything that is wrong in the file.
 */
export function deriveSourceFile(sourceFile: SourceFile, options: Options = {}): string | null {
  const errors: Array<DeriveError> = []
  const contents = deriveOne(sourceFile, options, errors)
  if (errors.length > 0) throw new DeriveErrors(errors)
  return contents
}

function deriveOne(sourceFile: SourceFile, options: Options, errors: Array<DeriveError>): string | null {
  const decls: Array<Decl> = [...sourceFile.getTypeAliases(), ...sourceFile.getInterfaces()].sort(
    (a, b) => a.getStart() - b.getStart()
  )
  const found: Array<DeriveError> = checkDirectives(sourceFile, decls)
  /** Run one step, and go on to the next when it fails: a run reports everything that is wrong. */
  const attempt = (decl: Decl, step: () => void): void => {
    try {
      step()
    } catch (error) {
      if (!(error instanceof DeriveError)) throw error
      found.push(error.file == null ? new DeriveError(error.reason, decl) : error)
    }
  }

  const roots = decls.filter(decl => readDirectives(decl, 'derive').length > 0)
  if (found.length === 0 && roots.length > 0) {
    const project = sourceFile.getProject()
    const outDir = path.dirname(outputPath(sourceFile.getFilePath(), options.out))
    const files = new Set(options.files)
    const analyzer = new Analyzer(options.allowUnlawful)
    const emitter = new Emitter(analyzer, {
      outDir,
      inputFile: sourceFile,
      instanceTags: decls.flatMap(decl => readDirectives(decl, 'instance').map(text => parseInstanceTag(text, decl))),
      runtime: options.runtime ?? '@markandrus/effect-derive/*',
      importExtension: options.importExtension ?? importExtensionOf(sourceFile),
      defaultHole: options.defaultHole ?? 'last',
      exported: (decl, holeIndex, cls) => {
        if (!files.has(decl.getSourceFile())) return undefined
        const theirs = resolveTags(decl, options.defaultHole).find(
          resolved => resolved.holeIndex === holeIndex && resolved.tag.classes.includes(cls)
        )
        if (theirs == null) return undefined
        return { path: outputPath(decl.getSourceFile().getFilePath(), options.out), object: `${theirs.stem}Instances` }
      }
    })

    try {
      for (const decl of roots) {
        attempt(decl, () => {
          for (const { tag, holeIndex, stem } of resolveTags(decl, options.defaultHole)) {
            if (holeIndex != null && stem != null) {
              const d = analyzer.derivation(decl, holeIndex)
              emitter.typeLambda(d, stem)
              for (const cls of tag.classes) {
                if (cls === 'Covariant' || cls === 'Foldable' || cls === 'Traversable') emitter.instanceOf(cls, d, stem)
              }
            }

            if (tag.classes.some(cls => baseClasses.includes(cls))) {
              emitter.baseFunctor(decl, project, {
                recursive: tag.classes.includes('Recursive'),
                corecursive: tag.classes.includes('Corecursive')
              })
            }
          }
        })
      }
      attempt(roots[0], () => emitter.finish())
    } finally {
      emitter.dispose(project)
    }
    if (found.length === 0) return emitter.out.toString(relativeModule(outDir, sourceFile.getFilePath()))
  }

  // A type that two declarations refer to fails for both of them.
  for (const error of found) {
    if (!errors.some(earlier => earlier.message === error.message)) errors.push(error)
  }
  return null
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

/**
 * Derive for files on disk. Returns the path and contents of each file to write. Throws a {@link DeriveErrors} with
 * everything that is wrong in any of the files.
 */
export function deriveFiles(
  filePaths: Array<string>,
  options: Options & { tsConfigFilePath?: string } = {}
): Array<{ path: string; contents: string }> {
  const project = createProject(options.tsConfigFilePath)
  const sourceFiles = filePaths
    .filter(filePath => !isOutput(filePath, options.out))
    .map(filePath => project.addSourceFileAtPath(path.resolve(filePath)))
  project.resolveSourceFileDependencies()

  const errors: Array<DeriveError> = []
  const outputs = sourceFiles.flatMap(sourceFile => {
    const contents = deriveOne(sourceFile, { ...options, files: sourceFiles }, errors)
    return contents == null ? [] : [{ path: outputPath(sourceFile.getFilePath(), options.out), contents }]
  })
  if (errors.length > 0) throw new DeriveErrors(errors)
  return outputs
}
