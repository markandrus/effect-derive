import * as path from 'node:path'

import {
  type EnumDeclaration,
  type ExportableNode,
  type Identifier,
  Node,
  type Project,
  type SourceFile,
  SyntaxKind,
  type TypeAliasDeclaration,
  type TypeParameterDeclaration,
  type TypeReferenceNode
} from 'ts-morph'
import {
  type Analyzer,
  constrained,
  counterpart,
  DeriveError,
  declarationOf,
  expanded,
  flattened,
  isExternal,
  isReferenceTo,
  leavesOut,
  leftmost,
  mentions,
  type Origin,
  origins,
  readDirectives,
  resolveDeclaration,
  type ScratchMember,
  scratchMembers,
  Unsupported
} from './analyze.ts'
import { familyTag, type InstanceTag } from './directives.ts'
import { width } from './layout.ts'
import { lengthOf, Out } from './Out.ts'
import {
  type Class,
  classOf,
  consumed,
  flip,
  type Method,
  Mismatch,
  methods,
  Printer,
  produced,
  type Resolved,
  through,
  type Variance
} from './print.ts'
import { type Decl, type Derivation, nameIndex, type Shape, type Target } from './Shape.ts'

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

/** The package that generated code imports the type classes and the built-in instances from. */
const runtime = '@markandrus/effect-derive-runtime'

interface Builtin {
  /** The module of the runtime that has the instances, which are named after the type: `ReadonlyMapFoldable`. */
  module: string
  /** The instances are functions of the type's first argument, its key type: `MapCovariant<string>()`. */
  keyed?: boolean
  /** Why the type has no instance of a class, for the classes it has none of. */
  missing?: Partial<Record<Class, string>>
}

const map: Builtin = { module: 'instances/Map', keyed: true }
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

/** Types of the standard library and of Effect that have instances in the runtime, over their last type parameter. */
const builtins: Record<string, Builtin> = {
  Array: { module: 'instances/Array' },
  ReadonlyArray: { module: 'instances/Array' },
  Record: { module: 'instances/Record', keyed: true },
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
  },
  Option: { module: 'instances/Option' }
}

/** What a directive asks of {@link Emitter.baseFunctor}. */
export interface Wants {
  recursive: boolean
  corecursive: boolean
  /** The type parameters that the `map` exported under the type's own name is over, when a directive of its asks for one. */
  mapped: ReadonlyArray<number> | undefined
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
  args: (write: (member: Member) => string) => Array<string>
}

/** A member of the exported object that holds the instances of a type: the class, and the expression for it. */
interface Instance {
  cls: string
  value: string
}

/** The four type parameters of Effect's TypeLambda, as `Kind` takes them. */
type Member = 'In' | 'Out2' | 'Out1' | 'Target'

/** What stands for a type parameter of a type in its TypeLambda: one of the four, or that type parameter itself. */
type Assigned = Member | 'own'

/**
 * The literal type that stands for each type parameter of a TypeLambda where a generated function is handed to
 * `makeAt` of the runtime, which has the same ones in its signatures, and the one for what the function puts in its
 * place: `mapThese<"E", "A", "B">`.
 */
const markers: Record<Member, { at: string; out: string }> = {
  In: { at: '"R"', out: '"R2"' },
  Out2: { at: '"O"', out: '"O2"' },
  Out1: { at: '"E"', out: '"E2"' },
  Target: { at: '"A"', out: '"B"' }
}

/** Those of the applicative in `traverse`. */
const applied = ['"FR"', '"FO"', '"FE"']

function fresh(base: string, taken: Array<string>): string {
  let name = base
  for (let i = 1; taken.includes(name); i++) name = `${base}${i}`
  return name
}

/**
 * The comments inside a node, each with the white space around it: all that lies between two tokens, where anything
 * but white space is a comment. ts-morph makes a node of a JSDoc comment, and of a comment that has a line of a
 * member list to itself; those are no tokens.
 */
function comments(node: Node): Array<[from: number, to: number]> {
  const out: Array<[number, number]> = []
  const text = node.getSourceFile().getFullText()
  let end = node.getStart()
  const visit = (n: Node): void => {
    if (Node.isJSDoc(n) || Node.isCommentNode(n)) return
    const children = n.getChildren()
    for (const child of children) visit(child)
    if (children.length > 0) return
    if (/\S/.test(text.slice(end, n.getStart()))) out.push([end, n.getStart()])
    end = Math.max(end, n.getEnd())
  }
  visit(node)
  return out
}

/**
 * The source text of `node` on one line, with some of its descendants replaced by other text and without its
 * comments: a `//` comment would otherwise take in whatever follows it on the line.
 */
function rewrite(node: Node, replace: (node: Node) => string | undefined): string {
  const start = node.getStart()
  const edits: Array<[number, number, string]> = []
  const visit = (n: Node): void => {
    const replacement = replace(n)
    if (replacement != null) edits.push([n.getStart() - start, n.getEnd() - start, replacement])
    else {
      // The `|` before the first member of a union that is written one member to a line; `layout` puts it back
      // when the union does not fit on one.
      if ((Node.isUnionTypeNode(n) || Node.isIntersectionTypeNode(n)) && /^[|&]/.test(n.getText())) {
        edits.push([n.getStart() - start, n.getTypeNodes()[0].getStart() - start, ''])
      }
      n.forEachChild(visit)
    }
    // Members separated only by a line break need a separator once the text is on one line.
    if (Node.isTypeLiteral(n.getParent()) && n.getNextSibling() != null && !/[;,]$/.test(n.getText())) {
      edits.push([n.getEnd() - start, n.getEnd() - start, ';'])
    }
  }
  visit(node)

  let text = node.getText()
  if (/\/[/*]/.test(text)) {
    const replaced = [...edits]
    for (const [from, to] of comments(node)) {
      if (!replaced.some(edit => edit[0] <= from - start && to - start <= edit[1])) {
        // No space where the source would have none: after an opening bracket, before a closing one or a separator.
        const tight = /[<([]/.test(text[from - start - 1]) || /[>)\],;]/.test(text[to - start])
        edits.push([from - start, to - start, tight ? '' : ' '])
      }
    }
    edits.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  }
  for (const [from, to, replacement] of edits.reverse()) text = text.slice(0, from) + replacement + text.slice(to)
  return text.replace(/\s*\n\s*/g, ' ')
}

export class Emitter {
  readonly out = new Out()
  private readonly done = new Set<string>()
  /** Where the chunk of each generated function is, by its name, and the derivation it is of. */
  private readonly functions = new Map<string, { at: number; d: Derivation }>()
  private virtual = new Set<SourceFile>()
  private readonly flat = new Map<Decl, TypeAliasDeclaration>()
  /** Members of the exported objects that hold the instances, by object name, and the type each object is for. */
  private objects = new Map<string, { owner: Decl; members: Array<Instance> }>()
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
    analyzer.flatten ??= decl => this.flatten(decl)
  }

  /** Remove the scratch source files that base functors are analysed in. */
  dispose(project: Project): void {
    for (const sourceFile of this.virtual) project.removeSourceFile(sourceFile)
  }

  // Imports -----------------------------------------------------------------------------------------------------------

  private runtime(module: string): string {
    return `${runtime}/${module}`
  }

  /** The module specifier of another file's output. */
  private outputOf(file: string): string {
    return relativeModule(this.options.outDir, file.replace(/\.tsx?$/, this.options.importExtension))
  }

  private importSource(sourceFile: SourceFile): string {
    const file = sourceFile.getFilePath().replace(/\.tsx?$/, this.options.importExtension)
    return relativeModule(this.options.outDir, file)
  }

  private rebase(specifier: string, from: SourceFile): string {
    if (!specifier.startsWith('.') || this.virtual.has(from)) return specifier
    return relativeModule(this.options.outDir, path.resolve(from.getDirectoryPath(), specifier))
  }

  private importDecl(decl: Decl): void {
    const sourceFile = decl.getSourceFile()
    if (this.virtual.has(sourceFile)) return
    this.importExported(decl, decl.getName(), this.out)
  }

  /** Import a declaration of the user's under the name it has in its own file: as a type, unless `typeOnly` is off. */
  private importExported(decl: Node & ExportableNode, name: string, out: Out, typeOnly = true): void {
    const module = this.importSource(decl.getSourceFile())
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

  private member(object: string, owner: Decl, member: Instance): void {
    const entry = this.objects.get(object) ?? { owner, members: [] }
    if (entry.owner !== owner) {
      throw new DeriveError(
        `The generated file would declare "${object}" for both ${entry.owner.getName()} and ${owner.getName()}; name one of them with "as"`,
        owner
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
        `export const ${name} = {\n${members.map(({ cls, value }) => `  ${cls}: ${value}`).join(',\n')}\n}`
      )
    }
    this.objects = new Map()
  }

  /** Make every name used by a piece of type syntax available in the generated file. */
  private importNamesIn(node: Node, out = this.out, except?: Map<Node, unknown>): void {
    const visit = (n: Node): void => {
      if (Node.isTypeReference(n)) {
        if (!except?.has(resolveDeclaration(n.getTypeName())!)) this.importName(leftmost(n.getTypeName()), out)
      } else if (Node.isTypeQuery(n)) this.importName(leftmost(n.getExprName()), out)
      n.forEachChild(visit)
    }
    visit(node)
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
      if (this.virtual.has(sourceFile) || isExternal(sourceFile)) return
      this.importExported(decl, id.getText(), out)
    }
  }

  // Type text ---------------------------------------------------------------------------------------------------------

  /** The type at `node`, as written. */
  private inText(node: Node): string {
    this.importNamesIn(node)
    return rewrite(node, () => undefined)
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

  private builtin(target: Target): Builtin | undefined {
    const entry = builtins[target.typeName]
    const known =
      entry != null &&
      target.external &&
      target.isLastParam &&
      (target.typeName !== 'Option' || /[\\/]effect[\\/]/.test(target.sourcePath ?? ''))
    return known ? entry : undefined
  }

  /** What a referenced type stands for, in the order CONTRIBUTING.md gives. Nothing is imported until asked for. */
  private resolve(cls: Class, target: Target, node: Node): Resolved {
    const tag = this.tagged(cls, target)
    if (tag != null) {
      const expr = (): string => {
        const [root, ...rest] = tag.exportName.split('.')
        const module = this.rebase(tag.module, this.options.inputFile)
        // Imported under its own name, unless the generated file already uses that name for something else.
        const local = this.out.canImport(module, root) ? root : `${root}_`
        this.out.addNamed(module, root, local)
        return [local, ...rest].join('.')
      }
      return { kind: 'instance', builtin: undefined, generic: false, expr }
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
          node
        )
        return { kind: 'unknown', error }
      }
      // A keyed instance is a function of the key type, which is the first type argument or the index signature's.
      const keyNode = !entry.keyed
        ? undefined
        : Node.isTypeReference(node)
          ? node.getTypeArguments()[0]
          : node.getFirstDescendantByKind(SyntaxKind.IndexSignature)?.getKeyTypeNode()
      const generic =
        keyNode != null &&
        [keyNode, ...keyNode.getDescendants()].some(
          n => Node.isTypeReference(n) && Node.isTypeParameterDeclaration(resolveDeclaration(n.getTypeName()))
        )
      const expr = (): string => {
        const name = `${target.typeName}${cls}`
        this.out.addNamed(this.runtime(entry.module), name)
        if (!entry.keyed) return name
        return `${name}<${keyNode == null ? 'string' : this.inText(keyNode)}>()`
      }
      return { kind: 'instance', builtin: target.typeName, generic, expr }
    }

    if (target.local != null) return { kind: 'local', d: target.local() }

    // `over` is only needed for a parameter that an @instance directive would not take to be meant.
    const over = target.isLastParam || target.paramName == null ? '' : ` over ${target.paramName}`
    return {
      kind: 'unknown',
      error: new DeriveError(
        `No ${cls} instance is known for ${target.typeName}${over === '' ? '' : `${over}, its type parameter number ${target.paramIndex + 1}`}. Supply one with:\n` +
          `    // @instance ${cls} ${target.typeName}${over} from "<module>#<export>"`,
        node
      )
    }
  }

  // Variance ----------------------------------------------------------------------------------------------------------

  /**
   * How a referenced type varies in one of its parameters: as the instance that an `@instance` directive supplies
   * says, and otherwise as its own shape does. 0 for a type that nothing is known of.
   */
  private through(target: Target): Variance {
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
  private varianceOf(d: Derivation): ReadonlyArray<Variance> {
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

  private variance(shape: Shape, index: number): Variance {
    const any = (shapes: Array<Shape>): Variance => shapes.reduce((v, inner) => v | this.variance(inner, index), 0)
    switch (shape.kind) {
      case 'Const':
        return 0
      case 'TypeParam':
        return shape.index === index ? produced : 0
      case 'Struct':
        return any(shape.fields.map(field => field.shape))
      case 'Tuple':
        return any(shape.elems.map(elem => elem.shape))
      case 'Union':
        return any(shape.cases.map(c => c.shape))
      case 'Choice':
        return any([shape.rest, ...shape.cases.map(c => c.shape)])
      case 'Fn':
        return this.variance(shape.ret, index) | flip(any((shape.params ?? []).map(param => param.shape)))
      case 'App': {
        const whole = shape.together?.()
        const vs = whole == null ? undefined : this.varianceOf(whole)
        // A type that is given a record parameter whole has the same properties, in the same order.
        const given = shape.recordParams.find(
          ({ group }) => group.start <= index && index < group.start + group.names.length
        )
        const own = given == null ? 0 : vs![nameIndex(whole!, given.paramIndex) + index - given.group.start]
        return shape.args.reduce(
          (v, arg) =>
            v |
            through(
              vs?.[nameIndex(whole!, arg.target.paramIndex)] ?? this.through(arg.target),
              this.variance(arg.shape, index)
            ),
          own
        )
      }
    }
  }

  // Functions ---------------------------------------------------------------------------------------------------------

  /** Type parameters as a generated signature declares them: with their constraints, and without their defaults. */
  private declared(
    typeParams: Array<TypeParameterDeclaration>,
    out = this.out,
    except?: Map<Node, unknown>
  ): Array<string> {
    return typeParams.map(typeParam => {
      const constraint = typeParam.getConstraint()
      if (constraint == null) return typeParam.getName()
      this.importNamesIn(constraint, out, except)
      return `${typeParam.getName()} extends ${rewrite(constraint, () => undefined)}`
    })
  }

  /**
   * The name of a function of `d`. `bimap` and `dimap` are named after what is over the second of their two groups
   * alone, since that is where their instance is kept; when another pair of the type has that name, after the two.
   */
  private functionName(method: Method, d: Derivation): string {
    if (method !== 'bimap' && method !== 'dimap') return `${method}${d.name}`
    const name = `${method}${this.analyzer.nameOf(d.decl, d.groups[1].indices)}`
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
    const cls = method === 'bimap' ? 'Bicovariant' : method === 'dimap' ? 'Profunctor' : classOf[method]
    // No directive asks for a function of two groups that takes a record, so no other file exports one.
    const directive = d.groups.length === 1 || d.groups.every(group => group.kind === 'one')
    const theirs =
      !directive || d.decl.getSourceFile() === this.options.inputFile
        ? undefined
        : this.options.exported?.(d.decl, d.indices, cls)
    if (theirs != null) {
      this.out.addNamed(this.outputOf(theirs.path), `${method}${theirs.stem}`)
      return `${method}${theirs.stem}`
    }

    const name = this.functionName(method, d)
    this.asked?.push(name)
    if (!this.functions.has(name)) {
      // Its place is settled when it is written, after the functions that it calls.
      this.functions.set(name, { at: -1, d })
      this.out.declare(name, 'value', false)
      this.importDecl(d.decl)
      this.pending.push({ name, method, d })
      if (this.asked == null) this.write(name)
    }

    const { at } = this.functions.get(name)!
    if (exported && at >= 0 && !this.out.chunks[at].startsWith('export ')) {
      this.out.export(name)
      this.out.chunks[at] = `export ${this.out.chunks[at]}`
    }
    return name
  }

  /**
   * Write the function `root` and every function that it leads to, one at a time, and then put them in the file:
   * each after the functions that it calls, in the order in which it calls them.
   */
  private write(root: string): void {
    const written = new Map<string, { text: string; calls: ReadonlyArray<string> }>()
    try {
      for (let next = this.pending.pop(); next != null; next = this.pending.pop()) {
        this.asked = []
        written.set(next.name, { text: this.printer(next.name, next.d).emit(next.method), calls: this.asked })
      }
    } finally {
      this.asked = undefined
      this.pending.length = 0
    }

    const path = [{ name: root, next: 0 }]
    const seen = new Set([root])
    while (path.length > 0) {
      const top = path[path.length - 1]
      const { text, calls } = written.get(top.name)!
      const callee = calls[top.next++]
      if (callee == null) {
        path.pop()
        this.functions.set(top.name, { at: this.out.chunks.length, d: this.functions.get(top.name)!.d })
        this.out.chunks.push(text)
      } else if (written.has(callee) && !seen.has(callee)) {
        seen.add(callee)
        path.push({ name: callee, next: 0 })
      }
    }
  }

  /** A printer for the function `name` of `d`. Its type parameters are given names that are not `inUse`. */
  private printer(name: string, d: Derivation, inUse: ReadonlyArray<string> = []): Printer {
    const constraints = d.typeParams.flatMap(typeParam => typeParam.getConstraint() ?? [])
    const taken = [
      ...d.params,
      ...inUse,
      ...constraints.flatMap(node => node.getDescendantsOfKind(SyntaxKind.Identifier).map(id => id.getText()))
    ]
    let locals = 0
    return new Printer({
      name,
      d,
      declared: this.declared(d.typeParams).join(', '),
      typeParam: base => {
        const picked = fresh(base, taken)
        taken.push(picked)
        return picked
      },
      local: base => `${base}${++locals}`,
      reserve: (base, inUse) => this.out.reserve(base, inUse),
      inText: node => this.inText(node),
      outText: (node, replacements) => {
        this.importNamesIn(node)
        return rewrite(node, n => replacements[d.over.findIndex(typeParam => isReferenceTo(n, typeParam))])
      },
      nameable: node => {
        try {
          this.importNamesIn(node, new Out())
          return true
        } catch (error) {
          if (error instanceof DeriveError) return false
          throw error
        }
      },
      resolve: (cls, target, node) => this.resolve(cls, target, node),
      tagged: target => {
        this.referred.add(target.typeName)
        return this.options.instanceTags.some(tag => tag.typeName === target.typeName)
      },
      variance: (shape, index) => this.variance(shape, index),
      varianceOf: other => this.varianceOf(other),
      through: target => this.through(target),
      ensure: (method, other) => this.ensureFunction(method, other),
      import: (module, imported) => this.out.addNamed(module, imported),
      runtimeType: (module, name) => this.out.addRuntimeType(this.runtime(module), name),
      importEnum: decl => this.importEnum(decl),
      runtime: module => this.runtime(module)
    })
  }

  private importEnum(decl: EnumDeclaration): void {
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
    const own = d.typeParams.filter((_, i) => assigned[i] === 'own')

    // A type parameter of the TypeLambda can be any type, so one that stands for a constrained parameter is
    // intersected with the constraint.
    const arg = (write: (member: Member) => string, i: number, within: ReadonlyArray<number> = []): string => {
      const typeParam = d.typeParams[i]
      const constraint = typeParam.getConstraint()
      const bare = (j: number): string => (assigned[j] === 'own' ? d.params[j] : write(assigned[j]))
      if (constraint == null || within.includes(i) || assigned[i] === 'own') return bare(i)
      this.importNamesIn(constraint)
      const text = rewrite(constraint, n => {
        const index = d.typeParams.findIndex(other => isReferenceTo(n, other))
        if (index < 0) return undefined
        if (n.getAncestors().some(ancestor => ancestor !== constraint.getParent() && Node.isTypeLiteral(ancestor))) {
          throw new DeriveError(
            `The constraint of ${typeParam.getName()} refers to ${d.params[index]} inside an object type, which a TypeLambda cannot express; give that object type a name: type HasId<${d.params[index]}> = ...`,
            typeParam
          )
        }
        const other = arg(write, index, [...within, i])
        return other === bare(index) || Node.isTypeReference(n.getParent()) ? other : `(${other})`
      })
      const loose =
        Node.isUnionTypeNode(constraint) ||
        Node.isConditionalTypeNode(constraint) ||
        Node.isFunctionTypeNode(constraint)
      // A string literal is a string already.
      if (within.length === 0 && text === 'string' && bare(i).startsWith('"')) return bare(i)
      return `${bare(i)} & ${loose ? `(${text})` : text}`
    }
    const args: Lambda['args'] = write => d.typeParams.map((_, i) => arg(write, i))
    const type = `${d.typeName}<${args(member => `this["${member}"]`).join(', ')}>`

    for (const typeParam of own) {
      const later = d.typeParams.find(other => !own.includes(other) && mentions(typeParam, other))
      if (later != null) {
        throw new DeriveError(
          `The constraint of ${typeParam.getName()} refers to ${later.getName()}, which is the ${assigned[d.typeParams.indexOf(later)]} of the TypeLambda, while ${typeParam.getName()} is one of the type parameters that the TypeLambda carries (${d.typeName} has more type parameters than Effect's TypeLambda has). Put ${typeParam.getName()} after the type parameters its constraint does not need`,
          typeParam
        )
      }
    }
    const params = this.declared(own)
    const names = own.map(typeParam => typeParam.getName())
    const lambda: Lambda = {
      ref: names.length === 0 ? name : `${name}<${names.join(', ')}>`,
      params,
      apply: names.length === 0 ? '' : `<${names.join(', ')}>()`,
      args
    }
    this.lambdas.set(`${name}:${d.name}`, lambda)

    this.importDecl(d.decl)
    const base = this.out.addRuntimeType(this.runtime('HKT'), 'TypeLambda')
    this.out.chunks.push(
      `export interface ${name}${params.length === 0 ? '' : `<${params.join(', ')}>`} extends ${base} {\n  readonly type: ${type}\n}`
    )
    return lambda
  }

  /**
   * A function of `d` at the marker types, as `makeAt` of its class takes it: `mapThese<"E", "A", "B">`. Its type
   * arguments are what the TypeLambda applies the type to, with a marker for each type parameter of the TypeLambda,
   * and then a marker for what the function puts in place of each type parameter it is over. A type parameter that
   * the TypeLambda carries as its own stays as it is: the instance is a function of it.
   *
   * See "Why generated code writes type arguments out" in CONTRIBUTING.md for what this is for.
   */
  private atMarkers(
    method: Method,
    d: Derivation,
    lambda: Lambda,
    fn: string,
    target: { at: string; out: string } = markers.Target
  ): string {
    const all = { ...markers, Target: target }
    const at = lambda.args(member => all[member].at)
    const filled = lambda.args(member => all[member].out)
    const outs = d.indices.map(index => filled[index])
    const typeArgs =
      method === 'reduce' || method === 'reduceRightLazy'
        ? [...at, target.out]
        : method === 'traverse'
          ? [...at, ...outs, ...applied]
          : [...at, ...outs]
    // `traverse` takes the applicative first, and its type parameters are those of the function it returns.
    return method === 'traverse' ? `F => ${fn}(F)<${typeArgs.join(', ')}>` : `${fn}<${typeArgs.join(', ')}>`
  }

  /**
   * An instance as a member of the exported object: the instance itself, or a function that returns it, for a
   * TypeLambda that has type parameters of its own. `fns` are the functions of `d` that make it.
   */
  private instance(cls: string, lambda: Lambda, d: Derivation, fns: ReadonlyArray<[Method, string]>): Instance {
    this.out.addNamed(this.runtime(`typeclass/${cls}`), 'makeAt', `make${cls}At`)
    // The mark lets a bundler drop an instance that nothing uses.
    const head =
      lambda.params.length === 0
        ? `/*#__PURE__*/ make${cls}At<${lambda.ref}>`
        : `<${lambda.params.join(', ')}>() => make${cls}At<${lambda.ref}>`
    const args = fns.map(([method, fn]) => this.atMarkers(method, d, lambda, fn))
    // One argument to a line when the whole does not fit on a line of the object, and not a break inside one of them.
    const fits = `  ${cls}: ${head}(${args.join(', ')}),`.length <= width
    const value = fits ? `${head}(${args.join(', ')})` : `${head}(\n${args.map(arg => `    ${arg}`).join(',\n')}\n  )`
    return { cls, value }
  }

  /** Add an instance to the exported object `<stem>Instances`, export its functions, and return an expression for it. */
  instanceOf(cls: Class, d: Derivation, stem: string): string {
    const lambda = this.typeLambda(d, stem)
    const name = `${stem}Instances.${cls}${lambda.apply}`
    if (this.done.has(`${cls}Instance:${d.name}`)) return name
    this.done.add(`${cls}Instance:${d.name}`)

    const fns = methods
      .filter(method => classOf[method] === cls)
      .map((method): [Method, string] => [method, this.ensureFunction(method, d, true)])
    this.member(`${stem}Instances`, d.decl, this.instance(cls, lambda, d, fns))
    return name
  }

  /**
   * Export the function of a class for a derivation over several type parameters, or over a record parameter. There is no
   * instance to keep it in: no type class of the encoding is over more than two type parameters.
   */
  functionOf(cls: string, d: Derivation): void {
    const keyed: Record<string, ReadonlyArray<Method>> = {
      Covariant: ['map'],
      Foldable: ['reduce', 'reduceRightLazy'],
      Traversable: ['traverse']
    }
    if (keyed[cls] == null) {
      throw new DeriveError(
        `${cls} cannot be derived for ${d.typeName} over ${d.groups[0].kind === 'recordParam' ? `the properties of ${d.over[0].getName()}` : `${d.names.length} type parameters at once`} (${d.names.join(', ')}); Covariant, Foldable and Traversable can`,
        d.decl
      )
    }
    for (const method of keyed[cls]) this.ensureFunction(method, d, true)
  }

  /**
   * Bicovariant or Profunctor, over the type parameters at `first` and `second`: `bimap` or `dimap`, a function of
   * the type over both, and the instance, which is kept with the instances over `second` alone.
   */
  instanceOfTwo(cls: 'Bicovariant' | 'Profunctor', decl: Decl, [first, second]: [number, number], stem: string): void {
    if (this.done.has(`${cls}Instance:${stem}`)) {
      throw new DeriveError(`${stem}Instances already has a ${cls}; name this one with "as"`, decl)
    }
    this.done.add(`${cls}Instance:${stem}`)

    const d = this.analyzer.grouped(decl, [[first], [second]])
    // Each is alone in its group, where a record parameter would be accepted; these classes take a function for each.
    for (const { kind, over, indices } of d.groups) {
      if (kind !== 'one') throw constrained(d.typeName, over[0], decl.getTypeParameters()[indices[0]])
    }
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
    const { decl } = d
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
        ? this.typeLambda(this.analyzer.derivation(decl, [second]), stem)
        : this.lambda(`${stem}${cls}TypeLambda`, d, assigned)
    this.member(`${stem}Instances`, decl, this.instance(cls, lambda, d, [[method, fn]]))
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
   *
   * It throws what a base functor that is not Covariant in `over` throws, so it is for a scratch emitter
   * ({@link whenSupported}): the caller says which errors mean that there is no `bimap`.
   */
  private bimapOf(alias: Decl, over: ReadonlyArray<number>, children: number, stem: string): void {
    this.ensureFunction('map', this.analyzer.derivation(alias, over), true)
    const d = this.analyzer.grouped(alias, [over, [children]])
    if (d.groups.every(group => group.kind === 'one')) this.pair('Bicovariant', d, stem)
    else this.ensureFunction('bimap', d, true)
  }

  /**
   * The type at `node` as text for a scratch source file, with everything written out: `args` in place of the type
   * parameters `typeParams`, `self` in place of `this`, and the type arguments that a reference leaves to defaults
   * which depend on the others ({@link leavesOut}).
   */
  private complete(
    node: Node,
    typeParams: ReadonlyArray<TypeParameterDeclaration>,
    args: ReadonlyArray<string> | undefined,
    self: string,
    imports: Out
  ): string {
    this.importNamesIn(node, imports)
    const write = (n: Node): string => this.complete(n, typeParams, args, self, imports)
    return rewrite(node, n => {
      // In `this is T`, the first `this` is a value.
      const predicate = n.getParent()
      if (Node.isThisTypeNode(n)) {
        return Node.isTypePredicate(predicate) && predicate.getParameterNameNode() === n ? undefined : self
      }
      const index = args == null ? -1 : typeParams.findIndex(typeParam => isReferenceTo(n, typeParam))
      if (index >= 0) {
        const arg = args![index]
        const parent = n.getParent()
        const bare = n === node || Node.isPropertySignature(parent) || Node.isTypeReference(parent)
        return bare || /^[\w$.]+$/.test(arg) ? arg : `(${arg})`
      }
      if (!leavesOut(n)) return undefined
      const target = resolveDeclaration(n.getTypeName()) as Decl
      return `${n.getTypeName().getText()}<${this.defaults(target, n.getTypeArguments().map(write), n, imports).join(', ')}>`
    })
  }

  /** The type arguments `given` to `target` at `at`, followed by the defaults of the type parameters they leave out. */
  private defaults(target: Decl, given: ReadonlyArray<string>, at: Node, imports: Out): Array<string> {
    const typeParams = target.getTypeParameters()
    const all = [...given]
    for (const typeParam of typeParams.slice(given.length)) {
      const fallback = typeParam.getDefault()
      if (fallback == null) throw new DeriveError(`${at.getText()} is missing a type argument`, at)
      // A default mentions only the type parameters before its own.
      all.push(this.complete(fallback, typeParams, all, 'this', imports))
    }
    return all
  }

  /**
   * A declaration that leaves something out, written as a type alias in a scratch source file: an interface as one
   * object type that has the inherited members too, and either with `this` and type arguments written out
   * ({@link complete}). What an interface inherits is syntax of another declaration, at other type arguments; as text
   * with the arguments filled in, it is analysed like any other object type.
   */
  private flatten(decl: Decl): TypeAliasDeclaration {
    const cached = this.flat.get(decl)
    if (cached != null) return cached

    const imports = new Out()
    const typeParams = this.declared(decl.getTypeParameters(), imports)
    const names = decl.getTypeParameters().map(typeParam => typeParam.getName())
    const self = names.length === 0 ? decl.getName() : `${decl.getName()}<${names.join(', ')}>`
    const isInterface = Node.isInterfaceDeclaration(decl)
    const members = isInterface ? this.members(decl, undefined, self, imports, new Set()) : []
    if (members.some(member => member.self)) this.importExported(decl, decl.getName(), imports)
    const definition = isInterface
      ? `{ ${members.map(member => member.text).join('; ')} }`
      : this.complete(decl.getTypeNodeOrThrow(), [], undefined, self, imports)
    const name = `__${decl.getName()}`
    const scratch = decl
      .getProject()
      .createSourceFile(
        path.join(this.options.outDir, `__effect-derive.${decl.getName()}.flat.ts`),
        `${imports.renderImports()}\n\nexport type ${name}${typeParams.length === 0 ? '' : `<${typeParams.join(', ')}>`} = ${definition}\n`,
        { overwrite: true }
      )
    this.virtual.add(scratch)
    const alias = scratch.getTypeAliasOrThrow(name)
    this.flat.set(decl, alias)
    if (!isInterface) {
      const copy = alias.getTypeNodeOrThrow()
      expanded.set(scratch, node =>
        node === copy || node.getAncestors().includes(copy) ? counterpart(node, copy, decl.getTypeNodeOrThrow()) : decl
      )
      return alias
    }
    flattened.set(scratch, decl)
    // Each member of the object type is one of `members`, in that order.
    const written = alias.getTypeNodeOrThrow().asKindOrThrow(SyntaxKind.TypeLiteral).getMembers()
    scratchMembers.set(
      scratch,
      new Map(written.flatMap((member, i) => (members[i] == null ? [] : [[member.getStart(), members[i]]])))
    )
    return alias
  }

  /**
   * The members of an interface, or of an alias of an object type, after those it inherits and in place of the
   * inherited ones of the same name. `args` are what its type parameters stand for, as text, and `self` is what
   * `this` does. Each comes with where it is declared, with whether the declaration it is in has an
   * `@allow-unlawful` directive, and with whether `this` was in it.
   */
  private members(
    decl: Decl,
    args: Array<string> | undefined,
    self: string,
    imports: Out,
    seen: Set<Node>
  ): Array<ScratchMember & { name: string | undefined; text: string; self: boolean }> {
    const typeParams = decl.getTypeParameters()
    const fill = (node: Node): string => this.complete(node, typeParams, args, self, imports)

    const inherited = (Node.isInterfaceDeclaration(decl) ? decl.getExtends() : []).flatMap(base => {
      const name = base.getExpression()
      const target = Node.isIdentifier(name) || Node.isPropertyAccessExpression(name) ? declarationOf(name) : undefined
      const flattenable =
        target != null &&
        !isExternal(target.getSourceFile()) &&
        !seen.has(target) &&
        (Node.isInterfaceDeclaration(target) ||
          (Node.isTypeAliasDeclaration(target) && Node.isTypeLiteral(target.getTypeNodeOrThrow())))
      if (!flattenable) {
        throw new DeriveError(
          `${decl.getName()} extends ${base.getText()}, whose members cannot be listed: only an interface, or an alias of an object type, that is declared in your own sources can be inherited from. Write the members out`,
          base
        )
      }
      const given = this.defaults(target, base.getTypeArguments().map(fill), base, imports)
      return this.members(target, given, self, imports, new Set(seen).add(decl))
    })

    const body = Node.isInterfaceDeclaration(decl)
      ? decl
      : decl.getTypeNodeOrThrow().asKindOrThrow(SyntaxKind.TypeLiteral)
    const allowed = readDirectives(decl, 'allow-unlawful').length > 0
    const own = body.getMembers().map(member => {
      const name = Node.isPropertySignature(member) || Node.isMethodSignature(member) ? member.getName() : undefined
      const mentionsSelf = member.getDescendants().some(Node.isThisTypeNode)
      return { name, text: fill(member).replace(/[;,]$/, ''), declared: member, allowed, self: mentionsSelf }
    })
    const overridden = new Set(own.map(member => member.name))
    const kept = inherited.filter(
      (member, i) =>
        member.name == null ||
        (!overridden.has(member.name) && inherited.findIndex(other => other.name === member.name) === i)
    )
    return [...kept, ...own]
  }

  /**
   * Cut the recursion of some types. Each of `roots` is written into a scratch source file, next to the output so
   * that the same front end applies, as a type alias named `as` in which every reference to one of the roots is
   * replaced. The other types that lie between two roots are written there as well, as copies named after `name`, with
   * the references in them replaced too. Each has the type parameters of its source and then one more, for what
   * replaces them: `X` itself for a single root, and for the roots of a family a record `R`, constrained to `record`,
   * whose property `key` stands for a root.
   */
  private cut(
    owner: Decl,
    project: Project,
    name: string,
    roots: ReadonlyArray<{ decl: Decl; as: string; key?: string }>,
    record: string | undefined,
    words: {
      through: (member: Decl, theirs: string, ours: string) => string
      elsewhere: (reference: TypeReferenceNode, root: boolean) => string
      origin: Omit<Origin, 'original'>
    }
  ): { scratch: SourceFile; imports: Out; param: string; aliases: Array<{ name: string; text: string }> } {
    const params = owner.getTypeParameters().map(p => p.getName())
    const body = (member: Decl): Decl => this.analyzer.body(member)
    const sorts = new Set(roots.map(root => root.decl))
    const reached = new Set(roots.flatMap(root => [...reachable(root.decl, body)]))
    const between = [...reached].filter(
      member => !sorts.has(member) && [...reachable(member, body)].some(other => sorts.has(other))
    )
    const used = [...sorts, ...between].flatMap(member =>
      [member, body(member)].flatMap(d => d.getDescendantsOfKind(SyntaxKind.Identifier).map(id => id.getText()))
    )
    const X = fresh(record == null ? 'X' : 'R', [...params, ...used])
    const declared = record == null ? X : `${X} extends ${record}`

    const copies = new Map<Node, string>(
      roots.map(root => [root.decl, root.key == null ? X : `${X}[${JSON.stringify(root.key)}]`])
    )
    for (const member of between) {
      const theirs = member.getTypeParameters().map(p => p.getName())
      if (theirs.join() !== params.join()) {
        throw new DeriveError(words.through(member, `<${theirs.join(', ')}>`, `<${params.join(', ')}>`), member)
      }
      copies.set(member, `${name}_${member.getName()}<${[...params, X].join(', ')}>`)
    }

    const replace = (n: Node): string | undefined => {
      const target = Node.isTypeReference(n) ? resolveDeclaration(n.getTypeName()) : undefined
      const copy = target == null ? undefined : copies.get(target)
      if (!Node.isTypeReference(n) || copy == null) return undefined
      const args = n.getTypeArguments().map(arg => arg.getText())
      if (args.length !== params.length || args.some((arg, i) => arg !== params[i])) {
        const root = roots.some(candidate => candidate.decl === target)
        throw new DeriveError(words.elsewhere(n, root), n)
      }
      return copy
    }

    const imports = new Out()
    // The directive of the type holds for all that is made from it, and so for every copy; the directive of a type
    // that is copied holds for its copy.
    const allows = (member: Decl): boolean => readDirectives(member, 'allow-unlawful').length > 0
    const everywhere = allows(owner)
    const aliases = [
      ...roots.map(root => ({ member: root.decl, copy: root.as })),
      ...between.map(member => ({ member, copy: `${name}_${member.getName()}` }))
    ].map(({ member, copy }) => {
      const source = body(member)
      const nodes = Node.isInterfaceDeclaration(source) ? source.getMembers() : [source.getTypeNodeOrThrow()]
      for (const node of nodes) this.importNamesIn(node, imports, copies)
      const texts = nodes.map(node => rewrite(node, replace).replace(/[;,]$/, ''))
      const definition = Node.isInterfaceDeclaration(source) ? `{ ${texts.join('; ')} }` : texts[0]
      const typeParams = [...this.declared(source.getTypeParameters(), imports, copies), declared]
      const directives = readDirectives(member, 'discriminator').map(text => `// @discriminator ${text}\n`)
      return {
        source,
        name: copy,
        directives: (everywhere || allows(member) ? '// @allow-unlawful\n' : '') + directives.join(''),
        typeParams,
        definition
      }
    })
    const text = (alias: { name: string; typeParams: ReadonlyArray<string>; definition: string }): string =>
      `export type ${alias.name}<${alias.typeParams.join(', ')}> = ${alias.definition}`

    const scratch = project.createSourceFile(
      path.join(this.options.outDir, `__effect-derive.${name}.ts`),
      `${imports.renderImports()}\n\n${aliases.map(alias => `${alias.directives}${text(alias)}\n`).join('')}`,
      { overwrite: true }
    )
    this.virtual.add(scratch)
    // The copy of a flattened interface has its members, in the same order, and what is known of each goes with it:
    // a property that is inherited from a declaration with an `@allow-unlawful` directive is accepted in the copy.
    const known = new Map<number, ScratchMember>()
    for (const { source, name: copy } of aliases) {
      const flat = Node.isTypeAliasDeclaration(source) ? scratchMembers.get(source.getSourceFile()) : undefined
      const from = Node.isTypeAliasDeclaration(source) ? source.getTypeNodeOrThrow() : undefined
      const to = scratch.getTypeAliasOrThrow(copy).getTypeNodeOrThrow()
      if (flat == null || !Node.isTypeLiteral(from) || !Node.isTypeLiteral(to)) continue
      const copied = to.getMembers()
      for (const [i, member] of from.getMembers().entries()) {
        const entry = flat.get(member.getStart())
        if (entry != null && copied[i] != null) known.set(copied[i].getStart(), { ...entry, declared: undefined })
      }
    }
    scratchMembers.set(scratch, known)
    origins.set(scratch, {
      ...words.origin,
      original: node => {
        const alias = node.getFirstAncestorByKind(SyntaxKind.TypeAliasDeclaration)
        const source = aliases.find(a => a.name === alias?.getName())?.source ?? owner
        if (alias == null) return source
        // The copy has the syntax tree of the source, except below the references that were replaced.
        const copy = alias.getTypeNodeOrThrow()
        if (node !== copy && !node.getAncestors().includes(copy)) return source
        return counterpart(node, copy, Node.isInterfaceDeclaration(source) ? source : source.getTypeNodeOrThrow())
      }
    })
    // In the output, a type parameter that the alias no longer mentions is declared with an underscore, which is what
    // a project that compiles with `noUnusedParameters` wants of it. It stays where it is: the functions, the
    // TypeLambda and the user's code give every base functor of a type the same type arguments.
    const written = aliases.map(alias => {
      const declaration = scratch.getTypeAliasOrThrow(alias.name)
      const all = declaration.getTypeParameters()
      const names = all.map(typeParam => typeParam.getName())
      const taken = [...names, ...(alias.definition.match(/[\w$]+/g) ?? [])]
      const typeParams = alias.typeParams.map((declared, i) => {
        const mentions = (node: Node | undefined): boolean =>
          node?.getDescendantsOfKind(SyntaxKind.TypeReference).some(ref => ref.getTypeName().getText() === names[i]) ??
          false
        const used =
          mentions(declaration.getTypeNodeOrThrow()) ||
          all.some((other, j) => j !== i && (mentions(other.getConstraint()) || mentions(other.getDefault())))
        if (used || names[i].startsWith('_')) return declared
        const renamed = fresh(`_${names[i]}`, taken)
        taken.push(renamed)
        return renamed + declared.slice(names[i].length)
      })
      return { name: alias.name, text: text({ ...alias, typeParams }) }
    })
    return { scratch, imports, param: X, aliases: written }
  }

  /**
   * Generate what `run` asks of a scratch emitter, and keep it unless the shape does not allow it: a function-typed
   * field rules Foldable and Traversable out, and that is not an error, and neither is what `also` accepts. Returns
   * whether it was kept.
   */
  private whenSupported(run: (trial: Emitter) => void, also: (error: unknown) => boolean = () => false): boolean {
    const trial = new Emitter(this.analyzer, this.options)
    trial.virtual = this.virtual
    for (const id of this.done) trial.done.add(id)
    for (const [id, lambda] of this.lambdas) trial.lambdas.set(id, lambda)
    for (const [fn, owner] of this.pairs) trial.pairs.set(fn, owner)
    for (const [fn, { d: of }] of this.functions) trial.functions.set(fn, { at: -1, d: of })
    try {
      run(trial)
    } catch (error) {
      if (error instanceof Unsupported || also(error)) return false
      throw error
    }
    const offset = this.out.chunks.length
    this.out.merge(trial.out)
    for (const id of trial.done) this.done.add(id)
    for (const name of trial.referred) this.referred.add(name)
    for (const [id, lambda] of trial.lambdas) this.lambdas.set(id, lambda)
    for (const [fn, owner] of trial.pairs) this.pairs.set(fn, owner)
    for (const [fn, { at, d: of }] of trial.functions) {
      if (!this.functions.has(fn)) this.functions.set(fn, { at: at + offset, d: of })
    }
    for (const [object, { owner, members }] of trial.objects) {
      for (const m of members) this.member(object, owner, m)
    }
    return true
  }

  /**
   * Add Recursive or Corecursive, or the one of a family, to the instances of a type: `value`, which is of `type`,
   * or for a type with type parameters a function of them that returns it.
   */
  private fixpoint(cls: string, owner: Decl, declared: Array<string>, type: string, value: string): void {
    const object = `${owner.getName()}Instances`
    if (declared.length === 0) {
      this.member(object, owner, { cls, value: `${value} satisfies ${type} as ${type}` })
      return
    }
    const head = `<${declared.join(', ')}>(): ${type} =>`
    // Broken after the arrow, not inside the type, when the whole does not fit on a line of the object.
    const fits = lengthOf(`  ${cls}: ${head} (${value}),`) <= width
    this.member(object, owner, { cls, value: fits ? `${head} (${value})` : `${head}\n    (${value})` })
  }

  /**
   * Declare the base functor of a recursive type: the same type with each recursive occurrence replaced by a new
   * type parameter. Covariant is always derived for it; Foldable and Traversable whenever its shape allows. A record
   * with a `// @family` directive gets the base functors of its family instead ({@link family}).
   */
  baseFunctor(decl: Decl, project: Project, wants: Wants): void {
    const sorts = this.sortsOf(decl)
    if (sorts != null) {
      this.family(decl, sorts, project, wants)
      return
    }

    const typeName = decl.getName()
    const name = `${typeName}F`
    if (this.done.has(`BaseFunctor:${name}`)) return
    this.done.add(`BaseFunctor:${name}`)

    const params = decl.getTypeParameters().map(p => p.getName())
    const self = params.length === 0 ? typeName : `${typeName}<${params.join(', ')}>`
    const { scratch, imports, aliases } = this.cut(decl, project, name, [{ decl, as: name }], undefined, {
      through: (member, theirs, ours) =>
        `${typeName} recurs through ${member.getName()}, which has different type parameters (${theirs} rather than ${ours}); such a family has no base functor`,
      elsewhere: (reference, root) =>
        `${typeName} refers to ${root ? 'itself' : reference.getTypeName().getText()} at different type arguments (${reference.getText()}); such a type has no base functor`,
      origin: {
        where: () => `the base functor of ${typeName}`,
        recursion: () => self,
        owner: decl,
        directive: 'the type',
        lacks: 'such a type has no base functor'
      }
    })
    const used = [decl, this.analyzer.body(decl)].flatMap(d =>
      d.getDescendantsOfKind(SyntaxKind.Identifier).map(id => id.getText())
    )
    const d = this.analyzer.derivation(scratch.getTypeAliasOrThrow(name), [params.length])

    this.out.merge(imports)
    for (const alias of aliases) {
      this.out.declare(alias.name, 'type')
      this.out.chunks.push(alias.text)
    }
    const covariant = this.instanceOf('Covariant', d, name)
    for (const cls of ['Foldable', 'Traversable'] as const) this.whenSupported(trial => trial.instanceOf(cls, d, name))
    // Over what the `map` under the type's own name is over, and left out when the base functor is not Covariant in it.
    const over = wants.mapped
    if (over != null) {
      this.whenSupported(
        trial => trial.bimapOf(d.decl, over, params.length, name),
        error => error instanceof Mismatch
      )
    }

    if (!wants.recursive && !wants.corecursive) return

    this.importDecl(decl)
    const declared = this.declared(decl.getTypeParameters())
    const lambda = this.typeLambda(d, name)
    // The parameters that the TypeLambda of the base functor has in its `Out2` and `Out1`, after none in its `In`.
    const fill = params.length === 0 ? '' : `, ${['never', 'never', ...params.slice(-2)].slice(-3).join(', ')}`
    const functor = (result: string): string => `${name}<${[...params, result].join(', ')}>`
    const mapF = this.ensureFunction('map', d, true)

    const declare = (cls: 'Recursive' | 'Corecursive', method: string): void => {
      const type = this.out.addRuntimeType(this.runtime(`typeclass/${cls}`), cls)
      this.fixpoint(
        cls,
        decl,
        declared,
        `${type}<${self}, ${lambda.ref}${fill}>`,
        `{ F: ${covariant}, ${method}: t => t }`
      )
    }

    // The fold and the unfold of the type as plain functions, which is `cata` and `ana` at its instances.
    if (wants.recursive) {
      declare('Recursive', 'project')
      const B = fresh('B', [...params, ...used])
      this.out.declare(`cata${typeName}`, 'value')
      this.out.chunks.push(
        `export function cata${typeName}<${[...declared, B].join(', ')}>(self: ${self}, alg: (layer: ${functor(B)}) => ${B}): ${B} {\n` +
          `  return alg(${mapF}<${[...params, self, B].join(', ')}>(self, child => cata${typeName}<${[...params, B].join(', ')}>(child, alg)))\n}`
      )
    }
    if (wants.corecursive) {
      declare('Corecursive', 'embed')
      const S = fresh('S', [...params, ...used])
      this.out.declare(`ana${typeName}`, 'value')
      this.out.chunks.push(
        `export function ana${typeName}<${[...declared, S].join(', ')}>(seed: ${S}, coalg: (seed: ${S}) => ${functor(S)}): ${self} {\n` +
          `  return ${mapF}<${[...params, S, self].join(', ')}>(coalg(seed), next => ana${typeName}<${[...params, S].join(', ')}>(next, coalg))\n}`
      )
    }
  }

  /**
   * The sorts of a family of types, when `decl` declares one, which only its `// @family` directive says: the shape
   * of a type never does. The type is then a record whose every property is a sort, under its name: a type alias or
   * an interface of the user's, written at the type parameters of the family.
   */
  private sortsOf(decl: Decl): Array<{ key: string; decl: Decl }> | undefined {
    if (readDirectives(decl, familyTag).length === 0) return undefined
    const node = Node.isInterfaceDeclaration(decl) ? decl : decl.getTypeNodeOrThrow()
    const record =
      Node.isInterfaceDeclaration(node) && node.getExtends().length === 0
        ? node
        : Node.isTypeLiteral(node)
          ? node
          : undefined
    const members: Array<Node> = record?.getMembers() ?? []
    const sortOf = (member: Node): Decl | undefined => {
      const type = Node.isPropertySignature(member) ? member.getTypeNode() : undefined
      const target = Node.isTypeReference(type) ? resolveDeclaration(type.getTypeName()) : undefined
      const own = Node.isTypeAliasDeclaration(target) || Node.isInterfaceDeclaration(target)
      return own && !isExternal(target.getSourceFile()) ? target : undefined
    }

    const typeName = decl.getName()
    const params = decl.getTypeParameters().map(p => p.getName())
    const at = (sort: Decl): string =>
      params.length === 0 ? sort.getName() : `${sort.getName()}<${params.join(', ')}>`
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
    const sorts: Array<{ key: string; decl: Decl }> = []
    for (const member of members) {
      const name = Node.isPropertySignature(member) ? member.getNameNode() : undefined
      if (!Node.isPropertySignature(member) || !Node.isIdentifier(name) || member.hasQuestionToken()) {
        throw wrong(`"${member.getText()}" is not a property with a plain name that is always there`, member)
      }
      const key = name.getText()
      const type = member.getTypeNodeOrThrow()
      const sort = sortOf(member)
      if (sort == null) {
        throw wrong(
          `Its property "${key}" is "${type.getText()}", which is not a type alias or an interface of yours`,
          member
        )
      }
      const theirs = sort.getTypeParameters().map(p => p.getName())
      if (theirs.join() !== params.join()) {
        throw wrong(
          `Its sort ${key} is ${sort.getName()}, which has different type parameters from the family (<${theirs.join(', ')}> rather than <${params.join(', ')}>)`,
          member
        )
      }
      if (type.getText().replace(/\s/g, '') !== at(sort).replace(/\s/g, '')) {
        throw wrong(
          `Its property "${key}" is "${type.getText()}"; a sort is written at the type parameters of the family, as ${at(sort)}`,
          member
        )
      }
      const twice = sorts.find(other => other.decl === sort)
      if (twice != null) {
        throw wrong(
          `Its properties "${twice.key}" and "${key}" are the same type, ${sort.getName()}; list it once`,
          member
        )
      }
      if (reachable(sort, member => this.analyzer.body(member)).has(decl)) {
        throw wrong(
          `Its sort ${key} refers to ${typeName} itself, which is the record of the sorts and not one of them`,
          member
        )
      }
      sorts.push({ key, decl: sort })
    }
    return sorts
  }

  /**
   * Declare the base functors of a family of mutually recursive types, which `decl` lists as a record from the name
   * of each sort to its type. The base functor of a sort is the sort with a reference to any sort replaced by that
   * sort's property of a new type parameter, the record of carriers. The analyzer takes that parameter for a record parameter:
   * the same scratch file as for one type, and the functions of a derivation over a record parameter, which take a function
   * for each sort. The record of base functors is the functor of the family, and has the instances that the schemes
   * for families in the runtime take.
   */
  private family(decl: Decl, sorts: ReadonlyArray<{ key: string; decl: Decl }>, project: Project, wants: Wants): void {
    const typeName = decl.getName()
    const name = `${typeName}F`
    if (this.done.has(`BaseFunctor:${name}`)) return
    this.done.add(`BaseFunctor:${name}`)

    const params = decl.getTypeParameters().map(p => p.getName())
    const at = (type: string): string => (params.length === 0 ? type : `${type}<${params.join(', ')}>`)
    const self = at(typeName)
    const record = `${typeName}Sorts`
    const functorOf = (key: string): string => `${typeName}${key}F`
    const recordText = `export type ${record} = { ${sorts.map(sort => `${sort.key}: unknown`).join('; ')} }`
    const whole = (R: string): string =>
      `export interface ${name}<${[...this.declared(decl.getTypeParameters()), `${R} extends ${record}`].join(', ')}> {\n` +
      `${sorts.map(sort => `  ${sort.key}: ${functorOf(sort.key)}<${[...params, R].join(', ')}>\n`).join('')}}`

    const {
      scratch,
      imports,
      param: R,
      aliases
    } = this.cut(
      decl,
      project,
      name,
      sorts.map(sort => ({ decl: sort.decl, as: functorOf(sort.key), key: sort.key })),
      record,
      {
        through: (member, theirs, ours) =>
          `The family ${typeName} goes through ${member.getName()}, which refers to a sort and has different type parameters from the family (${theirs} rather than ${ours}); such a family has no base functors`,
        elsewhere: reference =>
          `The family ${typeName} has ${reference.getTypeName().getText()} at its own type parameters, and it is used here at others (${reference.getText()}); such a family has no base functors`,
        origin: {
          where: node => {
            const inside = [node, ...node.getAncestors()].find(
              n => Node.isTypeAliasDeclaration(n) || Node.isInterfaceDeclaration(n)
            )
            return `the family ${typeName}${inside == null || inside === decl ? '' : `, in ${inside.getName()}`}`
          },
          recursion: node => {
            const key = Node.isIndexedAccessTypeNode(node) ? node.getIndexTypeNode().getText() : undefined
            const sort = sorts.find(candidate => JSON.stringify(candidate.key) === key)
            return sort == null ? `a sort of ${typeName}` : at(sort.decl.getName())
          },
          owner: decl,
          directive: `${typeName}, the family`,
          lacks: 'such a family has no base functors'
        }
      }
    )
    // The record of sorts and the functor of the family are declared there as well: a base functor is constrained
    // to the one, and the TypeLambda is of the other.
    scratch.replaceWithText(`${scratch.getFullText()}${recordText}\n${whole(R)}\n`)
    const index = [params.length]
    const functors = sorts.map(sort =>
      this.analyzer.derivation(scratch.getTypeAliasOrThrow(functorOf(sort.key)), index)
    )

    this.out.merge(imports)
    this.out.declare(record, 'type')
    this.out.chunks.push(recordText)
    for (const alias of aliases) {
      this.out.declare(alias.name, 'type')
      this.out.chunks.push(alias.text)
    }
    this.out.declare(name, 'type')
    this.out.chunks.push(whole(R))
    const lambda = this.typeLambda(this.analyzer.derivation(scratch.getInterfaceOrThrow(name), index), name)

    const maps = functors.map(d => this.ensureFunction('map', d, true))
    this.member(`${name}Instances`, decl, this.familyInstance('Covariant', lambda, record, sorts, functors, maps))
    // Each base functor has the folds and the traversal that its own shape allows; the instance needs that of all.
    for (const d of functors) {
      this.whenSupported(trial => {
        for (const method of ['reduce', 'reduceRightLazy'] as const) trial.ensureFunction(method, d, true)
      })
    }
    const traversed = functors.map(d => this.whenSupported(trial => void trial.ensureFunction('traverse', d, true)))
    if (traversed.every(kept => kept)) {
      const traverses = functors.map(d => this.ensureFunction('traverse', d, true))
      this.member(
        `${name}Instances`,
        decl,
        this.familyInstance('Traversable', lambda, record, sorts, functors, traverses)
      )
    }
    // The family says what its type parameters are, so its base functors are mapped over all of them, whatever the
    // sorts derive for themselves. No directive asks for these functions: when one of them cannot be written, because
    // a type parameter is consumed somewhere or is in a position that no `map` is derived for, the family has none
    // of them, and that is not an error.
    if (params.length > 0) {
      const over = params.map((_, i) => i)
      this.whenSupported(
        trial => {
          for (const d of functors) trial.bimapOf(d.decl, over, params.length, name)
        },
        error => error instanceof DeriveError
      )
    }

    if (!wants.recursive && !wants.corecursive) return

    this.importDecl(decl)
    for (const sort of sorts) this.importDecl(sort.decl)
    const declared = this.declared(decl.getTypeParameters())
    const typeParams = [...declared, `${R} extends ${record}`].join(', ')
    const fill = params.length === 0 ? '' : `, ${['never', 'never', ...params.slice(-2)].slice(-3).join(', ')}`
    const carrier = (key: string): string => `${R}[${JSON.stringify(key)}]`
    const functor = (key: string, result: string): string => `${functorOf(key)}<${[...params, result].join(', ')}>`
    /** Something for each sort, under its name, one to a line. */
    const each = (write: (sort: { key: string; decl: Decl }, i: number) => string, separator = ''): string =>
      sorts.map((sort, i) => `${sort.key}: ${write(sort, i)}`).join(`${separator}\n`)
    const recordOf = (write: (sort: { key: string; decl: Decl }) => string): string =>
      `{\n${each(write).replace(/^/gm, '  ')}\n}`

    const declare = (cls: 'Recursive' | 'Corecursive', method: string): void => {
      const type = this.out.addRuntimeType(this.runtime(`typeclass/${cls}Family`), `${cls}Family`)
      const identity = sorts.map(sort => `${sort.key}: t => t`).join(', ')
      const value = `{ F: ${name}Instances.Covariant${lambda.apply}, ${method}: { ${identity} } }`
      this.fixpoint(cls, decl, declared, `${type}<${self}, ${lambda.ref}${fill}>`, value)
    }

    // The fold and the unfold of the family as plain functions, which is `cata` and `ana` of a family at its instances.
    if (wants.recursive) {
      declare('Recursive', 'project')
      const K = fresh('K', [...params, R])
      const algs = recordOf(sort => `(layer: ${functor(sort.key, R)}) => ${carrier(sort.key)}`)
      const folds = recordOf(sort => `(self: ${at(sort.decl.getName())}) => ${carrier(sort.key)}`)
      const fold = each(
        (sort, i) =>
          `(self: ${at(sort.decl.getName())}): ${carrier(sort.key)} => algs.${sort.key}(${maps[i]}<${[...params, self, R].join(', ')}>(self, children))`,
        ','
      )
      this.out.declare(`cata${typeName}`, 'value')
      this.out.chunks.push(
        `export function cata${typeName}<${typeParams}>(algs: ${algs}): ${folds} {\n` +
          `  const fold = {\n${fold.replace(/^/gm, '    ')}\n  }\n` +
          `  // The same record, typed as the map of a base functor takes it: over the keys of ${R}, which the compiler does not work\n` +
          '  // out for a type parameter.\n' +
          `  const children = fold as { [${K} in keyof ${R} & keyof ${record}]: (a: ${self}[${K}]) => ${R}[${K}] }\n` +
          '  return fold\n}'
      )
    }
    if (wants.corecursive) {
      declare('Corecursive', 'embed')
      const coalgs = recordOf(sort => `(seed: ${carrier(sort.key)}) => ${functor(sort.key, R)}`)
      const unfolds = recordOf(sort => `(seed: ${carrier(sort.key)}) => ${at(sort.decl.getName())}`)
      const unfold = each(
        (sort, i) =>
          `(seed: ${carrier(sort.key)}): ${at(sort.decl.getName())} => ${maps[i]}<${[...params, R, self].join(', ')}>(coalgs.${sort.key}(seed), unfold)`,
        ','
      )
      this.out.declare(`ana${typeName}`, 'value')
      this.out.chunks.push(
        `export function ana${typeName}<${typeParams}>(coalgs: ${coalgs}): ${unfolds} {\n` +
          `  const unfold = {\n${unfold.replace(/^/gm, '    ')}\n  }\n` +
          '  return unfold\n}'
      )
    }
  }

  /** Covariant or Traversable for the functor of a family, as a member of its instances: the function of each sort. */
  private familyInstance(
    cls: 'Covariant' | 'Traversable',
    lambda: Lambda,
    record: string,
    sorts: ReadonlyArray<{ key: string }>,
    functors: ReadonlyArray<Derivation>,
    fns: ReadonlyArray<string>
  ): Instance {
    this.out.addNamed(this.runtime(`typeclass/${cls}Family`), 'makeAt', `make${cls}FamilyAt`)
    const Markers = this.out.addRuntimeType(this.runtime('typeclass/CovariantFamily'), 'Markers')
    // The carriers at the marker types are a record of them, one for each sort.
    const carriers = { at: `${Markers}<"A", keyof ${record}>`, out: `${Markers}<"B", keyof ${record}>` }
    const method = cls === 'Covariant' ? 'map' : 'traverse'
    const members = sorts.map(
      (sort, i) => `    ${sort.key}: ${this.atMarkers(method, functors[i], lambda, fns[i], carriers)}`
    )
    const made = `make${cls}FamilyAt<${lambda.ref}, keyof ${record}>({\n${members.join(',\n')}\n  })`
    const value = lambda.params.length === 0 ? `/*#__PURE__*/ ${made}` : `<${lambda.params.join(', ')}>() => ${made}`
    return { cls, value }
  }
}

/**
 * The type aliases and interfaces in the user's sources that a declaration refers to, directly or through others.
 * `body` is what stands for a declaration when its references are read.
 */
function reachable(from: Decl, body: (decl: Decl) => Decl): Set<Decl> {
  const seen = new Set<Decl>()
  const visit = (decl: Decl): void => {
    for (const reference of body(decl).getDescendantsOfKind(SyntaxKind.TypeReference)) {
      const target = resolveDeclaration(reference.getTypeName())
      if (!Node.isTypeAliasDeclaration(target) && !Node.isInterfaceDeclaration(target)) continue
      if (seen.has(target) || isExternal(target.getSourceFile())) continue
      seen.add(target)
      visit(target)
    }
  }
  visit(from)
  return seen
}

export function relativeModule(fromDir: string, file: string): string {
  const relative = path.relative(fromDir, file).split(path.sep).join('/')
  return relative.startsWith('.') ? relative : `./${relative}`
}
