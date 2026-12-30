import * as path from 'node:path'

import {
  type EnumDeclaration,
  type ExportableNode,
  type Identifier,
  Node,
  type SourceFile,
  SyntaxKind,
  type Symbol as TsSymbol,
  type Type as TsType
} from 'ts-morph'
import { type Analyzer, constrained } from './Analyzer.ts'
import { block, type Cell, cell, commas, type Doc, list, text } from './Doc.ts'
import { type InstanceTag, keyedClasses } from './directives.ts'
import { baseFunctor, type Wants } from './Emitter/baseFunctor.ts'
import { generic, words } from './Emitter/common.ts'
import { family, sortsOf } from './Emitter/family.ts'
import { DeriveError, Unsupported } from './errors.ts'
import {
  type Decl,
  type Declared,
  isExternal,
  leftmost,
  levelOf,
  mentions,
  type Origin,
  type Printed,
  paramText,
  type TParam,
  typeDoc,
  typeText,
  withoutParens
} from './lower.ts'
import { Out } from './Out.ts'
import {
  type Class,
  classOf,
  consumed,
  flip,
  instanceMethodsOf,
  type Method,
  Mismatch,
  methodsOf,
  Printer,
  produced,
  type Resolved,
  through,
  type Variance
} from './Printer.ts'
import { cataShape, reduceShapeF } from './Shape.derived.ts'
import type { Derivation, Shape, Target } from './Shape.ts'
import { nameIndex } from './Shape.ts'
import { cataType } from './Type.derived.ts'
import type { Type } from './Type.ts'

/** The options for one {@link Emitter}, which writes one generated file. */
export interface EmitOptions {
  /** The directory that the generated file is written to. Import paths in the generated file are relative to it. */
  outDir: string
  /**
   * The source file that the generated file is for. Its `@instance` directives apply, and a relative module path in one
   * of them is resolved against this file.
   */
  inputFile: SourceFile
  /** The `@instance` directives of `inputFile`. */
  instanceTags: Array<InstanceTag>
  /** The file extension that the generated file uses when it imports the user's own source files, for example `.ts`. */
  importExtension: string
  /**
   * Looks up whether another source file of the same run derives the class `cls` for the type `decl`, over the type
   * parameters at `indices`. If one does, the generated file imports that function from the other file's output and
   * does not write it again.
   *
   * Returns the path of the other file's output, and the prefix that the names of its exports are made from: with the
   * prefix `List`, the exports are `ListInstances` and `mapList`. Returns `undefined` when no other file derives it.
   */
  exported?: (decl: Decl, indices: ReadonlyArray<number>, cls: string) => { path: string; prefix: string } | undefined
}

/**
 * The package that generated code imports the type classes from, and the functions for the built-in types of the
 * standard library.
 */
const runtime = '@markandrus/effect-derive-runtime'

/**
 * A built-in type: a type that the generator knows how to map, fold and traverse without looking at its declaration.
 * It is either a type of the standard library, which the runtime has functions for, or a type of the `effect` package,
 * which Effect has functions for.
 */
interface Builtin {
  /**
   * The package that declares the type. A reference is to the built-in type only when the type that it names is
   * declared in this package. It is left out for a type of the standard library.
   */
  package?: 'effect'
  /**
   * The module that has the type's functions. For a type of the standard library, it is a module of the runtime, and
   * the functions are named after the type: `mapRecord` in `instances/Record`. For a type of a package, it is a module
   * of that package, which is imported as a namespace: `Option.map` in `effect/Option`.
   */
  module: string
  /**
   * The type parameter that the functions are over. It is the last one, unless this says `'first'`: the values of a
   * `Map<K, V>`, but the value that an `Effect<A, E, R>` succeeds with.
   */
  over?: 'first'
  /**
   * The classes that the type has no instance of. Each one has a message that says why, and what to use instead. The
   * message has no full stop at the end, because the emitter adds a sentence about how to supply an instance.
   */
  missing?: Partial<Record<Class, string>>
}

const array: Builtin = { module: 'instances/Array' }
const map: Builtin = { module: 'instances/Map' }
// A Set has no lawful `map`. A Set merges equal elements, so mapping it with `f` can merge two elements into one. When
// `g` returns a new object on every call, as most functions do, mapping with `f` and then with `g` gives one element
// where mapping once with `a => g(f(a))` gives two. That breaks the composition law.
const set: Builtin = {
  module: 'instances/Set',
  missing: {
    Covariant:
      'Covariant cannot be derived for a Set, because a Set merges equal elements: mapping it with one function and then with another can give fewer elements than mapping it once with the composed function. A Set is Foldable only. Use an array instead',
    Traversable:
      'Traversable cannot be derived for a Set, because a Set cannot be mapped lawfully. A Set is Foldable only. Use an array instead'
  }
}

/** The built-in types, by name. */
const builtins: Record<string, Builtin> = {
  Array: array,
  ReadonlyArray: array,
  Record: { module: 'instances/Record' },
  Map: map,
  ReadonlyMap: map,
  Set: set,
  ReadonlySet: set,
  Promise: {
    module: 'instances/Promise',
    missing: {
      Foldable:
        'Foldable cannot be derived for a Promise, because the value that the Promise resolves to is only available asynchronously. A Promise is Covariant only',
      Traversable:
        'Traversable cannot be derived for a Promise, because the value that the Promise resolves to is only available asynchronously. A Promise is Covariant only'
    }
  },
  Option: { package: 'effect', module: 'effect/Option' },
  Effect: {
    package: 'effect',
    module: 'effect/Effect',
    over: 'first',
    missing: {
      Foldable:
        'Foldable cannot be derived for an Effect, because the value that the Effect succeeds with is only available when it runs. An Effect is Covariant only',
      Traversable:
        'Traversable cannot be derived for an Effect, because the value that the Effect succeeds with is only available when it runs. An Effect is Covariant only'
    }
  }
}

/** A TypeLambda that the generated file declares. */
export interface Lambda {
  /**
   * The name of the TypeLambda, applied to its own type parameters when it has any: `ExprTypeLambda`, or
   * `FooTypeLambda<K>`.
   */
  ref: string
  /** The type parameters of the TypeLambda itself, as it declares them, with their constraints: `K extends string`. */
  params: Array<string>
  /**
   * The text that follows an instance of this TypeLambda in an expression. It is empty, unless the TypeLambda has type
   * parameters of its own. Each instance is then a function of them, and the text is the call: the `<K>()` of
   * `FooInstances.Covariant<K>()`.
   */
  apply: string
  /**
   * Returns the type arguments that the `type` member of the TypeLambda applies the user's type to, one for each type
   * parameter of that type. In `readonly type: These<this["Out1"], this["Target"]>` they are `this["Out1"]` and
   * `this["Target"]`.
   *
   * `write` decides how a member of the TypeLambda is written: `this["Out1"]` in the declaration, or a placeholder such
   * as `"Out1"` in {@link Emitter.atPlaceholders}. A type parameter of the TypeLambda itself is written by name (`K`).
   * A type argument for a type parameter with a constraint is intersected with the constraint: `this["Out1"] & string`.
   */
  args: (write: (member: Member) => Doc) => Array<Doc>
}

/**
 * One member of the exported object that holds the instances of a type (`ExprInstances`): the name of the class, and
 * the expression for the instance.
 */
export interface Instance {
  cls: string
  value: Doc
}

/**
 * The names of the four members of Effect's `TypeLambda`, in the order that `Kind<F, In, Out2, Out1, Target>` takes
 * them.
 */
type Member = 'In' | 'Out2' | 'Out1' | 'Target'

/**
 * How a TypeLambda supplies one type parameter of the user's type: from one of its four members, or with `'own'`, from
 * a type parameter that the TypeLambda declares itself.
 */
type Assigned = Member | 'own'

/**
 * Returns the two placeholder types for one member of a TypeLambda. A placeholder is a string literal type that stands
 * for any type, in the type arguments of a generated function that is passed to `makeAt` of the runtime (see {@link
 * Emitter.atPlaceholders}):
 *
 *     makeCovariantAt<TheseTypeLambda>(mapThese<"Out1", "Target", "NewTarget">)
 *
 * `at` is the placeholder for the member itself (`"Target"`). `out` is the placeholder for the type that the function
 * puts in its place (`"NewTarget"`). The signatures of `makeAt` in the runtime are written with the same literal types.
 */
const placeholder = (member: Member): { at: Doc; out: Doc } => ({ at: `"${member}"`, out: `"New${member}"` })

/**
 * The placeholders for the three type parameters that `traverse` passes through to the applicative: the `R`, `O` and
 * `E` of `Kind<F, R, O, E, B>`.
 */
const applied = ['"FIn"', '"FOut2"', '"FOut1"']

/**
 * Decides what one generated file contains, and collects it in an {@link Out}.
 *
 * `derive.ts` creates one emitter for each source file. It then calls the emitter for everything that the directives of
 * that file ask for, for example a TypeLambda ({@link Emitter.typeLambda}), the instance of a class
 * ({@link Emitter.instanceOf}) or a base functor ({@link Emitter.baseFunctor}). A {@link Printer} writes the text of
 * each function. The emitter does everything around that:
 *
 * - It imports what the generated code names: the user's types, the runtime, and the output of other files.
 * - It finds where the function for a type that a field refers to comes from ({@link Emitter.resolve}): an `@instance`
 *   directive, a built-in type, or another of the user's types. For another of the user's types, it
 *   writes that type's function as well.
 * - It writes each function once, and puts every function after the functions that it calls
 *   ({@link Emitter.ensureFunction}).
 * - It declares TypeLambdas, and gathers the instances of each type into one exported object ({@link Emitter.finish}).
 *
 * Base functors are written by the modules in `Emitter/`. Their functions take the emitter as an argument:
 *
 * - `cut.ts` copies a type with its recursive references replaced by a type parameter.
 * - `baseFunctor.ts` writes the base functor of one type, and `schemes.ts` writes its recursion schemes.
 * - `family.ts` writes the base functors of a family of types, and `familySchemes.ts` writes its recursion schemes.
 * - `common.ts` has the small pieces of text that these modules share.
 */
export class Emitter {
  /** The generated file so far. */
  readonly out = new Out()
  /** Keys for the instances and base functors that have been written already, so that each is written once. */
  private readonly done = new Set<string>()
  /**
   * The generated functions, by name. The value is a placeholder in front of the text of the function. It is empty, and
   * becomes `export ` when the function is exported, which can happen after the function is written. The value is
   * `undefined` for a function that has a name but is not written yet.
   */
  private readonly functions = new Map<string, Cell | undefined>()
  /** The names of the generated functions that are exported. Some of them may not be written yet. */
  private readonly exports = new Set<string>()
  /**
   * The exported objects that hold instances, by name (`ExprInstances`): the type that each object is for, and its
   * members so far.
   */
  private objects = new Map<string, { owner: Declared; members: Array<Instance> }>()
  /** The functions that have a name but are not written yet (see {@link Emitter.ensureFunction}). */
  private readonly pending: Array<{ name: string; method: Method; d: Derivation }> = []
  /**
   * While a function is being written, the names of the functions that it calls, in the order of the calls. It is
   * `undefined` when no function is being written.
   */
  private asked: Array<string> | undefined
  /**
   * The variance that is known so far for each derivation, with one {@link Variance} for each type parameter that the
   * derivation is over (see {@link Emitter.varianceOf}).
   */
  private readonly variances = new Map<Derivation, Array<Variance>>()
  /** True while the loop in {@link Emitter.varianceOf} is running. */
  private settling = false
  /**
   * The derivations whose variances are not final yet: the ones that were first asked about since the last fixed point
   * was reached. A fixed point is final. Computing it asks about every derivation that it depends on, so no derivation
   * that is asked about later can change it. Each new fixed point is therefore computed over this list only, and not
   * over every derivation again.
   */
  private unsettled: Array<Derivation> = []
  /** The TypeLambdas declared so far, by name and derivation. */
  private readonly lambdas = new Map<string, Lambda>()
  /**
   * The derivation over two type parameters that has each `bimap` and `dimap` name of the file (see
   * {@link Emitter.functionName}).
   */
  private readonly pairs = new Map<string, Derivation>()
  readonly analyzer: Analyzer
  private readonly options: EmitOptions

  constructor(analyzer: Analyzer, options: EmitOptions) {
    this.analyzer = analyzer
    this.options = options
  }

  // Imports -----------------------------------------------------------------------------------------------------------

  /** Returns the module specifier for a module of the runtime package. */
  runtime(module: string): string {
    return `${runtime}/${module}`
  }

  /**
   * Returns the module specifier for importing `file`, relative to the output directory. `file` is one of the user's
   * source files, or the output of another file of the run, which is next to its source. Its `.ts` or `.tsx` extension
   * is replaced by the extension from the options.
   */
  private outputOf(file: string): string {
    return relativeModule(this.options.outDir, file.replace(/\.tsx?$/, this.options.importExtension))
  }

  /**
   * Rewrites a relative module specifier that is written in the file `from`, so that it is relative to the output
   * directory. Any other specifier, such as the name of a package, is returned as it is.
   */
  private rebase(specifier: string, from: SourceFile): string {
    if (!specifier.startsWith('.')) return specifier
    return relativeModule(this.options.outDir, path.resolve(from.getDirectoryPath(), specifier))
  }

  /**
   * Imports one of the user's types. A copy that is made for a base functor, such as `ExprF`, is not imported, because
   * the generated file declares it.
   */
  importDecl(declared: Declared): void {
    if (declared.origin == null) this.importExported(declared.decl, declared.name, this.out)
  }

  /**
   * Imports one of the user's declarations into `out`, under the name `name`. The import is type-only unless `typeOnly`
   * is false. Throws when the declaration is not exported. `inCopy` says that the name is written in a copy that a base
   * functor makes, and the error then explains which types need to be exported.
   */
  private importExported(decl: Node & ExportableNode, name: string, out: Out, typeOnly = true, inCopy = false): void {
    const module = this.outputOf(decl.getSourceFile().getFilePath())
    // The name it is exported under: its own, "default", or another one from `export { T as U }`.
    const symbol = decl.getSymbol()
    const exported = decl
      .getSourceFile()
      .getExportSymbols()
      .find(candidate => (candidate.getAliasedSymbol() ?? candidate) === symbol)
      ?.getName()
    if (exported == null) {
      const copied = inCopy
        ? '. Only a type that the recursion goes through is copied into the generated file, and such a type does not need to be exported'
        : ''
      throw new DeriveError(`${name} must be exported so that the generated file can import it${copied}`, decl)
    }
    if (exported === 'default') out.addDefault(module, name, typeOnly)
    else out.addNamed(module, exported, name, typeOnly)
  }

  /**
   * Adds a member to the exported object named `object`, which holds the instances of the type `owner`. Throws when the
   * object already holds the instances of another type.
   */
  addInstance(object: string, owner: Declared, member: Instance): void {
    const entry = this.objects.get(object) ?? { owner, members: [] }
    if (entry.owner !== owner) {
      throw new DeriveError(
        `The generated file would declare "${object}" for both ${entry.owner.name} and ${owner.name}; name one of them with "as"`,
        owner.decl
      )
    }
    entry.members.push(member)
    this.objects.set(object, entry)
  }

  /** Writes the exported objects that hold the instances. Call it once, after everything else has been generated. */
  finish(): void {
    // An object with a Recursive or Corecursive instance refers to the object of its base functor (`F:
    // ExprFInstances.Covariant`), so these objects are written last.
    const late = (entry: { members: Array<Instance> }): boolean =>
      entry.members.some(({ cls }) => cls === 'Recursive' || cls === 'Corecursive')
    const entries = [...this.objects].sort(([, a], [, b]) => Number(late(a)) - Number(late(b)))
    for (const [name, { members }] of entries) {
      this.out.declare(name, 'value')
      this.out.chunks.push(
        block(`export const ${name} = {`, commas(members.map(({ cls, value }) => [`${cls}: `, value])))
      )
    }
    this.objects = new Map()
  }

  /**
   * Imports every name that a type mentions, so that the type can be written in the generated file. `inCopy` is true
   * when the type is a copy that a base functor makes (see `Emitter/cut.ts`).
   */
  importNamesIn(type: Type, out = this.out, inCopy = false): void {
    cataType<void>(type, layer => {
      if (layer.kind === 'Ref') this.importName(layer.id, out, inCopy)
      else if (Node.isTypeQuery(layer.node)) this.importName(leftmost(layer.node.getExprName()), out, inCopy)
    })
  }

  /**
   * Imports the declaration behind an identifier. A name that the user's file imports is imported in the same way: by
   * name, as a namespace, or as a default import. A name that the user's file declares at its top level is imported
   * from that file. Type parameters and names from outside the user's sources, such as the standard library, need no
   * import.
   */
  private importName(id: Identifier | undefined, out: Out, inCopy: boolean): void {
    const decl = id?.getSymbol()?.getDeclarations()[0]
    if (id == null || decl == null || Node.isTypeParameterDeclaration(decl)) return
    const from = id.getSourceFile()

    if (Node.isImportSpecifier(decl)) {
      const module = this.rebase(decl.getImportDeclaration().getModuleSpecifierValue(), from)
      out.addNamed(module, decl.getName(), id.getText(), true)
    } else if (Node.isNamespaceImport(decl)) {
      const importDecl = decl.getFirstAncestorByKindOrThrow(SyntaxKind.ImportDeclaration)
      out.addNamespace(this.rebase(importDecl.getModuleSpecifierValue(), from), id.getText(), true)
    } else if (Node.isImportClause(decl)) {
      const importDecl = decl.getFirstAncestorByKindOrThrow(SyntaxKind.ImportDeclaration)
      out.addDefault(this.rebase(importDecl.getModuleSpecifierValue(), from), id.getText(), true)
    } else if (Node.isExportable(decl) && Node.isSourceFile(decl.getParent())) {
      const sourceFile = decl.getSourceFile()
      if (isExternal(sourceFile)) return
      this.importExported(decl, id.getText(), out, true, inCopy)
    }
  }

  // Type text ---------------------------------------------------------------------------------------------------------

  /** Writes a type as the user wrote it, and imports the names that it mentions. */
  typeAsWritten(type: Type): Doc {
    this.importNamesIn(type)
    return typeDoc(type)
  }

  /**
   * Returns whether a type can be written in the generated file. It cannot when it names one of the user's types that
   * is not exported, because the generated file cannot import that type.
   */
  nameable(type: Type): boolean {
    try {
      this.importNamesIn(type, new Out())
      return true
    } catch (error) {
      if (error instanceof DeriveError) return false
      throw error
    }
  }

  /** Imports a type of the runtime, and returns the text to write for it. */
  runtimeType(module: string, name: string): Cell {
    return this.out.addRuntime(this.runtime(module), name)
  }

  // Instances ---------------------------------------------------------------------------------------------------------

  /**
   * The names of the types that an instance has been looked up for. {@link Emitter.unused} reports the directives about
   * any other type.
   */
  private readonly referred = new Set<string>()

  /**
   * Returns the `@instance` directives of the file that were never needed: nothing that was derived refers to the type
   * that the directive is about.
   */
  unused(): Array<InstanceTag> {
    return this.options.instanceTags.filter(tag => !this.referred.has(tag.typeName))
  }

  /**
   * Returns the `@instance` directive of the file that supplies the class `cls` for a referenced type, if there is one.
   * A directive without `over` is about the last type parameter of its type.
   */
  private tagged(cls: Class, target: Target): InstanceTag | undefined {
    this.referred.add(target.typeName)
    return this.options.instanceTags.find(
      tag =>
        tag.cls === cls &&
        tag.typeName === target.typeName &&
        (tag.over == null ? target.isLastParam : tag.over === target.paramName)
    )
  }

  /** Returns whether any `@instance` directive of the file is about the type, whatever class it supplies. */
  supplied(target: Target): boolean {
    this.referred.add(target.typeName)
    return this.options.instanceTags.some(tag => tag.typeName === target.typeName)
  }

  /**
   * Returns the entry of {@link builtins} for a referenced type. There is one when the reference is to the built-in
   * type of that name, and is about the type parameter that the built-in functions are over.
   *
   * A type of the standard library is recognised by its name. A type of a package must also be declared in that
   * package. A type that is only named `Option`, and is declared in the user's sources or in another package, is not
   * the built-in `Option`.
   */
  private builtin(target: Target): Builtin | undefined {
    const entry = builtins[target.typeName]
    if (entry == null || !target.external) return undefined
    if (entry.package != null && entry.package !== target.package) return undefined
    return (entry.over === 'first' ? target.paramIndex === 0 : target.isLastParam) ? entry : undefined
  }

  /**
   * Finds where the function of the class `cls` for a referenced type comes from. The first of these that applies is
   * used:
   *
   * 1. An `@instance` directive of the file that supplies `cls` for the type.
   * 2. A built-in type: a type of the standard library that the runtime has functions for, or Effect's `Option` or
   *    `Effect` (see {@link builtins}). When that type has no lawful instance of `cls`, the result is an error that
   *    says why.
   * 3. One of the user's own types. Its function is generated from the shape of the type, or imported from the output
   *    of another file of the run when that file derives it (see {@link Emitter.ensureFunction}).
   *
   * When none applies, the result is an error that says how to supply an instance.
   *
   * Resolving a type imports nothing. An import is added when the caller asks the result for a function.
   */
  resolve(cls: Class, target: Target, type: Type, origin: Origin | undefined): Resolved {
    const tag = this.tagged(cls, target)
    if (tag != null) {
      const fn = (method: Method): string => {
        const [root, ...rest] = tag.exportName.split('.')
        const module = this.rebase(tag.module, this.options.inputFile)
        // The instance is imported under its own name. When the generated file already uses that name for something
        // else, the import gets an underscore after it.
        const local = this.out.canImport(module, root) ? root : `${root}_`
        this.out.addNamed(module, root, local)
        return [local, ...rest, method].join('.')
      }
      return { kind: 'instance', fn, array: false, supplied: true }
    }

    // A type that is declared in another file of the run needs no case of its own here. It is one of the user's types
    // (`local`, below), and `ensureFunction` imports its function from that file's output when that file derives it.
    // The instances of the other file are never used: a generated function calls plain functions.
    const entry = this.builtin(target)
    if (entry != null) {
      const reason = entry.missing?.[cls]
      if (reason != null) {
        // The error is an `Unsupported`, which `writable` takes to mean that the class cannot be derived, and not that
        // the run fails. A base functor that goes through such a type then still gets the classes that can be derived.
        const error = new Unsupported(
          `${reason}. To use an instance of your own, supply it with:\n` +
            `    // @instance ${cls} ${target.typeName} from "<module>#<export>"`,
          type.node,
          origin
        )
        return { kind: 'unknown', error }
      }
      const { typeName } = target
      const { package: root } = entry
      if (root != null) {
        // The functions of a package are not imported one by one. The module is imported as a namespace, as Effect's
        // own documentation does, and a function is written as a member of it: `Option.map`.
        const member = (name: string): Doc => [this.out.addModule(entry.module, typeName, root), '.', name]
        // An `Option` has code of its own in each printer. An `Effect` is Covariant only, so `map` is its one method.
        return typeName === 'Option'
          ? { kind: 'option', fn: member }
          : { kind: 'instance', fn: member, array: false, supplied: false }
      }
      // `mapArray` also takes a readonly array, so `Readonly` is left out of the name of the function. A traversal
      // returns the type that it is given, so `traverseReadonlyArray` is a function of its own.
      const fn = (method: Method): Doc =>
        this.out.addRuntime(
          this.runtime(entry.module),
          method === 'traverse' ? `traverse${typeName}` : `${method}${typeName.replace(/^Readonly/, '')}`,
          false
        )
      return { kind: 'instance', fn, array: entry === array, supplied: false }
    }

    if (target.local != null) return { kind: 'local', d: target.local() }

    // An `@instance` directive without `over` is about the last type parameter. The directive that the message suggests
    // therefore has `over` only for another type parameter.
    const over = target.isLastParam || target.paramName == null ? '' : ` over ${target.paramName}`
    return {
      kind: 'unknown',
      error: new DeriveError(
        `No ${cls} instance is known for ${target.typeName}${over === '' ? '' : `${over}, its type parameter number ${target.paramIndex + 1}`}. Supply one with:\n` +
          `    // @instance ${cls} ${target.typeName}${over} from "<module>#<export>"`,
        type.node,
        origin
      )
    }
  }

  /**
   * Returns whether a value of the referenced type `type` is an iterable of the values of its type argument at
   * `paramIndex`, according to the type checker. A `Chunk<A>` is an iterable of its `A`s. A `HashMap<K, V>` is not an
   * iterable of its `V`s, because it iterates over `[K, V]` pairs.
   *
   * `reduceRightLazy` asks this about a type whose Foldable instance comes from an `@instance` directive (see
   * `suppliedFold` in `Printer/reduceRightLazy.ts`). The answer is `false` whenever the checker cannot tell, for
   * example for a reference that leaves the type argument to its default.
   */
  iterates(type: Type, paramIndex: number): boolean {
    const { node } = withoutParens(type)
    if (!Node.isTypeReference(node)) return false
    const element = node.getTypeArguments()[paramIndex]?.getType()
    // An iterable has a method under the well-known symbol `Symbol.iterator`, which returns an iterator. The `next`
    // method of the iterator returns a union: the members with a `value` to yield, and the member that ends the
    // iteration, whose `done` is `true`.
    const typeOf = (symbol: TsSymbol | undefined): TsType | undefined => symbol?.getTypeAtLocation(node)
    const returned = (method: TsType | undefined): TsType | undefined => method?.getCallSignatures()[0]?.getReturnType()
    const iterator = returned(
      typeOf(
        node
          .getType()
          .getProperties()
          .find(property => property.getName().startsWith('__@iterator'))
      )
    )
    const result = returned(typeOf(iterator?.getProperty('next')))
    if (element == null || result == null) return false
    const yielded = (result.isUnion() ? result.getUnionTypes() : [result])
      .filter(member => typeOf(member.getProperty('done'))?.getText() !== 'true')
      .map(member => typeOf(member.getProperty('value')))
    return (
      yielded.length === 1 &&
      yielded[0] != null &&
      yielded[0].isAssignableTo(element) &&
      element.isAssignableTo(yielded[0])
    )
  }

  // Variance ----------------------------------------------------------------------------------------------------------

  /**
   * Returns the variance of a referenced type in one of its type parameters.
   *
   * An `@instance` directive decides it when there is one. A Covariant instance means that the type produces the type
   * parameter, a Contravariant instance that the type consumes it, and an Invariant instance that it does both. A
   * built-in type produces it. One of the user's types has the variance of its own shape. The result is 0 when nothing
   * is known about the type.
   */
  through(target: Target): Variance {
    if (this.tagged('Covariant', target) != null) return produced
    if (this.tagged('Contravariant', target) != null) return consumed
    if (this.tagged('Invariant', target) != null) return produced | consumed
    if (this.builtin(target) != null) return produced
    return target.local == null ? 0 : this.varianceOf(target.local())[0]
  }

  /**
   * Returns the variance of each type parameter that a derivation is over.
   *
   * A type may refer to itself, or to a type that refers back to it, and the reference may be inside a function
   * parameter. The variance of the type then depends on itself. So the result is computed as a least fixed point: every
   * type parameter starts as "does not occur" (0), and the variances are computed again until none of them changes.
   */
  varianceOf(d: Derivation): ReadonlyArray<Variance> {
    if (!this.variances.has(d)) {
      this.variances.set(
        d,
        d.names.map(() => 0)
      )
      this.unsettled.push(d)
      // A derivation that is first asked about while the loop is running starts at 0. The running loop picks it up,
      // because the loop goes over every derivation that is added to the list. A nested loop for it would recurse as
      // deep as the chain of types that refer to one another.
      if (this.settling) return this.variances.get(d)!
      this.settling = true
      try {
        for (let changed = true; changed; ) {
          changed = false
          for (const other of this.unsettled) {
            const vs = other.names.map((_, index) => this.variance(other.shape, index))
            if (vs.join() === this.variances.get(other)!.join()) continue
            this.variances.set(other, vs)
            changed = true
          }
        }
        this.unsettled = []
      } finally {
        this.settling = false
      }
    }
    return this.variances.get(d)!
  }

  /**
   * Returns the variance of the type parameter at `index` in a shape, from what is known so far about the derivations
   * of the types that the shape refers to.
   */
  variance(shape: Shape, index: number): Variance {
    return cataShape<Variance>(shape, layer => {
      switch (layer.kind) {
        case 'TypeParam':
          return layer.index === index ? produced : 0
        case 'Fn':
          return layer.ret | flip((layer.params ?? []).reduce((v, param) => v | param.shape, 0))
        case 'App': {
          const whole = layer.together?.()
          const vs = whole == null ? undefined : this.varianceOf(whole)
          // A type that is passed a record parameter whole has the same properties in the same order. The property at
          // `index` is therefore at the same offset among the properties in the derivation of that type.
          const given = layer.recordParams.find(
            ({ group }) => group.start <= index && index < group.start + group.names.length
          )
          const own = given == null ? 0 : vs![nameIndex(whole!, given.paramIndex) + index - given.group.start]
          return layer.args.reduce(
            (v, arg) =>
              v | through(vs?.[nameIndex(whole!, arg.target.paramIndex)] ?? this.through(arg.target), arg.shape),
            own
          )
        }
        default:
          return reduceShapeF(layer, 0, (v, part) => v | part)
      }
    })
  }

  // Functions ---------------------------------------------------------------------------------------------------------

  /**
   * Returns type parameters as a generated signature declares them: with their constraints and without their defaults
   * (`T extends string`). The names that the constraints mention are imported.
   */
  declared(typeParams: ReadonlyArray<TParam>): Array<string> {
    return typeParams.map(typeParam => {
      if (typeParam.constraint != null) this.importNamesIn(typeParam.constraint)
      return paramText(typeParam)
    })
  }

  /**
   * Returns the name of the function for `method` of the derivation `d`: the method, followed by the name of the
   * derivation, as in `mapExpr`.
   *
   * `bimap` and `dimap` are named differently. Their instance is kept in the object that holds the instances over the
   * second of their two type parameters alone (`TheseInstances.Bicovariant`). So the function is named after the
   * derivation over that type parameter: `bimapThese`. When another pair of type parameters of the same type has that
   * name already, the function is named after both type parameters: `bimapTripleOverBC`.
   */
  private functionName(method: Method, d: Derivation): string {
    if (method !== 'bimap' && method !== 'dimap') return `${method}${d.name}`
    const name = `${method}${this.analyzer.nameOf(d.declared, d.groups[1].indices)}`
    const owner = this.pairs.get(name) ?? d
    this.pairs.set(name, owner)
    return owner === d ? name : `${method}${d.name}`
  }

  /**
   * Makes sure that the function for `method` of `d` exists, and returns its name.
   *
   * The function is exported when `exported` is set, which it is for a function that a directive asks for. It is also
   * exported when it is for a copy that a base functor makes. Such a copy is a named part of the base functor, and its
   * type is exported (`TypeF_Member`), so its functions are too (`mapTypeF_Member`). Any other function is a helper of
   * the file. When the type is declared in another file of the run, and that file derives the same class for it, the
   * function is imported from that file's output and not written again.
   *
   * A function that is asked for while another function is being written only gets its name at that point. It is
   * written when the other function is finished (see {@link Emitter.write}). Writing it straight away would nest the
   * printing of one function inside the printing of another. A chain of types that refer to one another would then be
   * printed as many calls deep as the chain is long, and a chain of a few hundred types would overflow the stack.
   */
  ensureFunction(method: Method, d: Derivation, exported = false): string {
    // No directive asks for a function over two groups that takes a record. So no other file exports one, and there is
    // nothing to import.
    const directive = d.groups.length === 1 || d.groups.every(group => group.kind === 'one')
    const theirs =
      !directive || d.declared.origin != null || d.declared.decl.getSourceFile() === this.options.inputFile
        ? undefined
        : this.options.exported?.(d.declared.decl, d.indices, classOf[method])
    if (theirs != null) {
      this.out.addNamed(this.outputOf(theirs.path), `${method}${theirs.prefix}`)
      return `${method}${theirs.prefix}`
    }

    const name = this.functionName(method, d)
    this.asked?.push(name)
    if (!this.functions.has(name)) {
      this.functions.set(name, undefined)
      this.out.declare(name, 'value', false)
      this.importDecl(d.declared)
      this.pending.push({ name, method, d })
      if (this.asked == null) this.write(name)
    }

    if ((exported || d.declared.origin != null) && !this.exports.has(name)) {
      this.exports.add(name)
      this.out.export(name)
      // A function that is not written yet gets its `export ` when it is written (see {@link Emitter.write}).
      const written = this.functions.get(name)
      if (written != null) written.doc = 'export '
    }
    return name
  }

  /**
   * Writes the function `root` and every function that it calls, directly or through other functions, one at a time. It
   * then adds them to the file so that each function comes after the functions that it calls, in the order in which it
   * calls them.
   */
  private write(root: string): void {
    const written = new Map<string, { doc: Doc; calls: ReadonlyArray<string> }>()
    try {
      for (let next = this.pending.pop(); next != null; next = this.pending.pop()) {
        const { name, method, d } = next
        // A type parameter that the function declares must not hide a name that the function writes in a type. Those
        // names are the type parameters of the type, and every name in their constraints and in the type itself: a
        // field of type `O.Option<A>` means that `traverse` cannot name a type parameter `O`.
        const mentioned = [d.declared.body, ...d.declared.params.flatMap(typeParam => typeParam.constraint ?? [])]
        const taken = [...d.params, ...words(...mentioned.map(type => typeText(type)))]
        this.asked = []
        written.set(name, { doc: new Printer(this, name, d, taken).print(method), calls: this.asked })
      }
    } finally {
      this.asked = undefined
      this.pending.length = 0
    }

    const path = [{ name: root, next: 0 }]
    const seen = new Set([root])
    while (path.length > 0) {
      const top = path[path.length - 1]
      const { doc, calls } = written.get(top.name)!
      const callee = calls[top.next++]
      if (callee == null) {
        path.pop()
        const exported = cell(this.exports.has(top.name) ? 'export ' : '')
        this.functions.set(top.name, exported)
        this.out.chunks.push([exported, doc])
      } else if (written.has(callee) && !seen.has(callee)) {
        seen.add(callee)
        path.push({ name: callee, next: 0 })
      }
    }
  }

  /**
   * Imports an enum as a value, for the `case` labels of a `switch`. Throws when the enum is not declared at the top
   * level of its file.
   */
  importEnum(decl: EnumDeclaration): void {
    if (!Node.isSourceFile(decl.getParent())) {
      throw new DeriveError(
        `The enum ${decl.getName()} is not at the top level of its file, where the generated file could import it`,
        decl
      )
    }
    this.importExported(decl, decl.getName(), this.out, false)
  }

  // Declarations ------------------------------------------------------------------------------------------------------

  /**
   * Decides how a TypeLambda supplies each type parameter of a type.
   *
   * `given` fixes some of them, by index: the type parameter that a class is derived over is the `Target`. Of the other
   * type parameters, the last ones get `Out2` and `Out1`, as far as those two are still free. Effect's TypeLambda has
   * no more members to give out. Every type parameter before those is therefore marked `'own'`: the TypeLambda declares
   * a type parameter of its own for it, and the instances are then functions of that type parameter
   * (`FooInstances.Covariant<K>()`).
   *
   *     These<E, A>         ['Out1', 'Target']                     These<this["Out1"], this["Target"]>
   *     Foo<K, R, E, A>     ['own', 'Out2', 'Out1', 'Target']      Foo<K, this["Out2"], this["Out1"], this["Target"]>
   */
  private assign(d: Derivation, given: ReadonlyMap<number, Member>): Array<Assigned> {
    const free = (['Out2', 'Out1'] as const).filter(member => ![...given.values()].includes(member))
    const others = d.params.flatMap((_, i) => (given.has(i) ? [] : [i]))
    const fitting = others.slice(-free.length)
    const rest = free.slice(free.length - fitting.length)
    return d.params.map((_, i) => given.get(i) ?? rest[fitting.indexOf(i)] ?? 'own')
  }

  /**
   * Declares the TypeLambda of a derivation over one type parameter, which is its `Target`. `prefix` is the exported
   * name without `TypeLambda` at the end: `These` for `TheseTypeLambda`.
   */
  typeLambda(d: Derivation, prefix: string): Lambda {
    return this.lambda(`${prefix}TypeLambda`, d, this.assign(d, new Map([[d.indices[0], 'Target']])))
  }

  /**
   * Declares the TypeLambda named `name` for the type of `d`, which supplies the type parameters of the type as
   * `assigned` says (see {@link Emitter.assign}). A TypeLambda is declared once: a later call returns the same
   * {@link Lambda}.
   */
  private lambda(name: string, d: Derivation, assigned: ReadonlyArray<Assigned>): Lambda {
    const declared = this.lambdas.get(`${name}:${d.name}`)
    if (declared != null) return declared
    this.out.declare(name, 'type')
    const typeParams = d.declared.params
    const own = typeParams.filter((_, i) => assigned[i] === 'own')
    const { origin } = d.declared

    // A member of a TypeLambda, such as `this["Target"]`, can be any type. Where it supplies a type parameter that has
    // a constraint, it is intersected with the constraint, so that the type accepts it: `this["Target"] & string`.
    const arg = (write: (member: Member) => Doc, i: number, within: ReadonlyArray<number> = []): Doc => {
      const typeParam = typeParams[i]
      const constraint = typeParam.constraint
      const plain = (j: number): Doc => (assigned[j] === 'own' ? d.params[j] : write(assigned[j]))
      if (constraint == null || within.includes(i) || assigned[i] === 'own') return plain(i)
      this.importNamesIn(constraint)
      cataType<Type>(constraint, layer => {
        const inside = layer.kind === 'Object' ? typeParams.find(other => mentions(layer, [other])) : undefined
        if (inside == null) return layer
        throw new DeriveError(
          `The constraint of ${typeParam.name} refers to ${inside.name} inside an object type, which a TypeLambda cannot express; give that object type a name: type HasId<${inside.name}> = ...`,
          typeParam.node ?? d.declared.decl,
          origin
        )
      })
      const written = typeDoc(constraint, (param): Printed | undefined => {
        const index = typeParams.indexOf(param)
        if (index < 0) return undefined
        const other = arg(write, index, [...within, i])
        return { doc: other, level: text(other) === text(plain(index)) ? 4 : 0 }
      })
      // A placeholder such as `"Target"` is a string already, so it needs no `& string`.
      if (within.length === 0 && text(written) === 'string' && text(plain(i)).startsWith('"')) return plain(i)
      return [plain(i), ' & ', levelOf(constraint) < 2 ? ['(', written, ')'] : written]
    }
    const args: Lambda['args'] = write => typeParams.map((_, i) => arg(write, i))
    const type = [
      d.typeName,
      list(
        '<',
        args(member => `this["${member}"]`),
        '>'
      )
    ]

    for (const typeParam of own) {
      const { constraint } = typeParam
      const later = typeParams.find(
        other => !own.includes(other) && constraint != null && mentions(constraint, [other])
      )
      if (later != null) {
        throw new DeriveError(
          `The constraint of ${typeParam.name} refers to ${later.name}, which is the ${assigned[typeParams.indexOf(later)]} of the TypeLambda, while ${typeParam.name} is one of the type parameters that the TypeLambda carries (${d.typeName} has more type parameters than Effect's TypeLambda has). Put ${typeParam.name} after the type parameters its constraint does not need`,
          typeParam.node ?? d.declared.decl,
          origin
        )
      }
    }
    const params = this.declared(own)
    const names = own.map(typeParam => typeParam.name)
    const lambda: Lambda = {
      ref: generic(name, names),
      params,
      apply: names.length === 0 ? '' : `<${names.join(', ')}>()`,
      args
    }
    this.lambdas.set(`${name}:${d.name}`, lambda)

    this.importDecl(d.declared)
    const head = `export interface ${generic(name, params)} extends `
    this.out.chunks.push(block([head, this.runtimeType('HKT', 'TypeLambda'), ' {'], [['readonly type: ', type]]))
    return lambda
  }

  /**
   * Writes a generated function at placeholder types, which is how `makeAt` of the function's class takes it:
   *
   *     makeCovariantAt<TheseTypeLambda>(mapThese<"Out1", "Target", "NewTarget">)
   *
   * The type arguments are the ones that the TypeLambda applies the type to, with a placeholder in place of each member
   * of the TypeLambda (`"Out1"`, `"Target"`). After them comes a placeholder for the output of each type parameter that
   * the function is over (`"NewTarget"`). A type parameter that the TypeLambda declares itself is written by name,
   * because the instance is a function of it.
   *
   * The placeholders are there to give the compiler less work. Passing the generic function as it is,
   * `make<TheseTypeLambda>(mapThese)`, is also correct, but TypeScript then has to infer one generic signature from the
   * other. For a type alias, that means working out how the alias varies in its type parameters, which visits every
   * type that the alias refers to, once for each instance. At placeholder types, the function and the parameter of
   * `makeAt` have the same type, and nothing is inferred. A function of another type, or over another type parameter, is
   * still a type error.
   *
   * For a chain of 150 types with two type parameters each, where every type refers to the next one and derives
   * Covariant, `tsc --extendedDiagnostics` reports about 12,600 instantiations with `makeAt` and about 27,000 with
   * `make`, on TypeScript 5.9.3 and on TypeScript 7.1.2. Both versions compile the file either way.
   *
   * The placeholders must be written exactly as the TypeLambda applies the type, including the intersection with a
   * constraint (`"Target" & string`). A type that is only equivalent would be compared member by member, which is the
   * extra work again.
   */
  atPlaceholders(method: Method, d: Derivation, lambda: Lambda, fn: string, target = placeholder('Target')): Doc {
    const of = (member: Member): { at: Doc; out: Doc } => (member === 'Target' ? target : placeholder(member))
    const at = lambda.args(member => of(member).at)
    const filled = lambda.args(member => of(member).out)
    const outs = d.indices.map(index => filled[index])
    const typeArgs =
      method === 'reduce'
        ? [...at, target.out]
        : method === 'traverse'
          ? [...at, ...outs, ...applied]
          : [...at, ...outs]
    // `traverse` takes the applicative and returns the function that has the type parameters, so the type arguments go
    // on the returned function: `F => traverseThese(F)<...>`.
    return [method === 'traverse' ? `F => ${fn}(F)` : fn, list('<', typeArgs, '>')]
  }

  /**
   * Returns an instance as a member of the exported object. Its value is the expression `make`. For a TypeLambda that
   * declares type parameters of its own, the value is a function of those type parameters that returns `make`: `<K>()
   * => makeCovariantAt<FooTypeLambda<K>>(...)`.
   */
  instanceFrom(cls: string, lambda: Lambda, make: Doc): Instance {
    // The `/*#__PURE__*/` annotation lets a bundler drop an instance that nothing uses.
    const value = lambda.params.length === 0 ? ['/*#__PURE__*/ ', make] : [`<${lambda.params.join(', ')}>() => `, make]
    return { cls, value }
  }

  /**
   * Returns the instance of the class `cls` that is made from the generated functions `fns` of `d`. Each function is
   * passed to `makeAt` of the runtime at placeholder types (see {@link Emitter.atPlaceholders}).
   */
  private instance(cls: string, lambda: Lambda, d: Derivation, fns: ReadonlyArray<[Method, string]>): Instance {
    this.out.addNamed(this.runtime(`typeclass/${cls}`), 'makeAt', `make${cls}At`)
    const args = fns.map(([method, fn]) => this.atPlaceholders(method, d, lambda, fn))
    return this.instanceFrom(cls, lambda, [`make${cls}At<${lambda.ref}>`, list('(', args, ')')])
  }

  /**
   * Adds the instance of `cls` to the exported object `<prefix>Instances`, exports the functions that the instance is
   * made from, and returns an expression for the instance: `TheseInstances.Covariant`.
   */
  instanceOf(cls: string, d: Derivation, prefix: string): string {
    const lambda = this.typeLambda(d, prefix)
    const name = `${prefix}Instances.${cls}${lambda.apply}`
    if (this.done.has(`${cls}Instance:${d.name}`)) return name
    this.done.add(`${cls}Instance:${d.name}`)

    // Every function of the class is exported. The instance is made from the methods that the class itself has: for
    // Foldable, `reduce` goes into the instance, and `reduceRightLazy` and `toIterable` are plain functions.
    const names = new Map(methodsOf(cls).map(method => [method, this.ensureFunction(method, d, true)]))
    const fns = instanceMethodsOf(cls).map((method): [Method, string] => [method, names.get(method)!])
    this.addInstance(`${prefix}Instances`, d.declared, this.instance(cls, lambda, d, fns))
    return name
  }

  /**
   * Exports the functions of a class for a derivation over several type parameters, or over a record parameter. They
   * are kept in no instance, because no type class of Effect's encoding is over more than two type parameters. Throws
   * for any class other than Covariant, Foldable and Traversable.
   */
  functionOf(cls: string, d: Derivation): void {
    if (!keyedClasses.includes(cls)) {
      throw new DeriveError(
        `${cls} cannot be derived for ${d.typeName} over ${d.groups[0].kind === 'recordParam' ? `the properties of ${d.over[0].name}` : `${d.names.length} type parameters at once`} (${d.names.join(', ')}); Covariant, Foldable and Traversable can`,
        d.declared.decl
      )
    }
    for (const method of methodsOf(cls)) this.ensureFunction(method, d, true)
  }

  /**
   * Derives Bicovariant or Profunctor over the type parameters at `first` and `second`. This writes the function over
   * both (`bimap` or `dimap`) and the instance. The instance is kept in the same exported object as the instances over
   * `second` alone: `TheseInstances.Bicovariant`.
   */
  instanceOfTwo(
    cls: 'Bicovariant' | 'Profunctor',
    declared: Declared,
    [first, second]: [number, number],
    prefix: string
  ): void {
    if (this.done.has(`${cls}Instance:${prefix}`)) {
      throw new DeriveError(`${prefix}Instances already has a ${cls}; name this one with "as"`, declared.decl)
    }
    this.done.add(`${cls}Instance:${prefix}`)

    const d = this.analyzer.grouped(declared, [[first], [second]])
    // `grouped` accepts a record parameter in a group of its own. These two classes take a function for each type
    // parameter, so a record parameter is rejected here.
    for (const { kind, over } of d.groups) if (kind !== 'one') throw constrained(declared, over[0])
    try {
      this.pairInstance(cls, d, prefix)
    } catch (error) {
      if (!(error instanceof Mismatch)) throw error
      throw new DeriveError(
        `${error.reason.replace(/; derive \w+ instead$/, '')}. ${cls} is ${cls === 'Profunctor' ? 'Contravariant' : 'Covariant'} over ${d.names[0]} and Covariant over ${d.names[1]}`,
        error.at
      )
    }
  }

  /**
   * Writes the function and the instance for {@link Emitter.instanceOfTwo}, given the derivation over the two type
   * parameters.
   */
  pairInstance(cls: 'Bicovariant' | 'Profunctor', d: Derivation, prefix: string): void {
    const { declared } = d
    const [first, second] = d.indices
    const profunctor = cls === 'Profunctor'
    const method = profunctor ? 'dimap' : 'bimap'
    const fn = this.ensureFunction(method, d, true)
    const single = this.assign(d, new Map([[second, 'Target']]))
    const assigned = this.assign(
      d,
      new Map<number, Member>([
        [first, profunctor ? 'In' : 'Out1'],
        [second, 'Target']
      ])
    )
    // The instance reuses the TypeLambda of the instances over the second type parameter alone, when that TypeLambda
    // already has both type parameters where the class needs them. Otherwise it gets a TypeLambda of its own, named
    // `<prefix><cls>TypeLambda`.
    const lambda =
      assigned.join() === single.join()
        ? this.typeLambda(this.analyzer.derivation(declared, [second]), prefix)
        : this.lambda(`${prefix}${cls}TypeLambda`, d, assigned)
    this.addInstance(`${prefix}Instances`, declared, this.instance(cls, lambda, d, [[method, fn]]))
  }

  /** The emitter that {@link Emitter.writable} writes into. Its output is thrown away. */
  private trial: Emitter | undefined

  /**
   * Whether `method` can be written for `d`. To find out, the function is written, with everything that it calls,
   * into a file that is thrown away.
   *
   * The answer is "no" when the class has no function for a type parameter in the position where it occurs
   * ({@link Mismatch}), or when the class does not fit the type ({@link Unsupported}). With `strict`, any other
   * {@link DeriveError} also means "no", for example a type that no instance is known for. Without `strict`, such an
   * error is thrown.
   */
  writable(method: Method, d: Derivation, strict = false): boolean {
    this.trial ??= new Emitter(this.analyzer, this.options)
    try {
      this.trial.ensureFunction(method, d)
      return true
    } catch (error) {
      // After a failure, the trial emitter has the names of functions that were never written. It is dropped, and the
      // next call starts a new one.
      this.trial = undefined
      const cannot = error instanceof Mismatch || error instanceof Unsupported
      if (cannot || (strict && error instanceof DeriveError)) return false
      throw error
    }
  }

  /**
   * Declares an exported function. `head` is the text between the name of the function and its body, including the
   * opening brace, and `lines` are the statements of the body.
   */
  declareFunction(name: string, head: Doc, lines: ReadonlyArray<Doc>): void {
    this.out.declare(name, 'value')
    this.out.chunks.push(block([`export function ${name}`, head], lines))
  }

  /**
   * Writes the base functor of a recursive type, with its instances and recursion schemes. A record with a
   * `// @family` directive gets the base functors of its family instead. `Emitter/baseFunctor.ts` and
   * `Emitter/family.ts` do the work.
   */
  baseFunctor(declared: Declared, wants: Wants): void {
    const sorts = sortsOf(declared)
    const name = `${declared.name}F`
    if (this.done.has(`BaseFunctor:${name}`)) return
    this.done.add(`BaseFunctor:${name}`)
    if (sorts != null) family(this, declared, sorts, wants)
    else baseFunctor(this, declared, name, wants)
  }
}

/**
 * Returns the module specifier for importing `file` from a file in the directory `fromDir`: a relative path with
 * forward slashes, which starts with `./` or `../`.
 */
export function relativeModule(fromDir: string, file: string): string {
  const relative = path.relative(fromDir, file).split(path.sep).join('/')
  return relative.startsWith('.') ? relative : `./${relative}`
}
