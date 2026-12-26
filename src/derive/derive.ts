import * as path from 'node:path'

import { Project, type SourceFile, ts } from 'ts-morph'

import type { Decl } from './Shape.ts'
import { Analyzer, DeriveError, readTags } from './analyze.ts'
import { type Backend, type Class, type Recursion, backendFor } from './backend/index.ts'
import { Emitter, type InstanceTag } from './emit.ts'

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
   * How the derived functions recurse: `recursive`, on the call stack (the default), or `trampoline`, which is
   * stack-safe. A {@link Backend} of your own is accepted in place of a name.
   */
  recursion?: Recursion | Backend
  /**
   * Treat warnings as errors: throw the first as a DeriveError instead of returning it with the output. The default
   * is false.
   */
  failOnWarning?: boolean
  /**
   * The source files derived in the same run, with the same options. When a field refers to a type that one of them
   * declares, and that type has a `@derive` for the class and type parameter needed, the generated code imports the
   * instances from that file's output instead of deriving a private helper. {@link deriveFiles} sets this itself.
   *
   * What a file's output exports can depend on what the others need of it, so the output is that of a run over all
   * of them: derive for the same files every time.
   */
  files?: ReadonlyArray<SourceFile>
}

/**
 * What the outputs of a run need from each other besides the instance objects: a function of a type, in a variant
 * that only its backend knows (see `Backend.emit`). The file that declares the type exports what is asked for here.
 */
class Demands {
  private readonly all = new Map<string, { decl: Decl; holeIndex: number; cls: Class; variant: string }>()

  private key(decl: Decl, holeIndex: number, cls: Class, variant: string): string {
    return [decl.getSourceFile().getFilePath(), decl.getName(), holeIndex, cls, variant].join('\0')
  }

  get size(): number {
    return this.all.size
  }

  add(decl: Decl, holeIndex: number, cls: Class, variant: string): void {
    this.all.set(this.key(decl, holeIndex, cls, variant), { decl, holeIndex, cls, variant })
  }

  has(decl: Decl, holeIndex: number, cls: Class, variant: string): boolean {
    return this.all.has(this.key(decl, holeIndex, cls, variant))
  }

  /** Those for types that `sourceFile` declares, in an order that does not depend on who asked first. */
  of(sourceFile: SourceFile): Array<{ decl: Decl; holeIndex: number; cls: Class; variant: string }> {
    return [...this.all]
      .filter(([, demand]) => demand.decl.getSourceFile() === sourceFile)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, demand]) => demand)
  }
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

  return readTags(decl, 'derive').map(text => {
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

/** What is generated for one source file. */
export interface Output {
  /** The text of the derived file. */
  contents: string
  /**
   * What the generated code falls short in, each with the place in the source that it is about at the end of its
   * message. They are not thrown, unless the `failOnWarning` option is set; then this is empty.
   */
  warnings: Array<DeriveError>
}

/**
 * Generate the derived file for every `@derive` directive in a source file, or `null` when the file has none. With
 * `options.files`, it is what the file gets in a run over those files.
 */
export function deriveSourceFile(sourceFile: SourceFile, options: Options = {}): Output | null {
  const files = [...new Set([...(options.files ?? []), sourceFile])]
  return deriveSourceFiles(files, options)[files.indexOf(sourceFile)]
}

/**
 * Generate the derived file of each source file, or `null` for one without a `@derive` directive. The files are
 * derived again for as long as one of them asks another to export something more; that only happens for a backend
 * with variants, and what is asked for only grows, so it ends. The warnings are those of the last time round, which
 * is the one whose output is returned.
 */
export function deriveSourceFiles(sourceFiles: ReadonlyArray<SourceFile>, options: Options = {}): Array<Output | null> {
  const demands = new Demands()
  const reuse = options.files != null
  for (;;) {
    const before = demands.size
    const outputs = sourceFiles.map(sourceFile =>
      deriveOne(sourceFile, { ...options, files: reuse ? sourceFiles : undefined }, demands)
    )
    if (demands.size === before) return outputs
  }
}

function deriveOne(sourceFile: SourceFile, options: Options, demands: Demands): Output | null {
  const decls: Array<Decl> = [...sourceFile.getTypeAliases(), ...sourceFile.getInterfaces()].sort(
    (a, b) => a.getStart() - b.getStart()
  )

  const roots = decls.filter(decl => readTags(decl, 'derive').length > 0)
  if (roots.length === 0) return null

  const project = sourceFile.getProject()
  const files = new Set(options.files)
  const analyzer = new Analyzer(options.allowUnlawful)
  const emitter = new Emitter(analyzer, {
    outDir: path.dirname(outputPath(sourceFile.getFilePath(), options.out)),
    inputFile: sourceFile,
    instanceTags: decls.flatMap(decl => readTags(decl, 'instance').map(text => parseInstanceTag(text, decl))),
    runtime: options.runtime ?? '@markandrus/effect-derive/*',
    importExtension: options.importExtension ?? importExtensionOf(sourceFile),
    defaultHole: options.defaultHole ?? 'last',
    backend: backendFor(options.recursion),
    failOnWarning: options.failOnWarning,
    demands,
    exported: (decl, holeIndex, cls) => {
      if (!files.has(decl.getSourceFile())) return undefined
      const found = resolveTags(decl, options.defaultHole).find(
        ({ tag, holeIndex: theirs }) => theirs === holeIndex && tag.classes.includes(cls)
      )
      if (found == null) return undefined
      return { path: outputPath(decl.getSourceFile().getFilePath(), options.out), object: `${found.stem}Instances` }
    }
  })

  try {
    for (const decl of roots) {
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
    }
    for (const { decl, holeIndex, cls, variant } of demands.of(sourceFile)) {
      emitter.ensureFunction(cls, analyzer.derivation(decl, holeIndex), variant)
    }
    emitter.finish()
  } finally {
    emitter.dispose(project)
  }

  return { contents: emitter.out.toString(), warnings: emitter.warnings }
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

/** Derive for files on disk. Returns the path and contents of each file to write, and the warnings about it. */
export function deriveFiles(
  filePaths: Array<string>,
  options: Options & { tsConfigFilePath?: string } = {}
): Array<{ path: string } & Output> {
  const project = createProject(options.tsConfigFilePath)
  const sourceFiles = filePaths
    .filter(filePath => !isOutput(filePath, options.out))
    .map(filePath => project.addSourceFileAtPath(path.resolve(filePath)))
  project.resolveSourceFileDependencies()

  const outputs = deriveSourceFiles(sourceFiles, { ...options, files: sourceFiles })
  return sourceFiles.flatMap((sourceFile, i) => {
    const output = outputs[i]
    return output == null ? [] : [{ path: outputPath(sourceFile.getFilePath(), options.out), ...output }]
  })
}
