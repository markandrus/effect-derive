import * as path from 'node:path'

import { type EnumDeclaration, type ExportableNode, type Identifier, Node, type SourceFile, SyntaxKind } from 'ts-morph'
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
  typeText
} from './lower.ts'
import { Out } from './Out.ts'
import {
  type Class,
  classOf,
  consumed,
  flip,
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

export interface EmitOptions {
  /** Directory the generated file is written to; import paths are relative to it. */
  outDir: string
  /** The file whose `@instance` tags are in effect; relative modules in those tags resolve against it. */
  inputFile: SourceFile
  instanceTags: Array<InstanceTag>
  /** Extension used when importing the user's own source files. */
  importExtension: string
  /**
   * What another file of the same run derives itself: the path of that file's output and the name its exports are
   * made from, `List` of `ListInstances` and `mapList`, when a directive there derives the class `cls` for `decl`
   * over the type parameters at `indices`.
   */
  exported?: (decl: Decl, indices: ReadonlyArray<number>, cls: string) => { path: string; prefix: string } | undefined
}

/** The package that generated code imports the type classes and the functions of built-in types from. */
const runtime = '@markandrus/effect-derive-runtime'

interface Builtin {
  /** The module of the runtime that has the type's functions, which are named after it: `mapRecord`. */
  module: string
  /**
   * For each class that the type has no instance of: a message that says why, and what to use instead. It ends
   * without a full stop. The emitter adds how to supply an instance.
   */
  missing?: Partial<Record<Class, string>>
}

const array: Builtin = { module: 'instances/Array' }
const map: Builtin = { module: 'instances/Map' }
// A function that returns a new object each time, as most do, gives equal elements unequal results. Mapping twice
// then merges what mapping once with the composed function keeps apart, so no `map` of a Set obeys the laws.
const set: Builtin = {
  module: 'instances/Set',
  missing: {
    Covariant:
      'Covariant cannot be derived for a Set, because a Set merges equal elements: mapping it with one function and then with another can give fewer elements than mapping it once with the composed function. A Set is Foldable only. Use an array instead',
    Traversable:
      'Traversable cannot be derived for a Set, because a Set cannot be mapped lawfully. A Set is Foldable only. Use an array instead'
  }
}

/** Types of the standard library that the runtime has functions for, over their last type parameter. */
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
  }
}

/** A TypeLambda that has been declared. */
export interface Lambda {
  /** Its name, applied to its own type parameters when it has any: `ExprTypeLambda<P, Q>`. */
  ref: string
  /** Those type parameters as declared, with their constraints. */
  params: Array<string>
  /** What follows an instance of it in an expression: nothing, or `<P, Q>()` where the instance is a function. */
  apply: string
  /**
   * What its `type` applies the type to, for each type parameter of the type: `this["Out1"] & string`, or `P`.
   * `write` gives what to write for a type parameter of the TypeLambda.
   */
  args: (write: (member: Member) => Doc) => Array<Doc>
}

/** A member of the exported object that holds the instances of a type: the class, and the expression for it. */
export interface Instance {
  cls: string
  value: Doc
}

/** The four type parameters of Effect's TypeLambda, as `Kind` takes them. */
type Member = 'In' | 'Out2' | 'Out1' | 'Target'

/** What stands for a type parameter of a type in its TypeLambda: one of the four, or that type parameter itself. */
type Assigned = Member | 'own'

/**
 * The literal type that stands for each type parameter of a TypeLambda where a generated function is handed to
 * `makeAt` of the runtime, which has the same ones in its signatures, and the one for what the function puts in its
 * place: `mapThese<"Out1", "Target", "TargetB">`.
 */
const marker = (member: Member): { at: Doc; out: Doc } => ({ at: `"${member}"`, out: `"${member}B"` })

/** Those of the applicative in `traverse`. */
const applied = ['"FIn"', '"FOut2"', '"FOut1"']

/**
 * Decides what one generated file contains, and collects it in an {@link Out}.
 *
 * `derive.ts` makes one emitter for each source file and asks it for what the directives of the file want: a
 * TypeLambda, the instances of a class, a base functor. The emitter then:
 *
 * - imports what the generated code names: the user's types, the runtime, the output of other files;
 * - finds what stands behind a type that a field refers to ({@link resolve}): an `@instance` directive, a built-in
 *   type of the runtime, or another type of the user's, whose function it then also writes;
 * - writes each function once, with a {@link Printer}, and orders the functions so that each comes after the ones it
 *   calls ({@link ensureFunction});
 * - declares TypeLambdas, and gathers the instances of a type into one exported object ({@link finish}).
 *
 * Base functors are written by the modules in `Emitter/`, which are given the emitter:
 *
 * - `cut.ts` copies a type with its recursive references replaced by a type parameter;
 * - `baseFunctor.ts` writes the base functor of one type, and `schemes.ts` its recursion schemes;
 * - `family.ts` writes the base functors of a family of types, and `familySchemes.ts` its recursion schemes;
 * - `common.ts` has the small pieces of text that they share.
 */
export class Emitter {
  readonly out = new Out()
  private readonly done = new Set<string>()
  /** The generated functions, by name: where `export` goes before each one that is written. */
  private readonly functions = new Map<string, Cell | undefined>()
  /** Members of the exported objects that hold the instances, by object name, and the type each object is for. */
  private objects = new Map<string, { owner: Declared; members: Array<Instance> }>()
  /** Functions that have a name and are not written yet; see {@link ensureFunction}. */
  private readonly pending: Array<{ name: string; method: Method; d: Derivation }> = []
  /** While a function is being written, the functions it has asked for, in that order. */
  private asked: Array<string> | undefined
  /** What is known so far of where each type parameter occurs in each type that has been asked about. */
  private readonly variances = new Map<Derivation, Array<Variance>>()
  /** The fixed point of {@link varianceOf} is being worked out. */
  private settling = false
  private readonly lambdas = new Map<string, Lambda>()
  /** The derivation over two parameters that each `bimap` and `dimap` of the file is of, by the function's name. */
  private readonly pairs = new Map<string, Derivation>()
  readonly analyzer: Analyzer
  private readonly options: EmitOptions

  constructor(analyzer: Analyzer, options: EmitOptions) {
    this.analyzer = analyzer
    this.options = options
  }

  // Imports -----------------------------------------------------------------------------------------------------------

  runtime(module: string): string {
    return `${runtime}/${module}`
  }

  /** The module specifier of a source file, or of another file's output, which is next to its source. */
  private outputOf(file: string): string {
    return relativeModule(this.options.outDir, file.replace(/\.tsx?$/, this.options.importExtension))
  }

  private rebase(specifier: string, from: SourceFile): string {
    if (!specifier.startsWith('.')) return specifier
    return relativeModule(this.options.outDir, path.resolve(from.getDirectoryPath(), specifier))
  }

  /** Imports a type of the user's. A copy that a base functor makes is not imported: the generated file declares it. */
  importDecl(declared: Declared): void {
    if (declared.origin == null) this.importExported(declared.decl, declared.name, this.out)
  }

  /** Import a declaration of the user's under the name it has in its own file: as a type, unless `typeOnly` is off. */
  private importExported(decl: Node & ExportableNode, name: string, out: Out, typeOnly = true): void {
    const module = this.outputOf(decl.getSourceFile().getFilePath())
    // The name it is exported under: its own, "default", or another one from `export { T as U }`.
    const symbol = decl.getSymbol()
    const exported = decl
      .getSourceFile()
      .getExportSymbols()
      .find(candidate => (candidate.getAliasedSymbol() ?? candidate) === symbol)
      ?.getName()
    if (exported == null) {
      throw new DeriveError(`${name} must be exported so that the generated file can import it`, decl)
    }
    if (exported === 'default') out.addDefault(module, name, typeOnly)
    else out.addNamed(module, exported, name, typeOnly)
  }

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

  /** Emit the objects that hold the instances. Call once, after everything else has been generated. */
  finish(): void {
    // An object holding Recursive or Corecursive refers to its base functor's object, so those go last.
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

  /** Make every name that a type uses available in the generated file. */
  importNamesIn(type: Type, out = this.out): void {
    cataType<void>(type, layer => {
      if (layer.kind === 'Ref') this.importName(layer.id, out)
      else if (Node.isTypeQuery(layer.node)) this.importName(leftmost(layer.node.getExprName()), out)
    })
  }

  private importName(id: Identifier | undefined, out: Out): void {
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
      this.importExported(decl, id.getText(), out)
    }
  }

  // Type text ---------------------------------------------------------------------------------------------------------

  /** A type as written. Whatever it names is imported. */
  typeAsWritten(type: Type): Doc {
    this.importNamesIn(type)
    return typeDoc(type)
  }

  /** Whether a type can be written in the generated file: every type of the user's that it names is exported. */
  nameable(type: Type): boolean {
    try {
      this.importNamesIn(type, new Out())
      return true
    } catch (error) {
      if (error instanceof DeriveError) return false
      throw error
    }
  }

  /** Import a type of the runtime, and return what to write for it. */
  runtimeType(module: string, name: string): Cell {
    return this.out.addRuntime(this.runtime(module), name)
  }

  // Instances ---------------------------------------------------------------------------------------------------------

  /** The names of the types that an instance was looked for. */
  private readonly referred = new Set<string>()

  /** Those of the `@instance` directives of the file that are about a type nothing derived refers to. */
  unused(): Array<InstanceTag> {
    return this.options.instanceTags.filter(tag => !this.referred.has(tag.typeName))
  }

  /** The `@instance` directive of the file that supplies `cls` for a referenced type. */
  private tagged(cls: Class, target: Target): InstanceTag | undefined {
    this.referred.add(target.typeName)
    return this.options.instanceTags.find(
      tag =>
        tag.cls === cls &&
        tag.typeName === target.typeName &&
        (tag.over == null ? target.isLastParam : tag.over === target.paramName)
    )
  }

  /** Whether an `@instance` directive of the file is about the type, for any class. */
  supplied(target: Target): boolean {
    this.referred.add(target.typeName)
    return this.options.instanceTags.some(tag => tag.typeName === target.typeName)
  }

  private builtin(target: Target): Builtin | undefined {
    const entry = builtins[target.typeName]
    return entry != null && target.external && target.isLastParam ? entry : undefined
  }

  /** What a referenced type stands for, in the order CONTRIBUTING.md gives. Nothing is imported until asked for. */
  resolve(cls: Class, target: Target, type: Type, origin: Origin | undefined): Resolved {
    const tag = this.tagged(cls, target)
    if (tag != null) {
      const fn = (method: Method): string => {
        const [root, ...rest] = tag.exportName.split('.')
        const module = this.rebase(tag.module, this.options.inputFile)
        // Imported under its own name, unless the generated file already uses that name for something else.
        const local = this.out.canImport(module, root) ? root : `${root}_`
        this.out.addNamed(module, root, local)
        return [local, ...rest, method].join('.')
      }
      return { kind: 'instance', fn, array: false }
    }

    // A type of another file of the run is one of the user's like any other (`local`, below): `ensureFunction`
    // imports its plain function from that file's output when that file derives it, and never its instances.
    const entry = this.builtin(target)
    if (entry != null) {
      const reason = entry.missing?.[cls]
      if (reason != null) {
        // Unsupported, so that a base functor through such a type has the classes that are left.
        const error = new Unsupported(
          `${reason}. To use an instance of your own, supply it with:\n` +
            `    // @instance ${cls} ${target.typeName} from "<module>#<export>"`,
          type.node,
          origin
        )
        return { kind: 'unknown', error }
      }
      // The function that takes a readonly collection takes either. A traversal gives back the type it is given.
      const { typeName } = target
      const fn = (method: Method): Doc =>
        this.out.addRuntime(
          this.runtime(entry.module),
          method === 'traverse' ? `traverse${typeName}` : `${method}${typeName.replace(/^Readonly/, '')}`,
          false
        )
      return { kind: 'instance', fn, array: entry === array }
    }

    if (target.local != null) return { kind: 'local', d: target.local() }

    // `over` is only needed for a parameter that an @instance directive would not take to be meant.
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

  // Variance ----------------------------------------------------------------------------------------------------------

  /**
   * How a referenced type varies in one of its parameters: as the instance that an `@instance` directive supplies
   * says, and otherwise as its own shape does. 0 for a type that nothing is known of.
   */
  through(target: Target): Variance {
    if (this.tagged('Covariant', target) != null) return produced
    if (this.tagged('Contravariant', target) != null) return consumed
    if (this.tagged('Invariant', target) != null) return produced | consumed
    if (this.builtin(target) != null) return produced
    return target.local == null ? 0 : this.varianceOf(target.local())[0]
  }

  /**
   * Where each type parameter that a derivation is over occurs in its declaration. A type may refer to itself, or
   * to one that refers back, inside a function parameter, so this is a least fixed point: start from "nowhere" and
   * look again until nothing changes.
   */
  varianceOf(d: Derivation): ReadonlyArray<Variance> {
    if (!this.variances.has(d)) {
      this.variances.set(
        d,
        d.names.map(() => 0)
      )
      // One that is first asked about while the loop runs is looked at by that loop, which is over all of them: a
      // loop of its own, inside, would go as deep as the types refer to one another.
      if (this.settling) return this.variances.get(d)!
      this.settling = true
      try {
        for (let changed = true; changed; ) {
          changed = false
          for (const [other, known] of this.variances) {
            const vs = other.names.map((_, index) => this.variance(other.shape, index))
            if (vs.join() === known.join()) continue
            this.variances.set(other, vs)
            changed = true
          }
        }
      } finally {
        this.settling = false
      }
    }
    return this.variances.get(d)!
  }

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
          // A type that is given a record parameter whole has the same properties, in the same order.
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

  /** Type parameters as a generated signature declares them: with their constraints, and without their defaults. */
  declared(typeParams: ReadonlyArray<TParam>): Array<string> {
    return typeParams.map(typeParam => {
      if (typeParam.constraint != null) this.importNamesIn(typeParam.constraint)
      return paramText(typeParam)
    })
  }

  /**
   * The name of a function of `d`. `bimap` and `dimap` are named after what is over the second of their two groups
   * alone, since that is where their instance is kept; when another pair of the type has that name, after the two.
   */
  private functionName(method: Method, d: Derivation): string {
    if (method !== 'bimap' && method !== 'dimap') return `${method}${d.name}`
    const name = `${method}${this.analyzer.nameOf(d.declared, d.groups[1].indices)}`
    const owner = this.pairs.get(name) ?? d
    this.pairs.set(name, owner)
    return owner === d ? name : `${method}${d.name}`
  }

  /**
   * Generate one function of `d`, unless it exists already, and return its name. It is exported when it is one that
   * a directive asks for, and otherwise a helper of the file. For a type of another file of the run that derives it
   * as well, it is imported from that file's output.
   *
   * A function that is asked for while another is being written only gets its name then, and is written when that
   * one is done ({@link write}): written inside it, a chain of types that refer to one another would be as many
   * calls deep as it is long, and a few hundred overflow the stack.
   */
  ensureFunction(method: Method, d: Derivation, exported = false): string {
    // No directive asks for a function of two groups that takes a record, so no other file exports one.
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

    const written = this.functions.get(name)
    if (exported && written != null && written.doc === '') {
      this.out.export(name)
      written.doc = 'export '
    }
    return name
  }

  /**
   * Write the function `root` and every function that it leads to, one at a time, and then put them in the file:
   * each after the functions that it calls, in the order in which it calls them.
   */
  private write(root: string): void {
    const written = new Map<string, { doc: Doc; calls: ReadonlyArray<string> }>()
    try {
      for (let next = this.pending.pop(); next != null; next = this.pending.pop()) {
        const { name, method, d } = next
        const constraints = d.declared.params.flatMap(typeParam => typeParam.constraint ?? [])
        const taken = [...d.params, ...words(...constraints.map(constraint => typeText(constraint)))]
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
        const exported = cell('')
        this.functions.set(top.name, exported)
        this.out.chunks.push([exported, doc])
      } else if (written.has(callee) && !seen.has(callee)) {
        seen.add(callee)
        path.push({ name: callee, next: 0 })
      }
    }
  }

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
   * What stands for each type parameter of a type in its TypeLambda: for those in `given`, by index, that type
   * parameter of the TypeLambda, and for the last of the others `Out2` and `Out1`, where those are left. Effect's
   * TypeLambda has no more, so the parameters before those stay as they are, and the TypeLambda carries them as
   * type parameters of its own (see "More type parameters than a TypeLambda has" in docs/classes.md).
   */
  private assign(d: Derivation, given: ReadonlyMap<number, Member>): Array<Assigned> {
    const free = (['Out2', 'Out1'] as const).filter(member => ![...given.values()].includes(member))
    const others = d.params.flatMap((_, i) => (given.has(i) ? [] : [i]))
    const fitting = others.slice(-free.length)
    const rest = free.slice(free.length - fitting.length)
    return d.params.map((_, i) => given.get(i) ?? rest[fitting.indexOf(i)] ?? 'own')
  }

  /** Declare the TypeLambda of a derivation. `prefix` is the exported name without its `TypeLambda` suffix. */
  typeLambda(d: Derivation, prefix: string): Lambda {
    return this.lambda(`${prefix}TypeLambda`, d, this.assign(d, new Map([[d.indices[0], 'Target']])))
  }

  private lambda(name: string, d: Derivation, assigned: ReadonlyArray<Assigned>): Lambda {
    const declared = this.lambdas.get(`${name}:${d.name}`)
    if (declared != null) return declared
    this.out.declare(name, 'type')
    const typeParams = d.declared.params
    const own = typeParams.filter((_, i) => assigned[i] === 'own')
    const { origin } = d.declared

    // A type parameter of the TypeLambda can be any type, so one that stands for a constrained parameter is
    // intersected with the constraint.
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
      // A string literal is a string already.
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
   * A function of `d` at the marker types, as `makeAt` of its class takes it: `mapThese<"Out1", "Target", "TargetB">`.
   * Its type arguments are what the TypeLambda applies the type to, with a marker for each type parameter of the TypeLambda,
   * and then a marker for what the function puts in place of each type parameter it is over. A type parameter that
   * the TypeLambda carries as its own stays as it is: the instance is a function of it.
   *
   * See "Why generated code writes type arguments out" in CONTRIBUTING.md for what this is for.
   */
  atMarkers(method: Method, d: Derivation, lambda: Lambda, fn: string, target = marker('Target')): Doc {
    const of = (member: Member): { at: Doc; out: Doc } => (member === 'Target' ? target : marker(member))
    const at = lambda.args(member => of(member).at)
    const filled = lambda.args(member => of(member).out)
    const outs = d.indices.map(index => filled[index])
    const typeArgs =
      method === 'reduce' || method === 'reduceRightLazy'
        ? [...at, target.out]
        : method === 'traverse'
          ? [...at, ...outs, ...applied]
          : [...at, ...outs]
    // `traverse` takes the applicative first, and its type parameters are those of the function it returns.
    return [method === 'traverse' ? `F => ${fn}(F)` : fn, list('<', typeArgs, '>')]
  }

  /**
   * An instance as a member of the exported object: what `make` makes, or a function that returns it, for a
   * TypeLambda that has type parameters of its own.
   */
  instanceFrom(cls: string, lambda: Lambda, make: Doc): Instance {
    // The mark lets a bundler drop an instance that nothing uses.
    const value = lambda.params.length === 0 ? ['/*#__PURE__*/ ', make] : [`<${lambda.params.join(', ')}>() => `, make]
    return { cls, value }
  }

  /** The instance of a class that the functions `fns` of `d` make. */
  private instance(cls: string, lambda: Lambda, d: Derivation, fns: ReadonlyArray<[Method, string]>): Instance {
    this.out.addNamed(this.runtime(`typeclass/${cls}`), 'makeAt', `make${cls}At`)
    const args = fns.map(([method, fn]) => this.atMarkers(method, d, lambda, fn))
    return this.instanceFrom(cls, lambda, [`make${cls}At<${lambda.ref}>`, list('(', args, ')')])
  }

  /** Add an instance to the exported object `<prefix>Instances`, export its functions, and return an expression for it. */
  instanceOf(cls: string, d: Derivation, prefix: string): string {
    const lambda = this.typeLambda(d, prefix)
    const name = `${prefix}Instances.${cls}${lambda.apply}`
    if (this.done.has(`${cls}Instance:${d.name}`)) return name
    this.done.add(`${cls}Instance:${d.name}`)

    const fns = methodsOf(cls).map((method): [Method, string] => [method, this.ensureFunction(method, d, true)])
    this.addInstance(`${prefix}Instances`, d.declared, this.instance(cls, lambda, d, fns))
    return name
  }

  /**
   * Export the function of a class for a derivation over several type parameters, or over a record parameter. There is no
   * instance to keep it in: no type class of the encoding is over more than two type parameters.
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
   * Bicovariant or Profunctor, over the type parameters at `first` and `second`: `bimap` or `dimap`, a function of
   * the type over both, and the instance, which is kept with the instances over `second` alone.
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
    // Each is alone in its group, where a record parameter would be accepted; these classes take a function for each.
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

  /** The function and the instance of {@link instanceOfTwo}, for a derivation over two type parameters. */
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
    // The TypeLambda that the instances over one parameter have, where it happens to have both where the class does.
    const lambda =
      assigned.join() === single.join()
        ? this.typeLambda(this.analyzer.derivation(declared, [second]), prefix)
        : this.lambda(`${prefix}${cls}TypeLambda`, d, assigned)
    this.addInstance(`${prefix}Instances`, declared, this.instance(cls, lambda, d, [[method, fn]]))
  }

  /** The file that {@link writable} writes to, which is never read. */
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
      // The file has the names of functions that were not written, so the next trial starts a new one.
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

export function relativeModule(fromDir: string, file: string): string {
  const relative = path.relative(fromDir, file).split(path.sep).join('/')
  return relative.startsWith('.') ? relative : `./${relative}`
}
