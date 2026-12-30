import * as path from 'node:path'

import { Project, type SourceFile, ts } from 'ts-morph'
import { Analyzer } from './Analyzer.ts'
import {
  baseClasses,
  checkDirectives,
  type DeriveTag,
  familyTag,
  forClasses,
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

export interface Options {
  /**
   * Extension used when the generated file imports your sources: `.ts`, `.js` or the empty string. By default, the
   * extension of the source file's first relative import. When it has none, what the compiler options of the
   * project's tsconfig.json ask for: `.ts` with `allowImportingTsExtensions` or `rewriteRelativeImportExtensions`,
   * `.js` when modules are resolved as Node.js does (`node16` to `nodenext`), and otherwise none; `.ts` for a
   * project without a tsconfig.json.
   */
  importExtension?: string
  /**
   * Lines to put under the first line of every generated file, as given: comments that switch a linter or formatter
   * off for the file, say. The tool knows nothing about any of them.
   */
  header?: ReadonlyArray<string>
  /**
   * Where the generated file goes. `{dir}` stands for the directory of the source file and `{name}` for its name
   * without the extension. The default is `{dir}/{name}.derived.ts`.
   */
  out?: string
  /**
   * Accept a type parameter where it shares a position with values that cannot be told from it at runtime: `A | null`,
   * `A | undefined`, `value?: A`, and unions with primitives and arrays such as `A | string`. The derived `map` then
   * breaks the composition law when `A` is, or `f` returns, such a value. The default is false: these are errors,
   * except for a type that has an `// @allow-unlawful` directive.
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
  /**
   * The type parameters that the tag's classes are over, when it asks for any that are over one, or over several at
   * once. For the classes over two it is the second, whose instances theirs are kept with.
   */
  over: Array<number> | undefined
  /** The two type parameters that the tag's Bicovariant and Profunctor are over, when it asks for either. */
  pair: [number, number] | undefined
  /**
   * The prefix of the names that are exported for the instances over them: `List` in `ListInstances` and
   * `ListTypeLambda`. The functions are named after it too: `mapList`.
   */
  prefix: string | undefined
  /**
   * For a tag with "for": the classes it asks of the base functor, and the type's own parameters that its Bicovariant
   * is over, with the children.
   */
  base: { classes: Array<string>; over: Array<number> | undefined } | undefined
}

/** Which type parameters each `@derive` directive of a declaration is over, and what its instances are called. */
function resolveTags(decl: Decl): Array<Resolved> {
  const typeParams = decl.getTypeParameters().map(p => p.getName())
  const name = decl.getName()
  /** The exported name of the instances over each type parameter, or several. The first gets the type's own name. */
  const prefixes = new Map<string, string>()
  let first: Array<number> | undefined
  const fail = (reason: string): DeriveError => new DeriveError(reason, decl)
  const names = (indices: ReadonlyArray<number>, separator = ', '): string =>
    indices.map(i => typeParams[i]).join(separator)
  const are = (classes: ReadonlyArray<string>): string => `${classes.join(', ')} ${classes.length > 1 ? 'are' : 'is'}`

  const tags = readDirectives(decl, 'derive').map(text => parseDeriveTag(text, decl))
  const based = tags.some(tag => tag.for == null && tag.classes.includes('BaseFunctor'))
  let bicovariant = false

  /** A tag with "for": its classes are for the base functor of the declaration, which has one more type parameter. */
  const forBase = (tag: DeriveTag): Resolved => {
    const { classes } = tag
    const base = `${name}F`
    if (readDirectives(decl, familyTag).length > 0) {
      throw fail(
        `"for ${tag.for}" is not supported for a family, and ${name} is one ("// @${familyTag}"); "for" names the base functor of a single type`
      )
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
        `${other.join(', ')} cannot be derived with "for" yet; Covariant (or Functor), Foldable, Traversable and Bicovariant (or Bifunctor) can`
      )
    }
    if (tag.as != null) {
      throw fail(
        `The base functor of ${name} is named ${base}, and its instances ${base}Instances; "as" does not rename them`
      )
    }
    const double = classes.includes('Bicovariant')
    const single = classes.filter(cls => cls !== 'Bicovariant')
    if (tag.over != null && single.length > 0) {
      throw fail(
        `${single.join(', ')} for ${base} ${single.length > 1 ? 'are' : 'is'} over its children, and ${single.length > 1 ? 'take' : 'takes'} no "over". Only Bicovariant takes one: it is over type parameters of ${name} and the children`
      )
    }
    if (!double) return { tag, over: undefined, pair: undefined, prefix: undefined, base: { classes, over: undefined } }
    if (typeParams.length === 0) {
      throw fail(
        `${name} has no type parameters, so ${base} has only its children to map, and Bicovariant cannot be derived for it`
      )
    }
    if (bicovariant) throw fail(`${base}Instances already has a Bicovariant`)
    bicovariant = true
    // The last one unless the directive names others: with the children, the last two of the base functor.
    const over = (tag.over ?? typeParams.slice(-1)).map(param => {
      const index = typeParams.indexOf(param)
      if (index < 0) {
        throw fail(
          `Bicovariant for ${base} is over type parameters of ${name} and the children, and ${name} has no type parameter named ${param}. Its type parameters are: ${typeParams.join(', ')}`
        )
      }
      return index
    })
    if (new Set(over).size < over.length)
      throw fail(`Bicovariant for ${base} is over different type parameters of ${name}`)
    return { tag, over: undefined, pair: undefined, prefix: undefined, base: { classes, over } }
  }

  return tags.map(tag => {
    if (tag.for != null) return forBase(tag)
    const { classes } = tag
    const single = classes.filter(cls => singleClasses.includes(cls))
    const double = classes.filter(cls => pairClasses.includes(cls))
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
    // The last one, or two, unless the directive names others, as in Haskell and in Effect's `Kind`.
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

const defaultOut = '{dir}/{name}.derived.ts'

/** What the first line of every generated file starts with. */
export const generated = '// @generated by effect-derive '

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

/**
 * The extension the source file uses in its own relative imports. A file that has none is given what the compiler
 * options of its tsconfig.json ask of an import, and `.ts` when the project was not made from one.
 */
function importExtensionOf(sourceFile: SourceFile): string {
  const specifiers = sourceFile.getImportDeclarations().map(decl => decl.getModuleSpecifierValue())
  const first = specifiers.find(specifier => specifier.startsWith('.'))
  if (first != null) return /\.[jt]s$/.exec(first)?.[0] ?? ''

  const options = sourceFile.getProject().getCompilerOptions()
  if (options.configFilePath == null) return '.ts'
  if (options.allowImportingTsExtensions || options.rewriteRelativeImportExtensions) return '.ts'
  // Node.js resolves an import as it is written, so it names the file that the compiler emits.
  const { Node16, NodeNext } = ts.ModuleResolutionKind
  const { module, moduleResolution } = options
  const node =
    moduleResolution == null
      ? module != null && module >= ts.ModuleKind.Node16 && module <= ts.ModuleKind.NodeNext
      : moduleResolution === Node16 || moduleResolution === NodeNext
  return node ? '.js' : ''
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
    const outDir = path.dirname(outputPath(sourceFile.getFilePath(), options.out))
    const files = new Set(options.files)
    const instances = decls.flatMap(decl =>
      readDirectives(decl, 'instance').flatMap(text => parseInstanceTag(text, decl).map(tag => ({ decl, tag })))
    )
    const analyzer = new Analyzer(options.allowUnlawful)
    const emitter = new Emitter(analyzer, {
      outDir,
      inputFile: sourceFile,
      instanceTags: instances.map(({ tag }) => tag),
      importExtension: options.importExtension ?? importExtensionOf(sourceFile),
      exported: (decl, indices, cls) => {
        if (!files.has(decl.getSourceFile())) return undefined
        const theirs = resolveTags(decl).find(
          ({ tag, over, pair }) =>
            tag.classes.includes(cls) && (pairClasses.includes(cls) ? pair : over)?.join() === indices.join()
        )
        if (theirs?.prefix == null) return undefined
        return { path: outputPath(decl.getSourceFile().getFilePath(), options.out), prefix: theirs.prefix }
      }
    })

    // The functions of a type are named after its exports, so those names are settled before anything is generated.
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
            for (const cls of tag.classes) {
              if (cls === 'Bicovariant' || cls === 'Profunctor')
                emitter.instanceOfTwo(cls, declaredOf(decl), pair, prefix)
            }
          }
        }
        // Once for the type, with what all of its directives ask for: they may be on separate lines.
        const tags = resolved.get(decl) ?? []
        const classes = tags.flatMap(({ tag }) => (tag.for == null ? tag.classes : []))
        if (classes.some(cls => baseClasses.includes(cls))) {
          emitter.baseFunctor(declaredOf(decl), {
            recursive: classes.includes('Recursive'),
            corecursive: classes.includes('Corecursive'),
            asked: tags.flatMap(({ base }) => base?.classes ?? []),
            bimapped: tags.find(({ base }) => base?.over != null)?.base?.over
          })
        }
      })
    }
    attempt(roots[0], () => emitter.finish())
    // After an error, a type may be missing only because what refers to it was not reached.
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
    if (found.length === 0)
      return emitter.out.toString(relativeModule(outDir, sourceFile.getFilePath()), options.header)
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
  const inputs = new Set(filePaths.filter(filePath => !isOutput(filePath, options.out)).map(file => path.resolve(file)))
  const sourceFiles = [...inputs].map(filePath => project.addSourceFileAtPath(filePath))
  project.resolveSourceFileDependencies()

  const errors: Array<DeriveError> = []
  /** The source file that each output is made from. */
  const sources = new Map<string, string>()
  const outputs = sourceFiles.flatMap(sourceFile => {
    const contents = deriveOne(sourceFile, { ...options, files: sourceFiles }, errors)
    if (contents == null) return []
    const source = sourceFile.getFilePath()
    const output = outputPath(source, options.out)
    const other = sources.get(output)
    if (other != null) {
      const [first, second] = [other, source].map(file => path.relative(process.cwd(), file))
      errors.push(
        new DeriveError(
          `${first} and ${second} would both be written to ${path.relative(process.cwd(), output)}; give an output pattern that keeps them apart, with {dir} and {name}`
        )
      )
    }
    sources.set(output, source)
    return [{ path: output, contents }]
  })
  if (errors.length > 0) throw new DeriveErrors(errors)
  return outputs
}
