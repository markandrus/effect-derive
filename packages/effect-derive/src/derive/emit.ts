import * as path from 'node:path'

import { type EnumDeclaration, type ExportableNode, type Identifier, Node, type SourceFile, SyntaxKind } from 'ts-morph'
import { type Analyzer, constrained } from './analyze.ts'
import {
  block,
  braces,
  type Cell,
  call,
  cell,
  commas,
  type Doc,
  group,
  indent,
  join,
  line,
  list,
  signature,
  text
} from './Doc.ts'
import { familyTag, type InstanceTag, keyedClasses, readDirectives } from './directives.ts'
import { DeriveError, Unsupported } from './errors.ts'
import {
  type Decl,
  Declared,
  isExternal,
  leftmost,
  levelOf,
  mentions,
  type Origin,
  type Printed,
  paramText,
  reachable,
  TParam,
  typeDoc,
  typeText
} from './lower.ts'
import { Out } from './Out.ts'
import {
  type Class,
  classOf,
  consumed,
  flip,
  fresh,
  type Method,
  Mismatch,
  methodsOf,
  Printer,
  produced,
  type Resolved,
  through,
  type Variance
} from './print.ts'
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
  exported?: (decl: Decl, indices: ReadonlyArray<number>, cls: string) => { path: string; stem: string } | undefined
}

/** The package that generated code imports the type classes and the functions of built-in types from. */
const runtime = '@markandrus/effect-derive-runtime'

interface Builtin {
  /** The module of the runtime that has the type's functions, which are named after it: `mapRecord`. */
  module: string
  /** Why the type has no instance of a class, for the classes it has none of. */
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
      'A Set merges elements that are equal, so mapping it with one function and then another can give fewer elements than mapping it once with both; it is Foldable only. Use an array',
    Traversable: 'A Set cannot be mapped lawfully, so it cannot be traversed; it is Foldable only. Use an array'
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
      Foldable: 'What a Promise resolves to is not there to fold until later; it is Covariant only',
      Traversable: 'What a Promise resolves to is not there to traverse until later; it is Covariant only'
    }
  }
}

/** A sort of a family: a property of the record that declares it, and the type under it. */
interface Sort {
  key: string
  declared: Declared
}

/** What a directive asks of {@link Emitter.baseFunctor}. */
export interface Wants {
  recursive: boolean
  corecursive: boolean
  /** The classes that a directive with "for" asks of the base functor: it has them, or the run fails. */
  asked: ReadonlyArray<string>
  /** The type's own parameters that the Bicovariant of such a directive is over, with the children. */
  bimapped: ReadonlyArray<number> | undefined
}

/** A TypeLambda that has been declared. */
interface Lambda {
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
interface Instance {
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

/** A type applied to type arguments, when it has any. */
function generic(name: string, args: ReadonlyArray<string>): string {
  return args.length === 0 ? name : `${name}<${args.join(', ')}>`
}

/**
 * What fills `In`, `Out2` and `Out1` of the TypeLambda of a base functor, for a type with the type parameters
 * `params`: the last two of them in its `Out2` and `Out1`, and nothing in the rest.
 */
function filled(params: ReadonlyArray<string>): string {
  return ['never', 'never', 'never', ...params.slice(-2)].slice(-3).join(', ')
}

/** The names in a type as text, outside its string literals: a name that the generator makes up is none of them. */
function words(...texts: ReadonlyArray<string>): Array<string> {
  return texts.flatMap(text => text.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '').match(/[\w$]+/g) ?? [])
}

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
  private readonly analyzer: Analyzer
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

  /** Import a type of the user's. A copy that a base functor makes is declared in the generated file itself. */
  private importDecl(declared: Declared): void {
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

  private member(object: string, owner: Declared, member: Instance): void {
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
  inDoc(type: Type): Doc {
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
          `No ${cls} instance for ${target.typeName}. ${reason}, or supply an instance of your own with:\n` +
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
      this.out.addNamed(this.outputOf(theirs.path), `${method}${theirs.stem}`)
      return `${method}${theirs.stem}`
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
        written.set(name, { doc: new Printer(this, name, d, taken).emit(method), calls: this.asked })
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

  /** Declare the TypeLambda of a derivation. `stem` is the exported name without its `TypeLambda` suffix. */
  typeLambda(d: Derivation, stem: string): Lambda {
    return this.lambda(`${stem}TypeLambda`, d, this.assign(d, new Map([[d.indices[0], 'Target']])))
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
  private atMarkers(method: Method, d: Derivation, lambda: Lambda, fn: string, target = marker('Target')): Doc {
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
  private made(cls: string, lambda: Lambda, make: Doc): Instance {
    // The mark lets a bundler drop an instance that nothing uses.
    const value = lambda.params.length === 0 ? ['/*#__PURE__*/ ', make] : [`<${lambda.params.join(', ')}>() => `, make]
    return { cls, value }
  }

  /** The instance of a class that the functions `fns` of `d` make. */
  private instance(cls: string, lambda: Lambda, d: Derivation, fns: ReadonlyArray<[Method, string]>): Instance {
    this.out.addNamed(this.runtime(`typeclass/${cls}`), 'makeAt', `make${cls}At`)
    const args = fns.map(([method, fn]) => this.atMarkers(method, d, lambda, fn))
    return this.made(cls, lambda, [`make${cls}At<${lambda.ref}>`, list('(', args, ')')])
  }

  /** Add an instance to the exported object `<stem>Instances`, export its functions, and return an expression for it. */
  instanceOf(cls: string, d: Derivation, stem: string): string {
    const lambda = this.typeLambda(d, stem)
    const name = `${stem}Instances.${cls}${lambda.apply}`
    if (this.done.has(`${cls}Instance:${d.name}`)) return name
    this.done.add(`${cls}Instance:${d.name}`)

    const fns = methodsOf(cls).map((method): [Method, string] => [method, this.ensureFunction(method, d, true)])
    this.member(`${stem}Instances`, d.declared, this.instance(cls, lambda, d, fns))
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
    stem: string
  ): void {
    if (this.done.has(`${cls}Instance:${stem}`)) {
      throw new DeriveError(`${stem}Instances already has a ${cls}; name this one with "as"`, declared.decl)
    }
    this.done.add(`${cls}Instance:${stem}`)

    const d = this.analyzer.grouped(declared, [[first], [second]])
    // Each is alone in its group, where a record parameter would be accepted; these classes take a function for each.
    for (const { kind, over } of d.groups) if (kind !== 'one') throw constrained(declared, over[0])
    try {
      this.pair(cls, d, stem)
    } catch (error) {
      if (!(error instanceof Mismatch)) throw error
      throw new DeriveError(
        `${error.reason.replace(/; derive \w+ instead$/, '')}. ${cls} is ${cls === 'Profunctor' ? 'Contravariant' : 'Covariant'} over ${d.names[0]} and Covariant over ${d.names[1]}`,
        error.at
      )
    }
  }

  /** The function and the instance of {@link instanceOfTwo}, for a derivation over two type parameters. */
  private pair(cls: 'Bicovariant' | 'Profunctor', d: Derivation, stem: string): void {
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
        ? this.typeLambda(this.analyzer.derivation(declared, [second]), stem)
        : this.lambda(`${stem}${cls}TypeLambda`, d, assigned)
    this.member(`${stem}Instances`, declared, this.instance(cls, lambda, d, [[method, fn]]))
  }

  /**
   * `bimap` for a base functor, as Haskell's has it: over the type's own parameters at `over` and over the children,
   * at `children`, in one layer. It is the function of the derivation over those two groups, so it takes what each of
   * the two `map`s takes: a function, or a record for several type parameters, for the properties of a record parameter
   * and for the sorts of a family. Two functions make it the `bimap` of Bicovariant, with the instance.
   *
   * The `map` over the first alone is exported with it, under the name that a derivation which is not over the last
   * type parameter has ({@link Analyzer.nameOf}): `mapExprFOverP`. It changes what one layer has of the type's own
   * parameters and leaves the children.
   */
  private bimapOf(alias: Declared, over: ReadonlyArray<number>, children: number, stem: string): void {
    try {
      this.ensureFunction('map', this.analyzer.derivation(alias, over), true)
      const d = this.analyzer.grouped(alias, [over, [children]])
      if (d.groups.every(group => group.kind === 'one')) this.pair('Bicovariant', d, stem)
      else this.ensureFunction('bimap', d, true)
    } catch (error) {
      if (!(error instanceof Mismatch)) throw error
      throw new DeriveError(
        `${error.reason.replace(/; derive \w+ instead$/, '')}. Bicovariant for ${stem} is Covariant over ${over.map(i => alias.params[i].name).join(', ')} and over the children`,
        error.at
      )
    }
  }

  /**
   * Cut the recursion of some types. Each of `roots` is copied under the name `as`, with every reference to one of
   * the roots replaced. The other types that lie between two roots are copied as well, under names made from `name`,
   * with the references in them replaced too. Each copy has the type parameters of its source and then one more,
   * for what replaces the references: `X` itself for a single root, and for the roots of a family a record `R`,
   * whose property `key` stands for a root; `record` is that parameter's constraint and its properties.
   */
  private cut(
    owner: Declared,
    name: string,
    roots: ReadonlyArray<{ declared: Declared; as: string; key?: string }>,
    record: { constraint: Type; keys: ReadonlyArray<string> } | undefined,
    say: {
      through: (member: Declared, theirs: string, ours: string) => string
      elsewhere: (name: string, reference: string, root: boolean) => string
      origin: Omit<Origin, 'param'>
    }
  ): { param: TParam; copies: Array<Declared> } {
    const params = owner.params.map(p => p.name)
    const sorts = new Set(roots.map(root => root.declared))
    const reached = new Set(roots.flatMap(root => [...reachable(root.declared)]))
    const between = [...reached].filter(
      member => !sorts.has(member) && [...reachable(member)].some(other => sorts.has(other))
    )
    for (const member of between) {
      const theirs = member.params.map(p => p.name)
      if (theirs.join() !== params.join()) {
        throw new DeriveError(say.through(member, `<${theirs.join(', ')}>`, `<${params.join(', ')}>`), member.decl)
      }
    }
    const sources = [
      ...roots.map(root => ({ member: root.declared, as: root.as })),
      ...between.map(member => ({ member, as: `${name}_${member.name}` }))
    ]
    const used = sources.flatMap(({ member }) => [member.name, ...words(typeText(member.body))])
    const X = new TParam(
      fresh(record == null ? 'X' : 'R', [...params, ...used]),
      undefined,
      record?.constraint,
      record?.keys
    )
    const origin: Origin = { ...say.origin, param: X }

    /** What stands at `node` for a reference to a root, or to a type between two, given its type arguments. */
    const replace = new Map<Declared, (node: Node, args: Array<Type>) => Type>()
    for (const { declared, key } of roots) {
      replace.set(declared, (node): Type => {
        const child: Type = { kind: 'Param', node, param: X }
        if (key == null) return child
        const index: Type = { kind: 'Literal', node, text: JSON.stringify(key), value: key }
        return { kind: 'Indexed', node, object: child, index }
      })
    }
    const copies = sources.map(({ member, as }) => {
      const copy = new Declared(as, member.decl, [...member.params, X], origin, () =>
        cataType<Type>(member.body, layer => {
          if (layer.kind !== 'Ref' || layer.target == null) return layer
          const { target, args, node } = layer
          const to = replace.get(target)
          if (to == null) return layer
          if (
            args.length !== params.length ||
            args.some((arg, i) => arg.kind !== 'Param' || arg.param.name !== params[i])
          ) {
            throw new DeriveError(say.elsewhere(layer.name, node.getText(), sorts.has(target)), node)
          }
          return to(node, args)
        })
      )
      // The directive of the type holds for all that is made from it, and so for every copy; the directive of a type
      // that is copied holds for its copy.
      copy.allowUnlawful = owner.allowUnlawful || member.allowUnlawful
      if (!sorts.has(member)) {
        replace.set(member, (node, args): Type => {
          const child: Type = { kind: 'Param', node, param: X }
          return { kind: 'Ref', node, name: as, id: undefined, decl: undefined, target: copy, args: [...args, child] }
        })
      }
      return copy
    })

    // Whatever is wrong with a copy is found here, before anything is made of any of them.
    for (const copy of copies) void copy.body
    return { param: X, copies }
  }

  /**
   * Declare the copies that {@link cut} makes. A type parameter that a copy no longer mentions is declared with an
   * underscore, which is what a project that compiles with `noUnusedParameters` wants of it. It stays where it is: the
   * functions, the TypeLambda and the user's code give every base functor of a type the same type arguments.
   */
  private aliases(copies: ReadonlyArray<Declared>): void {
    for (const copy of copies) {
      this.importNamesIn(copy.body)
      const definition = typeText(copy.body)
      const names = copy.params.map(p => p.name)
      const taken = [...names, ...words(definition)]
      const typeParams = this.declared(copy.params).map((declared, i) => {
        const param = [copy.params[i]]
        const used =
          mentions(copy.body, param) ||
          copy.params.some((other, j) => j !== i && other.constraint != null && mentions(other.constraint, param))
        if (used || names[i].startsWith('_')) return declared
        const renamed = fresh(`_${names[i]}`, taken)
        taken.push(renamed)
        return renamed + declared.slice(names[i].length)
      })
      this.out.declare(copy.name, 'type')
      this.out.chunks.push([`export type ${copy.name}<${typeParams.join(', ')}> = `, typeDoc(copy.body)])
    }
  }

  /** The file that {@link writable} writes to, which is never read. */
  private trial: Emitter | undefined

  /**
   * Whether `method` can be written for `d`: it is written, with all that it calls, into a file that is thrown away.
   * It cannot when the class at hand has no function for a type parameter where it occurs ({@link Mismatch}), or does
   * not fit the type ({@link Unsupported}); with `strict`, any other error is taken for the same, such as a type
   * that no instance is known for.
   */
  private writable(method: Method, d: Derivation, strict = false): boolean {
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

  /** Whether {@link bimapOf} can be written for a base functor. */
  private bimappable(alias: Declared, over: ReadonlyArray<number>, children: number, strict = false): boolean {
    return (
      this.writable('map', this.analyzer.derivation(alias, over), strict) &&
      this.writable('bimap', this.analyzer.grouped(alias, [over, [children]]), strict)
    )
  }

  /**
   * Add Recursive or Corecursive (with `family`, the one of a family) to the instances of a type. `F` is the Covariant
   * of its base functor, and `identity` what goes from the type to a layer of it, or back. For a type with type
   * parameters the member is a function of them that returns the instance.
   */
  private fixpoint(
    cls: 'Recursive' | 'Corecursive',
    owner: Declared,
    lambda: Lambda,
    F: Doc,
    identity: Doc,
    family = ''
  ): void {
    const params = owner.params.map(p => p.name)
    const declared = this.declared(owner.params)
    const fill = params.length === 0 ? '' : `, ${filled(params)}`
    const type = [
      this.runtimeType(`typeclass/${cls}${family}`, `${cls}${family}`),
      `<${generic(owner.name, params)}, ${lambda.ref}${fill}>`
    ]
    const instance = list(
      '{',
      [
        ['F: ', F],
        [cls === 'Recursive' ? 'project: ' : 'embed: ', identity]
      ],
      '}',
      line
    )
    const value =
      declared.length === 0
        ? [instance, ' satisfies ', type, ' as ', type]
        : [`<${declared.join(', ')}>(): `, type, ' =>', group(indent([line, '(', instance, ')']))]
    this.member(`${owner.name}Instances`, owner, { cls, value })
  }

  /** Declare an exported function: `head` is what is between its name and its body, with the brace. */
  private fn(name: string, head: Doc, lines: ReadonlyArray<Doc>): void {
    this.out.declare(name, 'value')
    this.out.chunks.push(block([`export function ${name}`, head], lines))
  }

  /**
   * Declare the base functor of a recursive type: the same type with each recursive occurrence replaced by a new
   * type parameter. Covariant is always derived for it; Foldable and Traversable whenever its shape allows. A record
   * with a `// @family` directive gets the base functors of its family instead ({@link family}).
   */
  baseFunctor(declared: Declared, wants: Wants): void {
    const sorts = this.sortsOf(declared)
    const typeName = declared.name
    const name = `${typeName}F`
    if (this.done.has(`BaseFunctor:${name}`)) return
    this.done.add(`BaseFunctor:${name}`)
    if (sorts != null) {
      this.family(declared, sorts, wants)
      return
    }

    const params = declared.params.map(p => p.name)
    const self = generic(typeName, params)
    const { copies } = this.cut(declared, name, [{ declared, as: name }], undefined, {
      through: (member, theirs, ours) =>
        `${typeName} recurs through ${member.name}, which has different type parameters (${theirs} rather than ${ours}); such a family has no base functor`,
      elsewhere: (other, reference, root) =>
        `${typeName} refers to ${root ? 'itself' : other} at different type arguments (${reference}); such a type has no base functor`,
      origin: {
        where: () => `the base functor of ${typeName}`,
        recursion: () => self,
        owner: declared.decl,
        directive: 'the type',
        lacks: 'such a type has no base functor'
      }
    })
    const used = [typeName, ...words(typeText(declared.body), ...this.declared(declared.params))]
    const d = this.analyzer.derivation(copies[0], [params.length])

    this.aliases(copies)
    const covariant = this.instanceOf('Covariant', d, name)
    for (const cls of ['Foldable', 'Traversable']) {
      // Asked for by name, it is written, or the run fails with the reason; otherwise it is there when the shape allows.
      if (wants.asked.includes(cls) || methodsOf(cls).every(method => this.writable(method, d))) {
        this.instanceOf(cls, d, name)
      }
    }
    if (wants.bimapped != null) this.bimapOf(d.declared, wants.bimapped, params.length, name)

    const typeParams = this.declared(declared.params)
    const mapF = this.ensureFunction('map', d, true)
    const B = fresh('B', [...params, ...used])
    const S = fresh('S', [...params, ...used, B])
    const functor = (child: Doc): Doc => [`${name}<`, join(', ', [...params, child]), '>']
    const map = (from: Doc, to: Doc): Doc => [`${mapF}<`, join(', ', [...params, from, to]), '>']
    // The schemes as plain functions, which are those of the same names in the runtime at the instances of the type.

    if (wants.recursive || wants.corecursive) this.importDecl(declared)
    const lambda = wants.recursive || wants.corecursive ? this.typeLambda(d, name) : undefined
    if (wants.recursive && lambda != null) {
      this.fixpoint('Recursive', declared, lambda, covariant, 't => t')
      const again = `cata${typeName}<${[...params, B].join(', ')}>`
      const children = call(`${mapF}<${[...params, self, B].join(', ')}>`, [
        'self',
        ['child => ', call(again, ['child', 'alg'])]
      ])
      const args = [`self: ${self}`, `alg: (layer: ${generic(name, [...params, B])}) => ${B}`]
      this.fn(`cata${typeName}`, signature([...typeParams, B], args, B), [['return ', call('alg', [children])]])
      // The same, with each child paired with its result.
      const pair = `[${self}, ${B}]`
      const paired = call(`${mapF}<${[...params, self, pair].join(', ')}>`, [
        'self',
        [
          'child => ',
          list('[', ['child', call(`para${typeName}<${[...params, B].join(', ')}>`, ['child', 'alg'])], ']')
        ]
      ])
      const paraArgs = [`self: ${self}`, `alg: (layer: ${generic(name, [...params, pair])}) => ${B}`]
      this.fn(`para${typeName}`, signature([...typeParams, B], paraArgs, B), [['return ', call('alg', [paired])]])
      // A fold to the pair of the helper's result and the main one's, of which the helper sees the first only.
      const H = fresh('H', [...params, ...used, B])
      const both = `readonly [${H}, ${B}]`
      const zygoArgs = [
        `self: ${self}`,
        ['helper: (layer: ', functor(H), `) => ${H}`],
        ['main: (layer: ', functor(both), `) => ${B}`]
      ]
      const step = list('[', [call('helper', [call(map(both, H), ['layer', 'pair => pair[0]'])]), 'main(layer)'], ']')
      this.fn(`zygo${typeName}`, signature([...typeParams, H, B], zygoArgs, B), [
        ['return ', call(`cata${typeName}<${[...params, both].join(', ')}>`, ['self', ['layer => ', step]]), '[1]']
      ])
      // A fold to each result together with the layer of results it was made from, which is what a step is handed.
      const cofree = [this.runtimeType('data/Cofree', 'Cofree'), `<${lambda.ref}, ${filled(params)}, ${B}>`]
      const histoArgs = [`self: ${self}`, ['alg: (layer: ', functor(cofree), `) => ${B}`]]
      this.fn(`histo${typeName}`, signature([...typeParams, B], histoArgs, B), [
        block(
          [`const go = (child: ${self}): `, cofree, ' => {'],
          [['const layer = ', call(map(self, cofree), ['child', 'go'])], 'return [alg(layer), layer]']
        ),
        'return go(self)[0]'
      ])
    }
    if (wants.corecursive && lambda != null) {
      this.fixpoint('Corecursive', declared, lambda, covariant, 't => t')
      const again = `ana${typeName}<${[...params, S].join(', ')}>`
      const layer = call(`${mapF}<${[...params, S, self].join(', ')}>`, [
        'coalg(seed)',
        ['next => ', call(again, ['next', 'coalg'])]
      ])
      const args = [`seed: ${S}`, `coalg: (seed: ${S}) => ${generic(name, [...params, S])}`]
      this.fn(`ana${typeName}`, signature([...typeParams, S], args, self), [['return ', layer]])
      // The same, where a position of a layer may also be a finished substructure.
      const step = `{ seed: ${S} } | { done: ${self} }`
      const more = call(`apo${typeName}<${[...params, S].join(', ')}>`, ['next.seed', 'coalg'])
      const stepped = call(`${mapF}<${[...params, step, self].join(', ')}>`, [
        'coalg(seed)',
        ['next => ("seed" in next ? ', more, ' : next.done)']
      ])
      const apoArgs = [`seed: ${S}`, `coalg: (seed: ${S}) => ${generic(name, [...params, step])}`]
      this.fn(`apo${typeName}`, signature([...typeParams, S], apoArgs, self), [['return ', stepped]])
      // The same, where a position of a layer may also be a further layer, whose positions are again one or the other.
      const free = [this.runtimeType('data/Free', 'Free'), `<${lambda.ref}, ${filled(params)}, ${S}>`]
      const futuArgs = [`seed: ${S}`, [`coalg: (seed: ${S}) => `, functor(free)]]
      const built = call(map(free, self), ['fa', 'free => layer(free.type === "Pure" ? coalg(free.a) : free.fa)'])
      this.fn(`futu${typeName}`, signature([...typeParams, S], futuArgs, self), [
        ['const layer = (fa: ', functor(free), `): ${self} =>`, group(indent([line, built]))],
        'return layer(coalg(seed))'
      ])
    }
    // An unfold and then a fold, a layer at a time: it never has a value of the type, so the base functor is enough.
    const refold = call(`hylo${typeName}<${[...params, S, B].join(', ')}>`, ['next', 'alg', 'coalg'])
    const hyloArgs = [
      `seed: ${S}`,
      `alg: (layer: ${generic(name, [...params, B])}) => ${B}`,
      `coalg: (seed: ${S}) => ${generic(name, [...params, S])}`
    ]
    this.fn(`hylo${typeName}`, signature([...typeParams, S, B], hyloArgs, B), [
      ['return ', call('alg', [call(map(S, B), ['coalg(seed)', ['next => ', refold]])])]
    ])
  }

  /**
   * The sorts of a family of types, when `decl` declares one, which only its `// @family` directive says: the shape
   * of a type never does. The type is then a record whose every property is a sort, under its name: a type alias or
   * an interface of the user's, written at the type parameters of the family.
   */
  private sortsOf(declared: Declared): Array<Sort> | undefined {
    const { decl, name: typeName, raw } = declared
    if (readDirectives(decl, familyTag).length === 0) return undefined
    const members = raw.kind === 'Object' && declared.bases.length === 0 ? raw.members : []
    const params = declared.params.map(p => p.name)
    const at = (sort: Declared): string => generic(sort.name, params)
    const wrong = (what: string, member: Node): DeriveError =>
      new DeriveError(
        `${typeName} has a "// @${familyTag}" directive, which says that it is a family of types: a record whose every property is a sort, under its name. ${what}`,
        member
      )
    if (members.length === 0) {
      throw wrong(
        'It is not an object type with properties, written out (and not an interface that extends another)',
        decl
      )
    }
    const sorts: Array<Sort> = []
    for (const member of members) {
      const { node } = member
      if (member.kind !== 'Property' || !/^[A-Za-z_$][\w$]*$/.test(member.key) || member.optional) {
        throw wrong(`"${node.getText()}" is not a property with a plain name that is always there`, node)
      }
      const { key, type } = member
      const written = type.node.getText()
      const sort = type.kind === 'Ref' && type.target != null && !type.target.external ? type.target : undefined
      if (sort == null) {
        throw wrong(`Its property "${key}" is "${written}", which is not a type alias or an interface of yours`, node)
      }
      const theirs = sort.params.map(p => p.name)
      if (theirs.join() !== params.join()) {
        throw wrong(
          `Its sort ${key} is ${sort.name}, which has different type parameters from the family (<${theirs.join(', ')}> rather than <${params.join(', ')}>)`,
          node
        )
      }
      if (written.replace(/\s/g, '') !== at(sort).replace(/\s/g, '')) {
        throw wrong(
          `Its property "${key}" is "${written}"; a sort is written at the type parameters of the family, as ${at(sort)}`,
          node
        )
      }
      const twice = sorts.find(other => other.declared === sort)
      if (twice != null) {
        throw wrong(`Its properties "${twice.key}" and "${key}" are the same type, ${sort.name}; list it once`, node)
      }
      if (reachable(sort).has(declared)) {
        throw wrong(
          `Its sort ${key} refers to ${typeName} itself, which is the record of the sorts and not one of them`,
          node
        )
      }
      sorts.push({ key, declared: sort })
    }
    return sorts
  }

  /**
   * Declare the base functors of a family of mutually recursive types, which `decl` lists as a record from the name
   * of each sort to its type. The base functor of a sort is the sort with a reference to any sort replaced by that
   * sort's property of a new type parameter, the record of carriers. The analyzer takes that parameter for a record
   * parameter, so the functions are those of a derivation over one, which take a function for each sort. The record
   * of base functors is the functor of the family, and has the instances that the schemes for families in the
   * runtime take.
   */
  private family(declared: Declared, sorts: ReadonlyArray<Sort>, wants: Wants): void {
    const { decl, name: typeName } = declared
    const name = `${typeName}F`
    const params = declared.params.map(p => p.name)
    const at = (type: string): string => generic(type, params)
    const self = at(typeName)
    const record = `${typeName}Sorts`
    const functorOf = (key: string): string => `${typeName}${key}F`
    /** A reference to a type that the generated file declares. */
    const made = (name: string, target: Declared | undefined, args: Array<Type>): Type => {
      return { kind: 'Ref', node: decl, name, id: undefined, decl: undefined, target, args }
    }

    const { param, copies } = this.cut(
      declared,
      name,
      sorts.map(sort => ({ declared: sort.declared, as: functorOf(sort.key), key: sort.key })),
      { constraint: made(record, undefined, []), keys: sorts.map(sort => sort.key) },
      {
        through: (member, theirs, ours) =>
          `The family ${typeName} goes through ${member.name}, which refers to a sort and has different type parameters from the family (${theirs} rather than ${ours}); such a family has no base functors`,
        elsewhere: (other, reference) =>
          `The family ${typeName} has ${other} at its own type parameters, and it is used here at others (${reference}); such a family has no base functors`,
        origin: {
          where: node => {
            const inside = [node, ...node.getAncestors()].find(
              n => Node.isTypeAliasDeclaration(n) || Node.isInterfaceDeclaration(n)
            )
            return `the family ${typeName}${inside == null || inside === decl ? '' : `, in ${inside.getName()}`}`
          },
          recursion: key => {
            const sort = sorts.find(candidate => candidate.key === key)
            return sort == null ? `a sort of ${typeName}` : at(sort.declared.name)
          },
          owner: decl,
          directive: `${typeName}, the family`,
          lacks: 'such a family has no base functors'
        }
      }
    )
    const R = param.name
    // The functor of the family is the record of the base functors: the TypeLambda is of it.
    const typeArgs = [...declared.params, param].map(
      (typeParam): Type => ({ kind: 'Param', node: decl, param: typeParam })
    )
    const whole = new Declared(name, decl, [...declared.params, param], copies[0].origin, () => ({
      kind: 'Object',
      node: decl,
      members: sorts.map((sort, i) => ({
        kind: 'Property',
        node: decl,
        name: sort.key,
        key: sort.key,
        readonly: false,
        optional: false,
        type: made(functorOf(sort.key), copies[i], typeArgs),
        allowed: false
      }))
    }))
    whole.allowUnlawful = false
    whole.discriminator = undefined
    const typeParams = this.declared(whole.params).join(', ')
    const index = [params.length]
    const functors = sorts.map((_, i) => this.analyzer.derivation(copies[i], index))
    /** Something for each sort, under its name, one to a line. */
    const each = (write: (sort: Sort, i: number) => Doc): Array<Doc> =>
      sorts.map((sort, i) => [`${sort.key}: `, write(sort, i)])

    this.out.declare(record, 'type')
    this.out.chunks.push([`export type ${record} = `, braces(sorts.map(sort => `${sort.key}: unknown`))])
    this.aliases(copies)
    this.out.declare(name, 'type')
    this.out.chunks.push(
      block(
        `export interface ${name}<${typeParams}> {`,
        each(sort => `${functorOf(sort.key)}<${[...params, R].join(', ')}>`)
      )
    )
    const lambda = this.typeLambda(this.analyzer.derivation(whole, index), name)

    const maps = functors.map(d => this.ensureFunction('map', d, true))
    this.out.addNamed(this.runtime('typeclass/CovariantFamily'), 'makeAt', 'makeCovariantFamilyAt')
    const Markers = this.runtimeType('typeclass/CovariantFamily', 'Markers')
    // The carriers at the marker types are a record of them, one for each sort.
    const carriers = { at: [Markers, `<"Target", keyof ${record}>`], out: [Markers, `<"TargetB", keyof ${record}>`] }
    const members = each((_, i) => this.atMarkers('map', functors[i], lambda, maps[i], carriers))
    const make = [block(`makeCovariantFamilyAt<${lambda.ref}, keyof ${record}>({`, commas(members)), ')']
    this.member(`${name}Instances`, whole, this.made('Covariant', lambda, make))
    // Each base functor has the folds and the traversal that its own shape allows.
    for (const cls of ['Foldable', 'Traversable']) {
      for (const d of functors) {
        const methods = methodsOf(cls)
        if (methods.every(method => this.writable(method, d))) for (const m of methods) this.ensureFunction(m, d, true)
      }
    }
    // The family says what its type parameters are, so its base functors are mapped over all of them, whatever the
    // sorts derive for themselves. No directive asks for these functions: when one of them cannot be written, because
    // a type parameter is consumed somewhere or is in a position that no `map` is derived for, the family has none
    // of them, and that is not an error.
    if (params.length > 0) {
      const over = params.map((_, i) => i)
      let mappable: boolean
      try {
        mappable = functors.every(d => this.bimappable(d.declared, over, params.length, true))
      } catch (error) {
        if (!(error instanceof DeriveError)) throw error
        mappable = false
      }
      if (mappable) for (const d of functors) this.bimapOf(d.declared, over, params.length, name)
    }

    if (wants.recursive || wants.corecursive) {
      this.importDecl(declared)
      for (const sort of sorts) this.importDecl(sort.declared)
    }
    const F = `${name}Instances.Covariant${lambda.apply}`
    const identity = list(
      '{',
      sorts.map(sort => `${sort.key}: t => t`),
      '}',
      line
    )
    const carrier = (sort: Sort): string => `${R}[${JSON.stringify(sort.key)}]`
    const functor = (sort: Sort, carriers = R): string => `${functorOf(sort.key)}<${[...params, carriers].join(', ')}>`
    /** The same, at carriers that the runtime has a type for. */
    const functorAt = (sort: Sort, carriers: Doc): Doc => [
      `${functorOf(sort.key)}<`,
      join(', ', [...params, carriers]),
      '>'
    ]
    const type = (sort: Sort): string => at(sort.declared.name)
    const K = fresh('K', [...params, R])
    /**
     * A fold or an unfold of the family as a plain function `fn`, which is the scheme of that name for a family at
     * its instances: it takes a record `arg` with a function for each sort, of the type that `takes` gives, and
     * returns a record `local` with one from `from` to `result` for each, which is `value` of its argument `x`.
     */
    const scheme = (
      fn: string,
      [arg, local, x]: [string, string, string],
      [takes, from, result]: Array<(sort: Sort) => string>,
      value: (sort: Sort, i: number) => Doc,
      more: ReadonlyArray<Doc> = []
    ): void => {
      const returns = each(sort => `(${x}: ${from(sort)}) => ${result(sort)}`)
      const made = each((sort, i) => [`(${x}: ${from(sort)}): ${result(sort)} => `, value(sort, i)])
      this.fn(
        fn,
        [`<${typeParams}>(${arg}: `, block('{', each(takes)), '): ', block('{', returns), ' {'],
        [block(`const ${local} = {`, commas(made)), ...more, `return ${local}`]
      )
    }
    /** A record with a function for each sort, from `from` to `result`, which is `value` of its argument `x`. */
    const functions = (
      head: Doc,
      x: string,
      [from, result]: Array<(sort: Sort) => Doc>,
      value: (sort: Sort, i: number) => Doc
    ): Doc =>
      block(head, commas(each((sort, i) => [`(${x}: `, from(sort), '): ', result(sort), ' => ', value(sort, i)])))
    /**
     * One of the other schemes, declared as {@link scheme} declares one: it has the type parameters `declared`, takes
     * a record for each of `args`, and returns a record with a function from `from` to `result` for each sort.
     */
    const declare = (
      fn: string,
      declared: ReadonlyArray<string>,
      args: ReadonlyArray<[name: string, takes: (sort: Sort) => Doc]>,
      [x, from, result]: [string, (sort: Sort) => string, (sort: Sort) => string],
      lines: ReadonlyArray<Doc>
    ): void => {
      const taken = args.map(([arg, takes]) => [`${arg}: `, block('{', each(takes))])
      const returns = each(sort => `(${x}: ${from(sort)}) => ${result(sort)}`)
      this.fn(fn, [`<${declared.join(', ')}>(`, join(', ', taken), '): ', block('{', returns), ' {'], lines)
    }
    const own = this.declared(declared.params)
    /** The map of a sort's base functor, from one record of carriers to another. */
    const map = (i: number, from: Doc, to: Doc): Doc => [`${maps[i]}<`, join(', ', [...params, from, to]), '>']
    /** A record of functions, typed as the map of a base functor takes one into a record that is a type parameter. */
    const over = (from: Doc, to: string): Doc => [
      `{ [${K} in keyof ${to} & keyof ${record}]: (a: `,
      from,
      `[${K}]) => ${to}[${K}] }`
    ]
    const widened = [
      `// The same record, typed as the map of a base functor takes it: over the keys of a type parameter, which the`,
      '// compiler does not work out.'
    ]

    if (wants.recursive) {
      this.fixpoint('Recursive', declared, lambda, F, identity, 'Family')
      scheme(
        `cata${typeName}`,
        ['algs', 'fold', 'self'],
        [sort => `(layer: ${functor(sort)}) => ${carrier(sort)}`, type, carrier],
        (sort, i) =>
          call(`algs.${sort.key}`, [call(`${maps[i]}<${[...params, self, R].join(', ')}>`, ['self', 'children'])]),
        [
          `// The same record, typed as the map of a base functor takes it: over the keys of ${R}, which the compiler does not work`,
          '// out for a type parameter.',
          `const children = fold as { [${K} in keyof ${R} & keyof ${record}]: (a: ${self}[${K}]) => ${R}[${K}] }`
        ]
      )
      // A child of a sort is paired with its result. The record of the pairs has the keys of the sorts written out,
      // so the map of a base functor takes the record of functions as it is.
      const pairs = `{ [${K} in keyof ${record}]: [${self}[${K}], ${R}[${K}]] }`
      const pair = (sort: Sort): string => `[${type(sort)}, ${carrier(sort)}]`
      scheme(
        `para${typeName}`,
        ['algs', 'fold', 'self'],
        [sort => `(layer: ${functor(sort, pairs)}) => ${carrier(sort)}`, type, carrier],
        (sort, i) =>
          call(`algs.${sort.key}`, [call(`${maps[i]}<${[...params, self, pairs].join(', ')}>`, ['self', 'children'])]),
        [
          block(
            'const children = {',
            commas(each(sort => `(child: ${type(sort)}): ${pair(sort)} => [child, fold.${sort.key}(child)]`))
          )
        ]
      )
      // A fold to the pair of the helper's result and the main one's, for each sort, of which the helper sees the
      // first only.
      const H = fresh('H', [...params, R])
      const zipped = [this.runtimeType('typeclass/RecursiveFamily', 'Zipped'), `<keyof ${record}, ${H}, ${R}>`]
      const both = (sort: Sort): string => `readonly [${H}[${JSON.stringify(sort.key)}], ${carrier(sort)}]`
      declare(
        `zygo${typeName}`,
        [...own, `${H} extends ${record}`, `${R} extends ${record}`],
        [
          ['helper', sort => `(layer: ${functor(sort, H)}) => ${H}[${JSON.stringify(sort.key)}]`],
          ['main', sort => ['(layer: ', functorAt(sort, zipped), `) => ${carrier(sort)}`]]
        ],
        ['self', type, carrier],
        [
          functions('const first = {', 'pair', [both, sort => `${H}[${JSON.stringify(sort.key)}]`], () => 'pair[0]'),
          ...widened,
          ['const firsts = first as ', over(zipped, H)],
          [
            functions(
              [`const fold = cata${typeName}<`, join(', ', [...params, zipped]), '>({'],
              'layer',
              [sort => functorAt(sort, zipped), both],
              (sort, i) =>
                list(
                  '[',
                  [
                    call(`helper.${sort.key}`, [call(map(i, zipped, H), ['layer', 'firsts'])]),
                    `main.${sort.key}(layer)`
                  ],
                  ']'
                )
            ),
            ')'
          ],
          functions('return {', 'self', [type, carrier], sort => `fold.${sort.key}(self)[1]`)
        ]
      )
      // A fold to each result together with the layer of results it was made from, which is what a step is handed.
      const cofree = [
        this.runtimeType('data/Cofree', 'CofreeFamily'),
        `<${lambda.ref}, ${filled(params)}, keyof ${record}, ${R}>`
      ]
      declare(
        `histo${typeName}`,
        [...own, `${R} extends ${record}`],
        [['algs', sort => ['(layer: ', functorAt(sort, cofree), `) => ${carrier(sort)}`]]],
        ['self', type, carrier],
        [
          functions('const fold = {', 'self', [type, sort => [cofree, `[${JSON.stringify(sort.key)}]`]], (sort, i) =>
            block('{', [
              ['const layer = ', call(map(i, self, cofree), ['self', 'fold'])],
              `return [algs.${sort.key}(layer), layer]`
            ])
          ),
          functions('return {', 'self', [type, carrier], sort => `fold.${sort.key}(self)[0]`)
        ]
      )
    }
    if (wants.corecursive) {
      this.fixpoint('Corecursive', declared, lambda, F, identity, 'Family')
      scheme(
        `ana${typeName}`,
        ['coalgs', 'unfold', 'seed'],
        [sort => `(seed: ${carrier(sort)}) => ${functor(sort)}`, carrier, type],
        (sort, i) => call(`${maps[i]}<${[...params, R, self].join(', ')}>`, [`coalgs.${sort.key}(seed)`, 'unfold'])
      )
      // A position of a layer is a seed of its sort to go on from, or a finished substructure of it.
      const steps = `{ [${K} in keyof ${record}]: { seed: ${R}[${K}] } | { done: ${self}[${K}] } }`
      const step = (sort: Sort): string => `{ seed: ${carrier(sort)} } | { done: ${type(sort)} }`
      scheme(
        `apo${typeName}`,
        ['coalgs', 'unfold', 'seed'],
        [sort => `(seed: ${carrier(sort)}) => ${functor(sort, steps)}`, carrier, type],
        (sort, i) => call(`${maps[i]}<${[...params, steps, self].join(', ')}>`, [`coalgs.${sort.key}(seed)`, 'next']),
        [
          block(
            'const next = {',
            commas(
              each(
                sort =>
                  `(step: ${step(sort)}): ${type(sort)} => ("seed" in step ? unfold.${sort.key}(step.seed) : step.done)`
              )
            )
          )
        ]
      )
      // A position of a layer is a seed of its sort, or a further layer, whose positions are again one or the other.
      const free = [
        this.runtimeType('data/Free', 'FreeFamily'),
        `<${lambda.ref}, ${filled(params)}, keyof ${record}, ${R}>`
      ]
      declare(
        `futu${typeName}`,
        [...own, `${R} extends ${record}`],
        [['coalgs', sort => [`(seed: ${carrier(sort)}) => `, functorAt(sort, free)]]],
        ['seed', carrier, type],
        [
          functions('const unfold = {', 'free', [sort => [free, `[${JSON.stringify(sort.key)}]`], type], (sort, i) =>
            call(map(i, free, self), [`free.type === "Pure" ? coalgs.${sort.key}(free.a) : free.fa`, 'unfold'])
          ),
          functions('return {', 'seed', [carrier, type], sort => `unfold.${sort.key}({ type: "Pure", a: seed })`)
        ]
      )
    }
    // An unfold and then a fold of every sort, a layer at a time: it never has a value of a sort, so the base
    // functors are enough.
    const R2 = fresh(`${R}2`, [...params, R])
    const result = (sort: Sort): string => `${R2}[${JSON.stringify(sort.key)}]`
    declare(
      `hylo${typeName}`,
      [...own, `${R} extends ${record}`, `${R2} extends ${record}`],
      [
        ['algs', sort => `(layer: ${functor(sort, R2)}) => ${result(sort)}`],
        ['coalgs', sort => `(seed: ${carrier(sort)}) => ${functor(sort)}`]
      ],
      ['seed', carrier, result],
      [
        functions('const refold = {', 'seed', [carrier, result], (sort, i) =>
          call(`algs.${sort.key}`, [call(map(i, R, R2), [`coalgs.${sort.key}(seed)`, 'children'])])
        ),
        ...widened,
        ['const children = refold as ', over(R, R2)],
        'return refold'
      ]
    )
  }
}

export function relativeModule(fromDir: string, file: string): string {
  const relative = path.relative(fromDir, file).split(path.sep).join('/')
  return relative.startsWith('.') ? relative : `./${relative}`
}
