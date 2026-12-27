import * as path from 'node:path'

import {
  type EnumDeclaration,
  type ExportableNode,
  type Identifier,
  type InterfaceDeclaration,
  Node,
  type Project,
  type SourceFile,
  SyntaxKind,
  type TypeAliasDeclaration,
  type TypeParameterDeclaration
} from 'ts-morph'
import {
  type Analyzer,
  DeriveError,
  declarationOf,
  flattened,
  isExternal,
  isReferenceTo,
  leftmost,
  origins,
  readDirectives,
  resolveDeclaration,
  Unsupported
} from './analyze.ts'
import type { InstanceTag } from './directives.ts'
import { width } from './layout.ts'
import { Out } from './Out.ts'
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
  type Variance
} from './print.ts'
import type { Decl, Derivation, Shape, Target } from './Shape.ts'

export interface EmitOptions {
  /** Directory the generated file is written to; import paths are relative to it. */
  outDir: string
  /** The file whose `@instance` tags are in effect; relative modules in those tags resolve against it. */
  inputFile: SourceFile
  instanceTags: Array<InstanceTag>
  /** Extension used when importing the user's own source files. */
  importExtension: string
  /**
   * Instances that another file of the same run derives itself: the path of that file's output and the name of the
   * object it exports, when it holds `cls` for the type parameter of `decl` at `holeIndex`.
   */
  exported?: (decl: Decl, holeIndex: number, cls: Class) => { path: string; object: string } | undefined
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
  /** Where the chunk of each generated function is, by its name. */
  private readonly functions = new Map<string, number>()
  private virtual = new Set<SourceFile>()
  private readonly flat = new Map<InterfaceDeclaration, TypeAliasDeclaration>()
  /** Members of the exported objects that hold the instances, by object name, and the type each object is for. */
  private objects = new Map<string, { owner: Decl; members: Array<string> }>()
  /** What is known so far of where the hole occurs in each type that has been asked about. */
  private readonly variances = new Map<Derivation, Variance>()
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

  private member(object: string, owner: Decl, member: string): void {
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
    const late = (entry: { members: Array<string> }): boolean => entry.members.some(m => /^(Rec|Corec)ursive: /.test(m))
    const entries = [...this.objects].sort(([, a], [, b]) => Number(late(a)) - Number(late(b)))
    for (const [name, { members }] of entries) {
      this.out.declare(name, 'value')
      this.out.chunks.push(`export const ${name} = {\n${members.map(m => `  ${m}`).join(',\n')}\n}`)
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

  /** The `@instance` directive of the file that supplies `cls` for a referenced type. */
  private tagged(cls: Class, target: Target): InstanceTag | undefined {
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
      return { kind: 'instance', builtin: undefined, expr }
    }

    // A type of another source file that derives this instance itself: use what that file's output exports.
    if (target.decl != null && target.decl.getSourceFile() !== this.options.inputFile) {
      const found = this.options.exported?.(target.decl, target.paramIndex, cls)
      if (found != null) {
        const module = relativeModule(this.options.outDir, found.path.replace(/\.tsx?$/, this.options.importExtension))
        const expr = (): string => {
          this.out.addNamed(module, found.object)
          return `${found.object}.${cls}`
        }
        return { kind: 'instance', builtin: undefined, expr }
      }
    }

    const entry = this.builtin(target)
    if (entry != null) {
      const reason = entry.missing?.[cls]
      if (reason != null) {
        const error = new DeriveError(
          `No ${cls} instance for ${target.typeName}. ${reason}, or supply an instance of your own with:\n` +
            `    // @instance ${cls} ${target.typeName} from "<module>#<export>"`,
          node
        )
        return { kind: 'unknown', error }
      }
      const expr = (): string => {
        const name = `${target.typeName}${cls}`
        this.out.addNamed(this.runtime(entry.module), name)
        if (!entry.keyed) return name

        // Such an instance is a function of the key type, which is the first type argument or the index signature's.
        const keyNode = Node.isTypeReference(node)
          ? node.getTypeArguments()[0]
          : node.getFirstDescendantByKind(SyntaxKind.IndexSignature)?.getKeyTypeNode()
        return `${name}<${keyNode == null ? 'string' : this.inText(keyNode)}>()`
      }
      return { kind: 'instance', builtin: target.typeName, expr }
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
   * How a referenced type varies in the parameter that carries the hole: as the instance that an `@instance`
   * directive supplies says, and otherwise as its own shape does. 0 for a type that nothing is known of.
   */
  private through(target: Target): Variance {
    if (this.tagged('Covariant', target) != null) return produced
    if (this.tagged('Contravariant', target) != null) return consumed
    if (this.tagged('Invariant', target) != null) return produced | consumed
    if (this.builtin(target) != null) return produced
    return target.local == null ? 0 : this.varianceOf(target.local())
  }

  /**
   * Where the hole occurs in a declaration. A type may refer to itself, or to one that refers back, inside a
   * function parameter, so this is a least fixed point: start from "nowhere" and look again until nothing changes.
   */
  private varianceOf(d: Derivation): Variance {
    if (!this.variances.has(d)) {
      this.variances.set(d, 0)
      for (let changed = true; changed; ) {
        changed = false
        for (const [other, known] of this.variances) {
          const v = this.variance(other.shape)
          if (v === known) continue
          this.variances.set(other, v)
          changed = true
        }
      }
    }
    return this.variances.get(d)!
  }

  private variance(shape: Shape): Variance {
    const any = (shapes: Array<Shape>): Variance => shapes.reduce((v, inner) => v | this.variance(inner), 0)
    switch (shape.kind) {
      case 'Const':
        return 0
      case 'Hole':
        return produced
      case 'Struct':
        return any(shape.fields.map(field => field.shape))
      case 'Tuple':
        return any(shape.elems.map(elem => elem.shape))
      case 'Union':
        return any(shape.cases.map(c => c.shape))
      case 'Choice':
        return any([shape.rest, ...shape.cases.map(c => c.shape)])
      case 'Fn':
        return this.variance(shape.ret) | flip(any((shape.params ?? []).map(param => param.shape)))
      case 'App': {
        const inner = this.variance(shape.arg)
        const outer = this.through(shape.target)
        return (outer & produced ? inner : 0) | (outer & consumed ? flip(inner) : 0)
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
   * Generate one function of `d`, unless it exists already, and return its name. It is exported when it is one that
   * a directive asks for, and otherwise a helper of the file.
   */
  ensureFunction(method: Method, d: Derivation, exported = false): string {
    const name = `${method}${d.name}`
    if (!this.done.has(`${method}:${d.name}`)) {
      this.done.add(`${method}:${d.name}`)
      this.out.declare(name, 'value', false)
      this.importDecl(d.decl)
      const constraints = d.typeParams.flatMap(typeParam => typeParam.getConstraint() ?? [])
      const taken = [
        ...d.params,
        ...constraints.flatMap(node => node.getDescendantsOfKind(SyntaxKind.Identifier).map(id => id.getText()))
      ]
      let locals = 0
      const printer = new Printer({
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
        outText: (node, replacement) => {
          this.importNamesIn(node)
          return rewrite(node, n => (isReferenceTo(n, d.hole) ? replacement : undefined))
        },
        resolve: (cls, target, node) => this.resolve(cls, target, node),
        variance: shape => this.variance(shape),
        through: target => this.through(target),
        ensure: (method, other) => this.ensureFunction(method, other),
        import: (module, imported, typeOnly = false) => this.out.addNamed(module, imported, imported, typeOnly),
        importEnum: decl => this.importEnum(decl),
        runtime: module => this.runtime(module)
      })
      // Writing it generates the functions it calls, which go before it.
      const text = printer.emit(method)
      this.functions.set(name, this.out.chunks.length)
      this.out.chunks.push(text)
    }

    const at = this.functions.get(name)
    if (exported && at != null && !this.out.chunks[at].startsWith('export ')) {
      this.out.export(name)
      this.out.chunks[at] = `export ${this.out.chunks[at]}`
    }
    return name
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
   * The slot of Effect's TypeLambda that stands for each type parameter: the ones given for `holes`, and for the
   * others the slots that are left, `Out1` last.
   */
  private slots(d: Derivation, holes: ReadonlyMap<number, string>): Array<string> {
    const free = ['Out2', 'Out1'].filter(slot => ![...holes.values()].includes(slot))
    const others = d.params.length - holes.size
    if (others > free.length) {
      throw new DeriveError(
        `${d.typeName} has ${d.params.length} type parameters; Effect's TypeLambda encoding leaves room for ${free.length + holes.size}`,
        d.decl
      )
    }
    const rest = free.slice(free.length - others)
    return d.params.map((_, i) => `this["${holes.get(i) ?? rest.shift()}"]`)
  }

  /** Declare the TypeLambda of a derivation. `stem` is the exported name without its `TypeLambda` suffix. */
  typeLambda(d: Derivation, stem: string): string {
    return this.lambda(`${stem}TypeLambda`, d, this.slots(d, new Map([[d.holeIndex, 'Target']])))
  }

  private lambda(name: string, d: Derivation, slots: Array<string>): string {
    if (this.done.has(`${name}:${d.name}`)) return name
    this.done.add(`${name}:${d.name}`)
    this.out.declare(name, 'type')

    // A slot can hold any type, so one that stands for a constrained parameter is intersected with the constraint.
    const arg = (i: number, within: ReadonlyArray<number> = []): string => {
      const typeParam = d.typeParams[i]
      const constraint = typeParam.getConstraint()
      if (constraint == null || within.includes(i)) return slots[i]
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
        const other = arg(index, [...within, i])
        return other === slots[index] || Node.isTypeReference(n.getParent()) ? other : `(${other})`
      })
      const loose =
        Node.isUnionTypeNode(constraint) ||
        Node.isConditionalTypeNode(constraint) ||
        Node.isFunctionTypeNode(constraint)
      return `${slots[i]} & ${loose ? `(${text})` : text}`
    }
    const args = d.typeParams.map((_, i) => arg(i))

    this.importDecl(d.decl)
    this.out.addNamed('effect/HKT', 'TypeLambda', 'TypeLambda', true)
    this.out.chunks.push(
      `export interface ${name} extends TypeLambda {\n  readonly type: ${d.typeName}<${args.join(', ')}>\n}`
    )
    return name
  }

  /** Add an instance to the exported object `<stem>Instances`, export its functions, and return an expression for it. */
  instanceOf(cls: Class, d: Derivation, stem: string): string {
    const name = `${stem}Instances.${cls}`
    if (this.done.has(`${cls}Instance:${d.name}`)) return name
    this.done.add(`${cls}Instance:${d.name}`)

    const lambda = this.typeLambda(d, stem)
    const fns = methods.filter(method => classOf[method] === cls).map(method => this.ensureFunction(method, d, true))
    this.out.addNamed(this.runtime(`typeclass/${cls}`), 'make', `make${cls}`)
    // The mark lets a bundler drop an instance that nothing uses.
    this.member(`${stem}Instances`, d.decl, `${cls}: /*#__PURE__*/ make${cls}<${lambda}>(${fns.join(', ')})`)
    return name
  }

  /**
   * Bicovariant or Profunctor, over the type parameters at `first` and `second`. Their `bimap` and `dimap` are the
   * two functions over one parameter each, one after the other, which is how Haskell defines them by default
   * (`bimap f g = first f . second g`). So nothing new is analysed, and whatever can be derived for each parameter
   * alone can be derived for the two.
   */
  instanceOfTwo(cls: 'Bicovariant' | 'Profunctor', decl: Decl, [first, second]: [number, number], stem: string): void {
    if (this.done.has(`${cls}Instance:${stem}`)) {
      throw new DeriveError(`${stem}Instances already has a ${cls}; name this one with "as"`, decl)
    }
    this.done.add(`${cls}Instance:${stem}`)

    const inner = this.analyzer.derivation(decl, first)
    const outer = this.analyzer.derivation(decl, second)
    const { params, typeName } = outer
    const [A, B] = [params[first], params[second]]
    const profunctor = cls === 'Profunctor'
    const one = (method: Method, d: Derivation): string => {
      try {
        return this.ensureFunction(method, d)
      } catch (error) {
        if (!(error instanceof Mismatch)) throw error
        throw new DeriveError(
          `${error.reason.replace(/; derive \w+ instead$/, '')}. ${cls} is ${profunctor ? 'Contravariant' : 'Covariant'} over ${A} and Covariant over ${B}`,
          error.at
        )
      }
    }
    const fns = [one(profunctor ? 'contramap' : 'map', inner), one('map', outer)]

    const single = this.slots(outer, new Map([[second, 'Target']]))
    const slots = this.slots(
      outer,
      new Map([
        [first, profunctor ? 'In' : 'Out1'],
        [second, 'Target']
      ])
    )
    // The TypeLambda that the instances over one parameter have, where it happens to put both in the right slots.
    const lambda = this.lambda(`${stem}${slots.join() === single.join() ? '' : cls}TypeLambda`, outer, slots)

    const taken = [
      ...params,
      ...outer.typeParams.flatMap(
        p =>
          p
            .getConstraint()
            ?.getText()
            .match(/[\w$]+/g) ?? []
      )
    ]
    const C = fresh('C', taken)
    const D = fresh('D', [...taken, C])
    const type = (a: string, b: string): string =>
      `${typeName}<${params.map((p, i) => (i === first ? a : i === second ? b : p)).join(', ')}>`
    const method = profunctor ? 'dimap' : 'bimap'
    const f = profunctor ? `(c: ${C}) => ${A}` : `(a: ${A}) => ${C}`
    this.out.declare(`${method}${stem}`, 'value')
    this.out.chunks.push(
      `export function ${method}${stem}<${[...this.declared(outer.typeParams), C, D].join(', ')}>(self: ${type(A, B)}, f: ${f}, g: (b: ${B}) => ${D}): ${type(C, D)} {\n` +
        `  return ${fns[1]}(${fns[0]}(self, f), g)\n}`
    )
    this.out.addNamed(this.runtime(`typeclass/${cls}`), 'make', `make${cls}`)
    this.member(`${stem}Instances`, decl, `${cls}: /*#__PURE__*/ make${cls}<${lambda}>(${method}${stem})`)
  }

  /**
   * An interface with an `extends` clause, written as one object type that has the inherited members too, in a
   * scratch source file. What an interface inherits is syntax of another declaration, at other type arguments; as
   * text with the arguments filled in, it is analysed like any other object type.
   */
  private flatten(decl: InterfaceDeclaration): TypeAliasDeclaration {
    const cached = this.flat.get(decl)
    if (cached != null) return cached

    const imports = new Out()
    const members = this.members(decl, undefined, imports, new Set())
    const typeParams = this.declared(decl.getTypeParameters(), imports)
    const name = `__${decl.getName()}`
    const scratch = decl
      .getProject()
      .createSourceFile(
        path.join(this.options.outDir, `__effect-derive.${decl.getName()}.flat.ts`),
        `${imports.renderImports()}\n\nexport type ${name}${typeParams.length === 0 ? '' : `<${typeParams.join(', ')}>`} = { ${members.map(member => member.text).join('; ')} }\n`,
        { overwrite: true }
      )
    this.virtual.add(scratch)
    flattened.set(scratch, decl)
    const alias = scratch.getTypeAliasOrThrow(name)
    this.flat.set(decl, alias)
    return alias
  }

  /**
   * The members of an interface, or of an alias of an object type, after those it inherits and in place of the
   * inherited ones of the same name. `args` are what its type parameters stand for, as text.
   */
  private members(
    decl: Decl,
    args: Array<string> | undefined,
    imports: Out,
    seen: Set<Node>
  ): Array<{ name: string | undefined; text: string }> {
    const typeParams = decl.getTypeParameters()
    const fill = (node: Node): string => {
      this.importNamesIn(node, imports)
      return rewrite(node, n => {
        const index = args == null ? -1 : typeParams.findIndex(typeParam => isReferenceTo(n, typeParam))
        return index < 0 ? undefined : /^[\w$.]+$/.test(args![index]) ? args![index] : `(${args![index]})`
      })
    }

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
      const given = base.getTypeArguments().map(fill)
      for (const typeParam of target.getTypeParameters().slice(given.length)) {
        const fallback = typeParam.getDefault()
        if (fallback == null) throw new DeriveError(`${base.getText()} is missing a type argument`, base)
        this.importNamesIn(fallback, imports)
        given.push(rewrite(fallback, () => undefined))
      }
      return this.members(target, given, imports, new Set(seen).add(decl))
    })

    const body = Node.isInterfaceDeclaration(decl)
      ? decl
      : decl.getTypeNodeOrThrow().asKindOrThrow(SyntaxKind.TypeLiteral)
    const own = body.getMembers().map(member => {
      const name = Node.isPropertySignature(member) || Node.isMethodSignature(member) ? member.getName() : undefined
      return { name, text: fill(member).replace(/[;,]$/, '') }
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
   * Declare the base functor of a recursive type: the same type with each recursive occurrence replaced by a new
   * type parameter. Covariant is always derived for it; Foldable and Traversable whenever its shape allows.
   */
  baseFunctor(decl: Decl, project: Project, wants: { recursive: boolean; corecursive: boolean }): void {
    const typeName = decl.getName()
    const name = `${typeName}F`
    if (this.done.has(`BaseFunctor:${name}`)) return
    this.done.add(`BaseFunctor:${name}`)

    const params = decl.getTypeParameters().map(p => p.getName())
    if (params.length > 2) {
      throw new DeriveError(
        `${typeName} has ${params.length} type parameters; its base functor would need more than the 3 that Effect's TypeLambda encoding leaves room for`,
        decl
      )
    }
    const body = (member: Decl): Decl => this.analyzer.body(member)
    const used = [decl, body(decl)].flatMap(d => d.getDescendantsOfKind(SyntaxKind.Identifier).map(id => id.getText()))
    const X = fresh('X', [...params, ...used])

    // The other types that the recursion goes through. Each gets a copy in which the recursion is cut as well.
    const family = [...reachable(decl, body)].filter(member => member !== decl && reachable(member, body).has(decl))
    const copies = new Map<Node, string>([[decl, X]])
    for (const member of family) {
      const theirs = member.getTypeParameters().map(p => p.getName())
      if (theirs.join() !== params.join()) {
        throw new DeriveError(
          `${typeName} recurs through ${member.getName()}, which has different type parameters (<${theirs.join(', ')}> rather than <${params.join(', ')}>); such a family has no base functor`,
          member
        )
      }
      copies.set(member, `${name}_${member.getName()}<${[...params, X].join(', ')}>`)
    }

    const replace = (n: Node): string | undefined => {
      const copy = Node.isTypeReference(n) ? copies.get(resolveDeclaration(n.getTypeName())!) : undefined
      if (!Node.isTypeReference(n) || copy == null) return undefined
      const args = n.getTypeArguments().map(arg => arg.getText())
      if (args.length !== params.length || args.some((arg, i) => arg !== params[i])) {
        throw new DeriveError(
          `${typeName} refers to ${copy === X ? 'itself' : n.getTypeName().getText()} at different type arguments (${n.getText()}); such a type has no base functor`,
          n
        )
      }
      return copy
    }

    const imports = new Out()
    // The directive of the type holds for its base functor too, and so for every copy that is part of it.
    const allowUnlawful = readDirectives(decl, 'allow-unlawful').length > 0 ? '// @allow-unlawful\n' : ''
    const aliases = [decl, ...family].map(member => {
      const source = body(member)
      const nodes = Node.isInterfaceDeclaration(source) ? source.getMembers() : [source.getTypeNodeOrThrow()]
      for (const node of nodes) this.importNamesIn(node, imports, copies)
      const texts = nodes.map(node => rewrite(node, replace).replace(/[;,]$/, ''))
      const definition = Node.isInterfaceDeclaration(source) ? `{ ${texts.join('; ')} }` : texts[0]
      const copy = member === decl ? name : `${name}_${member.getName()}`
      const typeParams = [...this.declared(source.getTypeParameters(), imports, copies), X]
      const directives = readDirectives(member, 'discriminator').map(text => `// @discriminator ${text}\n`)
      return {
        source,
        name: copy,
        directives: allowUnlawful + directives.join(''),
        text: `export type ${copy}<${typeParams.join(', ')}> = ${definition}`
      }
    })

    // Analyse the new declarations in a scratch file next to the output, so that the same front end applies.
    const scratch = project.createSourceFile(
      path.join(this.options.outDir, `__effect-derive.${name}.ts`),
      `${imports.renderImports()}\n\n${aliases.map(alias => `${alias.directives}${alias.text}\n`).join('')}`,
      { overwrite: true }
    )
    this.virtual.add(scratch)
    const self = params.length === 0 ? typeName : `${typeName}<${params.join(', ')}>`
    origins.set(scratch, {
      typeName,
      recursion: self,
      original: node => {
        const alias = node.getFirstAncestorByKind(SyntaxKind.TypeAliasDeclaration)
        const source = aliases.find(a => a.name === alias?.getName())?.source ?? decl
        if (alias == null) return source
        // The copy has the syntax tree of the source, except below the references that were replaced.
        const path: Array<number> = []
        for (let n = node; n !== alias.getTypeNodeOrThrow(); n = n.getParentOrThrow()) {
          if (n === alias) return source
          path.unshift(n.getParentOrThrow().forEachChildAsArray().indexOf(n))
        }
        let cur: Node = Node.isInterfaceDeclaration(source) ? source : source.getTypeNodeOrThrow()
        for (const i of path) {
          const next = (Node.isInterfaceDeclaration(cur) ? cur.getMembers() : cur.forEachChildAsArray())[i]
          if (next == null) break
          cur = next
        }
        return cur
      }
    })
    const d = this.analyzer.derivation(scratch.getTypeAliasOrThrow(name), params.length)

    this.out.merge(imports)
    for (const alias of aliases) {
      this.out.declare(alias.name, 'type')
      this.out.chunks.push(alias.text)
    }
    const covariant = this.instanceOf('Covariant', d, name)
    for (const cls of ['Foldable', 'Traversable'] as const) {
      // Generate into a scratch emitter first: a function-typed field rules these two out, and that is not an error.
      const trial = new Emitter(this.analyzer, this.options)
      trial.virtual = this.virtual
      for (const id of this.done) trial.done.add(id)
      try {
        trial.instanceOf(cls, d, name)
      } catch (error) {
        if (error instanceof Unsupported) continue
        throw error
      }
      this.out.merge(trial.out)
      for (const id of trial.done) this.done.add(id)
      for (const [object, { owner, members }] of trial.objects) {
        for (const m of members) this.member(object, owner, m)
      }
    }

    if (!wants.recursive && !wants.corecursive) return

    this.importDecl(decl)
    const declared = this.declared(decl.getTypeParameters())
    const fill = params.length === 0 ? '' : `, ${['never', 'never', 'never', ...params].slice(-3).join(', ')}`
    const layer = (result: string): string => `${name}<${[...params, result].join(', ')}>`
    const mapF = this.ensureFunction('map', d, true)

    const declare = (cls: 'Recursive' | 'Corecursive', method: string): void => {
      this.out.addNamed(this.runtime(`typeclass/${cls}`), cls, cls, true)
      const type = `${cls}<${self}, ${name}TypeLambda${fill}>`
      const value = `{ F: ${covariant}, ${method}: t => t }`
      if (params.length === 0) {
        this.member(`${typeName}Instances`, decl, `${cls}: ${value} satisfies ${type} as ${type}`)
        return
      }
      const head = `${cls}: <${declared.join(', ')}>(): ${type} =>`
      // Broken after the arrow, not inside the type, when the whole does not fit on a line of the object.
      const fits = `  ${head} (${value}),`.length <= width
      this.member(`${typeName}Instances`, decl, fits ? `${head} (${value})` : `${head}\n    (${value})`)
    }

    // The fold and the unfold of the type as plain functions, which is `cata` and `ana` at its instances.
    if (wants.recursive) {
      declare('Recursive', 'project')
      const B = fresh('B', [...params, ...used])
      // The child is given its type: nothing else says what the base functor of a type that is not recursive holds.
      this.out.declare(`cata${typeName}`, 'value')
      this.out.chunks.push(
        `export function cata${typeName}<${[...declared, B].join(', ')}>(self: ${self}, alg: (layer: ${layer(B)}) => ${B}): ${B} {\n` +
          `  return alg(${mapF}(self, (child: ${self}) => cata${typeName}(child, alg)))\n}`
      )
    }
    if (wants.corecursive) {
      declare('Corecursive', 'embed')
      const S = fresh('S', [...params, ...used])
      this.out.declare(`ana${typeName}`, 'value')
      this.out.chunks.push(
        `export function ana${typeName}<${[...declared, S].join(', ')}>(seed: ${S}, coalg: (seed: ${S}) => ${layer(S)}): ${self} {\n` +
          `  return ${mapF}(coalg(seed), next => ana${typeName}(next, coalg))\n}`
      )
    }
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
