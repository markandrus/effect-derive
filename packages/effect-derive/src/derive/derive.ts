import * as path from 'node:path'

import { Project, type SourceFile, ts } from 'ts-morph'
import { Analyzer } from './Analyzer.ts'
import {
  baseClasses,
  checkDirectives,
  type DeriveTag,
  type ForPairClass,
  forClasses,
  forPairClasses,
  keyedClasses,
  pairClasses,
  parseDeriveTag,
  parseInstanceTag,
  readDirectives,
  singleClasses
} from './directives.ts'
import { Emitter, relativeModule } from './Emitter.ts'
import { DeriveError, DeriveErrors } from './errors.ts'
import { type Decl, declaredOf } from './lower.ts'
import { vendor } from './vendor.ts'

export interface Options {
  /**
   * The extension that the generated file uses when it imports your sources: `.ts`, `.js`, or the empty string for no
   * extension.
   *
   * When this option is not set, the first of these rules that applies decides:
   *
   * 1. The source file has a relative import: the extension of its first one. `./a.js` gives `.js`, and `./a` gives
   *    none.
   * 2. The project has no tsconfig.json: `.ts`.
   * 3. The tsconfig.json sets `allowImportingTsExtensions` or `rewriteRelativeImportExtensions`: `.ts`.
   * 4. The tsconfig.json resolves modules as Node.js does (`node16` to `nodenext`): `.js`.
   * 5. Otherwise: no extension.
   */
  importExtension?: string
  /**
   * Lines to add below the first line of every generated file. Use them for comments that switch a linter or a
   * formatter off for the file, such as `// biome-ignore-all lint: generated`.
   */
  header?: ReadonlyArray<string>
  /**
   * The path of the generated file, as a pattern. `{dir}` stands for the directory of the source file, and `{name}` for
   * the name of the source file without its extension. The default is `{dir}/{name}.derived.ts`.
   */
  out?: string
  /**
   * Accepts a type parameter in a position that it shares with values that cannot be told apart from it at runtime:
   * `A | null`, `A | undefined`, `value?: A`, and unions with primitives and arrays such as `A | string`. The derived
   * `map` then breaks the composition law when `A` is such a value, or when `f` returns one.
   *
   * The default is `false`. These positions are then errors, except in a type that has an `// @allow-unlawful`
   * directive.
   */
  allowUnlawful?: boolean
  /**
   * A directory that holds the modules of the runtime as source files. The generated file then imports them from there
   * by relative path, with the same extension as its imports of your sources, and not from the package
   * `@markandrus/effect-derive-runtime`. Nothing is copied, and the directory is not read.
   *
   * The command line has no flag for this option. The generator's own generated files need it: they import the copy
   * of the runtime in `src/runtime`, so the generator does not depend on the runtime package (see
   * `scripts/generate.js`). A user's project gets the same imports from the `vendor` option of {@link deriveFiles},
   * which also makes the copy.
   *
   * @internal
   */
  runtime?: string
  /**
   * The source files that are derived in the same run, with the same options. Suppose a property refers to a type that
   * one of these files declares, and that type has a `@derive` directive for the class and the type parameter that are
   * needed. The generated code then imports the function for that type (`mapList`) from the output of that file, and
   * derives no private helper for the type. {@link deriveFiles} sets this option itself.
   */
  files?: ReadonlyArray<SourceFile>
}

/**
 * A `@derive` directive, resolved against the declaration that it is above. For example, above `type These<A, B>`:
 *
 * - `// @derive Covariant, Foldable` has `over: [1]` (the last type parameter, `B`), no `pair`, and the prefix `These`.
 * - `// @derive Covariant over A as TheseLeft` has `over: [0]`, no `pair`, and the prefix `TheseLeft`.
 * - `// @derive Bicovariant` has `pair: [0, 1]`, `over: [1]`, and the prefix `These`.
 *
 * A directive that only asks for `BaseFunctor`, `Recursive` or `Corecursive` has none of `over`, `pair` and `prefix`. A
 * directive with `for` has only `base`.
 */
interface Resolved {
  /** The directive as it was parsed. */
  tag: DeriveTag
  /**
   * The indices of the type parameters that the instances of this directive are exported for.
   *
   * For the classes over one type parameter, these are the type parameters that the classes are derived over. One index
   * is the usual case. Several indices mean a single derivation over all of them at once, as in `over A, B`.
   *
   * For the classes over two type parameters (Bicovariant, Bifoldable, Bitraversable and Profunctor), it is the second
   * type parameter of `pair` alone. The instance of such a class is
   * exported in the same object as the instances over its second type parameter: `TheseInstances.Bicovariant` is next
   * to `TheseInstances.Covariant`, which is over `B`.
   */
  over: Array<number> | undefined
  /**
   * The indices of the two type parameters that Bicovariant, Bifoldable, Bitraversable or Profunctor is over. It is
   * undefined when the directive asks for none of these classes.
   */
  pair: [number, number] | undefined
  /**
   * The prefix of the names that are exported for the instances over `over`. `These` gives `TheseInstances` and
   * `TheseTypeLambda`. The generated functions are named with it as well: `mapThese`.
   */
  prefix: string | undefined
  /** Set for a directive with `for`, such as `// @derive Bifunctor for ExprF`. */
  base: Base | undefined
}

/** A directive with `for`, which derives classes for the base functor of the declaration. */
interface Base {
  /** The classes over one argument: Covariant, Foldable or Traversable. */
  single: Array<string>
  /**
   * The indices of the type parameters of the declaration that the classes of `single` are over. It is set when the
   * directive has `over`. Without `over`, the classes are over the children.
   */
  own: Array<number> | undefined
  /** The classes over two arguments: Bicovariant, Bifoldable or Bitraversable. */
  pair: Array<ForPairClass>
  /**
   * The indices of the type parameters of the declaration that the classes of `pair` are over, together with the
   * children. Without `over` in the directive, it is the only type parameter of the declaration.
   */
  over: Array<number>
}

/**
 * Resolves every `@derive` directive of a declaration: which type parameters it is over, and what its exports are
 * named. Throws for a directive that the declaration cannot satisfy.
 */
function resolveTags(decl: Decl): Array<Resolved> {
  const typeParams = decl.getTypeParameters().map(p => p.getName())
  const name = decl.getName()
  /**
   * The prefix of the exported names, by the type parameters that the instances are over. The first directive gets the
   * name of the type as its prefix. A later directive over other type parameters has to give its prefix with `as`.
   */
  const prefixes = new Map<string, string>()
  let first: Array<number> | undefined
  const fail = (reason: string): DeriveError => new DeriveError(reason, decl)
  const names = (indices: ReadonlyArray<number>, separator = ', '): string =>
    indices.map(i => typeParams[i]).join(separator)
  const are = (classes: ReadonlyArray<string>): string => `${classes.join(', ')} ${classes.length > 1 ? 'are' : 'is'}`

  const tags = readDirectives(decl, 'derive').map(text => parseDeriveTag(text, decl))
  const based = tags.some(tag => tag.for == null && tag.classes.includes('BaseFunctor'))
  /** The classes over two arguments that a directive with `for` has asked for so far. Each can be asked for once. */
  const pairs = new Set<string>()

  /**
   * Resolves a directive with `for`. Its classes are derived for the base functor of the declaration. The base functor
   * has the type parameters of the declaration and one more, for the children. For a family, the directive is about
   * the base functor of every sort.
   */
  const forBase = (tag: DeriveTag): Resolved => {
    const { classes } = tag
    const base = `${name}F`
    const resolved = (over: Array<number>): Resolved => {
      const own = tag.over == null ? undefined : over
      return { tag, over: undefined, pair: undefined, prefix: undefined, base: { single, own, pair, over } }
    }
    if (!based) {
      throw fail(
        `"for ${tag.for}" needs "// @derive BaseFunctor" above ${name}: "for" names the base functor that it generates, ${base}`
      )
    }
    if (tag.for !== base) {
      throw fail(
        `"for ${tag.for}" names nothing that the directives of ${name} generate; the base functor of ${name} is ${base}`
      )
    }
    const other = classes.filter(cls => !forClasses.includes(cls))
    if (other.length > 0) {
      throw fail(
        `${other.join(', ')} cannot be derived with "for"; Covariant (or Functor), Foldable, Traversable, Bicovariant (or Bifunctor), Bifoldable and Bitraversable can`
      )
    }
    if (tag.as != null) {
      throw fail(
        `The base functor of ${name} is named ${base}, and its instances ${base}Instances; "as" does not rename them`
      )
    }
    const pair = forPairClasses.filter(cls => classes.includes(cls))
    const single = classes.filter(cls => !pair.some(other => other === cls))
    if (tag.over != null && single.length > 0 && pair.length > 0) {
      throw fail(
        `"over ${tag.over.join(', ')}" means two things here: ${single.join(', ')} for ${base} over ${tag.over.join(', ')} and not over the children, and ${pair.join(', ')} over ${tag.over.join(', ')} and the children. Write a directive for each`
      )
    }
    if (tag.over == null && pair.length === 0) return resolved([])
    if (typeParams.length === 0) {
      throw fail(
        `${name} has no type parameters, so ${base} has only its children, and ${pair.length > 0 ? `${pair.join(', ')} cannot be derived for it` : `"over ${tag.over?.join(', ')}" names nothing`}`
      )
    }
    for (const cls of pair) {
      if (pairs.has(cls)) throw fail(`${base}Instances already has a ${cls}`)
      pairs.add(cls)
    }
    // Without "over", a class over two arguments is over the only type parameter of the type. A type with several has
    // no default, because the last type parameter of the base functor is the children, and nothing says which of the
    // others the class is about.
    if (tag.over == null && typeParams.length > 1) {
      throw fail(
        `${classes.join(', ')} for ${base} ${classes.length > 1 ? 'are' : 'is'} over a type parameter of ${name} and the children, and ${name} has ${typeParams.length} type parameters (${typeParams.join(', ')}). Name the type parameter with "over", for example:\n` +
          `    // @derive ${classes.join(', ')} for ${base} over ${typeParams.at(-1)}`
      )
    }
    const over = (tag.over ?? typeParams).map(param => {
      const index = typeParams.indexOf(param)
      if (index < 0) {
        throw fail(
          `${classes.join(', ')} for ${base} ${classes.length > 1 ? 'are' : 'is'} over type parameters of ${name}${pair.length > 0 ? ' and the children' : ''}, and ${name} has no type parameter named ${param}. Its type parameters are: ${typeParams.join(', ')}`
        )
      }
      return index
    })
    if (new Set(over).size < over.length) {
      throw fail(
        `${classes.join(', ')} for ${base} ${classes.length > 1 ? 'are' : 'is'} over different type parameters of ${name}`
      )
    }
    return resolved(over)
  }

  return tags.map(tag => {
    if (tag.for != null) return forBase(tag)
    const { classes } = tag
    const single = classes.filter(cls => singleClasses.includes(cls))
    const double = classes.filter(cls => pairClasses.some(pair => pair === cls))
    const wanted = [...single, ...double]
    const said = tag.over?.join(', ')
    if (wanted.length === 0) {
      if (tag.over == null && tag.as == null) {
        return { tag, over: undefined, pair: undefined, prefix: undefined, base: undefined }
      }
      throw fail(
        `${classes.join(', ')} ${classes.length > 1 ? 'take' : 'takes'} no "${tag.over != null ? 'over' : 'as'}": the base functor of ${name} is over its children, and is named ${name}F`
      )
    }
    const needed = double.length > 0 ? 2 : 1
    const several = tag.over != null && tag.over.length > 1
    const unkeyed = single.filter(cls => !keyedClasses.includes(cls))
    if (typeParams.length < needed) {
      throw fail(
        `${name} has ${typeParams.length === 0 ? 'no type parameters' : 'one type parameter'}, so ${wanted.join(', ')} cannot be derived`
      )
    }
    if (several && single.length > 0 && double.length > 0) {
      throw fail(
        `"over ${said}" means two things here: ${single.join(', ')} over all of them at once, with a function for each, and ${double.join(', ')}, whose instance is kept with those over ${tag.over?.at(-1)} alone. Write a directive for each`
      )
    }
    if (several && unkeyed.length > 0) {
      throw fail(
        `${unkeyed.join(', ')} cannot be derived over several type parameters at once ("over ${said}"); Covariant, Foldable and Traversable can, and Bicovariant and Profunctor are over two`
      )
    }
    if (tag.over != null && tag.over.length !== 2 && double.length > 0) {
      throw fail(
        `${are(double)} over two type parameters; write "over <Param>, <Param>", or leave it out for the last two`
      )
    }
    // Default to the last type parameter, or to the last two for a class over two. Haskell and Effect's `Kind` have the
    // same convention.
    const indices = (tag.over ?? typeParams.slice(-needed)).map(param => {
      const index = typeParams.indexOf(param)
      if (index < 0) throw fail(`${name} has no type parameter named ${param}`)
      return index
    })
    if (new Set(indices).size < indices.length) {
      throw fail(`${are(wanted)} over ${indices.length === 2 ? 'two ' : ''}different type parameters`)
    }
    const over = double.length > 0 ? indices.slice(-1) : indices
    const pair: [number, number] | undefined = double.length > 0 ? [indices[0], indices[1]] : undefined

    const prefix = prefixes.get(over.join()) ?? tag.as ?? (first == null ? name : undefined)
    if (prefix == null) {
      throw fail(
        `${name} already has instances over ${names(first ?? [])}; name the ones over ${names(over)} with "as", for example:\n` +
          `    // @derive ${classes.join(', ')} over ${names(indices)} as ${name}Over${names(over, '')}`
      )
    }
    if (tag.as != null && tag.as !== prefix) {
      throw fail(
        `${name}'s instances over ${names(over)} are already named ${prefix}; they cannot also be named ${tag.as}`
      )
    }
    first ??= over
    prefixes.set(over.join(), prefix)
    return { tag, over, pair, prefix, base: undefined }
  })
}

/** The `out` option when none is given. */
export const defaultOut = '{dir}/{name}.derived.ts'

/** The start of the first line of every generated file. The command line recognises the files that it wrote by it. */
export const generated = '// @generated by effect-derive '

/** Returns the path of the generated file for a source file. `pattern` is the `out` option. */
export function outputPath(inputPath: string, pattern = defaultOut): string {
  const { dir, name } = path.parse(path.resolve(inputPath))
  return path.resolve(pattern.replaceAll('{dir}', dir).replaceAll('{name}', name))
}

/**
 * Returns whether a path matches the output pattern, and so is a file that {@link outputPath} produces. Such a file is
 * generated code, and is not read as a source.
 */
export function isOutput(filePath: string, pattern = defaultOut): boolean {
  const escaped = (pattern.startsWith('{dir}') ? pattern : path.resolve(pattern)).replace(/[.*+?^$()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^${escaped.replaceAll('{dir}', '.*').replaceAll('{name}', '[^/\\\\]*')}$`)
  return re.test(path.resolve(filePath))
}

/**
 * Chooses the extension for imports of the user's sources when the `importExtension` option is not set. The rules are
 * listed on {@link Options.importExtension}.
 */
function importExtensionOf(sourceFile: SourceFile): string {
  const specifiers = sourceFile.getImportDeclarations().map(decl => decl.getModuleSpecifierValue())
  const first = specifiers.find(specifier => specifier.startsWith('.'))
  if (first != null) return /\.[jt]s$/.exec(first)?.[0] ?? ''

  const options = sourceFile.getProject().getCompilerOptions()
  if (options.configFilePath == null) return '.ts'
  if (options.allowImportingTsExtensions || options.rewriteRelativeImportExtensions) return '.ts'
  // Node.js does not add an extension when it resolves an import. The import has to name the file that the compiler
  // emits, which ends in `.js`.
  const { Node16, NodeNext } = ts.ModuleResolutionKind
  const { module, moduleResolution } = options
  const node =
    moduleResolution == null
      ? module != null && module >= ts.ModuleKind.Node16 && module <= ts.ModuleKind.NodeNext
      : moduleResolution === Node16 || moduleResolution === NodeNext
  return node ? '.js' : ''
}

/**
 * Generates the contents of the derived file for a source file, from all of its `@derive` directives. Returns `null`
 * when the file has no such directive. Throws a {@link DeriveErrors} with every error that is found in the file.
 */
export function deriveSourceFile(sourceFile: SourceFile, options: Options = {}): string | null {
  const errors: Array<DeriveError> = []
  const derived = deriveOne(sourceFile, options, errors)
  if (errors.length > 0) throw new DeriveErrors(errors)
  return derived?.contents ?? null
}

/** The generated file of one source file. */
interface Derived {
  contents: string
  /** The extension that the file's relative imports end in. */
  extension: string
  /** The modules of the runtime that the file imports, such as `typeclass/Covariant`. */
  modules: Array<string>
}

function deriveOne(sourceFile: SourceFile, options: Options, errors: Array<DeriveError>): Derived | null {
  const decls: Array<Decl> = [...sourceFile.getTypeAliases(), ...sourceFile.getInterfaces()].sort(
    (a, b) => a.getStart() - b.getStart()
  )
  const found: Array<DeriveError> = checkDirectives(sourceFile, decls)
  /**
   * Runs one step. A `DeriveError` from it is collected and does not stop the run, so that one run reports every error.
   */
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
    const outDir = path.dirname(outputPath(sourceFile.getFilePath(), options.out))
    const files = new Set(options.files)
    const instances = decls.flatMap(decl =>
      readDirectives(decl, 'instance').flatMap(text => parseInstanceTag(text, decl).map(tag => ({ decl, tag })))
    )
    const analyzer = new Analyzer(options.allowUnlawful)
    const extension = options.importExtension ?? importExtensionOf(sourceFile)
    const emitter = new Emitter(analyzer, {
      outDir,
      inputFile: sourceFile,
      instanceTags: instances.map(({ tag }) => tag),
      importExtension: extension,
      runtimeDir: options.runtime == null ? undefined : path.resolve(options.runtime),
      exported: (decl, indices, cls) => {
        if (!files.has(decl.getSourceFile())) return undefined
        const theirs = resolveTags(decl).find(
          ({ tag, over, pair }) =>
            tag.classes.includes(cls) &&
            (pairClasses.some(pair => pair === cls) ? pair : over)?.join() === indices.join()
        )
        if (theirs?.prefix == null) return undefined
        return { path: outputPath(decl.getSourceFile().getFilePath(), options.out), prefix: theirs.prefix }
      }
    })

    // Settle the exported names first. The functions of a type are named after its exports (`mapThese` for
    // `TheseInstances`), so the names have to be known before any function is generated.
    const resolved = new Map<Decl, Array<Resolved>>()
    for (const decl of roots) {
      attempt(decl, () => {
        const tags = resolveTags(decl)
        for (const { over, prefix } of tags)
          if (over != null && prefix != null) analyzer.name(declaredOf(decl), over, prefix)
        resolved.set(decl, tags)
      })
    }

    for (const decl of roots) {
      attempt(decl, () => {
        for (const { tag, over, pair, prefix } of resolved.get(decl) ?? []) {
          const single = tag.classes.filter(cls => singleClasses.includes(cls))
          if (over != null && prefix != null && single.length > 0) {
            const d = analyzer.derivation(declaredOf(decl), over)
            if (d.groups[0].kind !== 'one') {
              for (const cls of single) emitter.functionOf(cls, d)
            } else {
              emitter.typeLambda(d, prefix)
              for (const cls of single) if (cls !== 'TypeLambda') emitter.instanceOf(cls, d, prefix)
            }
          }
          if (pair != null && prefix != null) {
            for (const cls of pairClasses) {
              if (tag.classes.includes(cls)) emitter.instanceOfTwo(cls, declaredOf(decl), pair, prefix)
            }
          }
        }
        // Generate the base functor once for the type, with the classes of all of its directives together. The classes
        // can be spread over several `@derive` lines.
        const tags = resolved.get(decl) ?? []
        const classes = tags.flatMap(({ tag }) => (tag.for == null ? tag.classes : []))
        if (!classes.some(cls => baseClasses.includes(cls))) return
        const bases = tags.flatMap(({ base }) => base ?? [])
        const wants = {
          recursive: classes.includes('Recursive'),
          corecursive: classes.includes('Corecursive'),
          classes: bases.flatMap(({ single, own }) => (own == null ? single : [])),
          own: bases.flatMap(({ single, own }) => (own == null ? [] : single.map(cls => ({ cls, over: own })))),
          pairs: bases.flatMap(({ pair, over }) => pair.map(cls => ({ cls, over })))
        }
        // Every recursion scheme maps one layer with the `map` of the base functor, and the Recursive and Corecursive
        // instances hold its Covariant instance.
        const schemes = classes.filter(cls => cls === 'Recursive' || cls === 'Corecursive')
        const missing = [
          ...(classes.includes('BaseFunctor') ? [] : ['BaseFunctor']),
          ...(wants.classes.includes('Covariant') ? [] : [`Covariant for ${decl.getName()}F`])
        ]
        if (schemes.length > 0 && missing.length > 0) {
          throw new DeriveError(
            `${schemes.join(' and ')} of ${decl.getName()} ${schemes.length > 1 ? 'need' : 'needs'} the base functor of ${decl.getName()} and its Covariant instance, because every recursion scheme maps one layer with the map of the base functor. Add:\n` +
              missing.map(line => `    // @derive ${line}`).join('\n'),
            decl
          )
        }
        emitter.baseFunctor(declaredOf(decl), wants)
      })
    }
    attempt(roots[0], () => emitter.finish())
    // Look for unused `@instance` directives only when there are no errors. After an error, an instance may be unused
    // only because the code that refers to its type was never generated.
    if (found.length === 0) {
      const unused = emitter.unused()
      for (const { decl, tag } of instances) {
        if (!unused.includes(tag)) continue
        found.push(
          new DeriveError(
            `The @instance directive for ${tag.typeName} is not used: nothing that is derived in this file refers to a type of that name over a type parameter`,
            decl
          )
        )
      }
    }
    if (found.length === 0) {
      const contents = emitter.out.toString(relativeModule(outDir, sourceFile.getFilePath()), options.header)
      return { contents, extension, modules: emitter.runtimeModules() }
    }
  }

  // Report every error once. An error in a type that two declarations refer to is found twice.
  for (const error of found) {
    if (!errors.some(earlier => earlier.message === error.message)) errors.push(error)
  }
  return null
}

/**
 * Creates the ts-morph project that the source files are added to. The project resolves their imports. With a
 * tsconfig.json it uses the compiler options of that file, and does not add the files that the tsconfig.json lists.
 * Without one it uses default options for ES modules.
 */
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

/** Returns whether `file` is in the directory `dir`, at any depth. Both are absolute paths. */
function isInside(dir: string, file: string): boolean {
  const relative = path.relative(dir, file)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * Derives for files on disk. Returns the path and the contents of each file to write, and writes nothing itself. A path
 * that matches the output pattern is skipped, so generated files can be among `filePaths`. Throws a
 * {@link DeriveErrors} with every error that is found in any of the files.
 *
 * With the `vendor` option, the generated files import the runtime from that directory (see {@link Options.runtime}),
 * and the result also has a copy of each module of the runtime that they need, and of the runtime's licence, to write
 * into the directory. A path in the directory of `vendor` or `runtime` is skipped as well.
 */
export function deriveFiles(
  filePaths: Array<string>,
  options: Options & { tsConfigFilePath?: string; vendor?: string } = {}
): Array<{ path: string; contents: string }> {
  if (options.vendor != null && options.runtime != null) {
    throw new DeriveErrors([
      new DeriveError(
        'The options "vendor" and "runtime" both name the directory that generated files import the runtime from; give one of them'
      )
    ])
  }
  const vendorDir = options.vendor == null ? undefined : path.resolve(options.vendor)
  const runtimeDir = vendorDir ?? (options.runtime == null ? undefined : path.resolve(options.runtime))
  const project = createProject(options.tsConfigFilePath)
  const inputs = new Set(
    filePaths
      .map(file => path.resolve(file))
      .filter(file => !isOutput(file, options.out) && !(runtimeDir != null && isInside(runtimeDir, file)))
  )
  const sourceFiles = [...inputs].map(filePath => project.addSourceFileAtPath(filePath))
  project.resolveSourceFileDependencies()

  const errors: Array<DeriveError> = []
  const relative = (file: string): string => path.relative(process.cwd(), file)
  /**
   * The source file of each output path. It is used to find two source files that would be written to the same output.
   */
  const sources = new Map<string, string>()
  /** The modules of the runtime that the generated files import. */
  const modules = new Set<string>()
  /** A source file for each extension that the generated files import with. */
  const extensions = new Map<string, string>()
  const outputs = sourceFiles.flatMap(sourceFile => {
    const derived = deriveOne(sourceFile, { ...options, runtime: runtimeDir, files: sourceFiles }, errors)
    if (derived == null) return []
    const source = sourceFile.getFilePath()
    const output = outputPath(source, options.out)
    const other = sources.get(output)
    if (other != null) {
      errors.push(
        new DeriveError(
          `${relative(other)} and ${relative(source)} would both be written to ${relative(output)}; give an output pattern that keeps them apart, with {dir} and {name}`
        )
      )
    }
    if (vendorDir != null && isInside(vendorDir, output)) {
      errors.push(
        new DeriveError(
          `${relative(source)} would be written to ${relative(output)}, which is in the directory that the runtime is copied into; give that directory to no other file`
        )
      )
    }
    sources.set(output, source)
    for (const module of derived.modules) modules.add(module)
    if (!extensions.has(derived.extension)) extensions.set(derived.extension, source)
    return [{ path: output, contents: derived.contents }]
  })
  // The copied modules import each other with one extension, the same one as the generated files import them with.
  if (vendorDir != null && extensions.size > 1) {
    const each = [...extensions].map(([extension, source]) => `${relative(source)} gives "${extension}"`)
    errors.push(
      new DeriveError(
        `The files of this run import with different extensions (${each.join(', ')}), and the copy of the runtime can have only one; give the "importExtension" option (--import-extension)`
      )
    )
  }
  if (errors.length > 0) throw new DeriveErrors(errors)
  if (vendorDir == null) return outputs
  const [extension = ''] = extensions.keys()
  return [...outputs, ...vendor([...modules], { dir: vendorDir, extension, header: options.header })]
}
