import * as path from 'node:path'

import { type Identifier, Node, type Project, type SourceFile, SyntaxKind } from 'ts-morph'

import { Out } from './Out.ts'
import type { Decl, Derivation, Target } from './Shape.ts'
import {
  type Analyzer,
  DeriveError,
  Unsupported,
  isExternal,
  isReferenceTo,
  leftmost,
  origins,
  readTags,
  resolveDeclaration
} from './analyze.ts'
import { type Backend, type Class, type Context, type Derived, type Resolved, methods } from './backend/Backend.ts'

export type { Class }

export interface InstanceTag {
  cls: string
  typeName: string
  over: string | undefined
  module: string
  exportName: string
}

export interface EmitOptions {
  /** Directory the generated file is written to; import paths are relative to it. */
  outDir: string
  /** The file whose `@instance` tags are in effect; relative modules in those tags resolve against it. */
  inputFile: SourceFile
  instanceTags: Array<InstanceTag>
  /** Where to import the type classes and built-in instances from, with `*` standing for the module. */
  runtime: string
  /** Extension used when importing the user's own source files. */
  importExtension: string
  /** Which type parameter an `@instance` tag without `over` is about. */
  defaultHole: 'first' | 'last'
  /**
   * Instances that another file of the same run derives itself: the path of that file's output and the name of the
   * object it exports, when it holds `cls` for the type parameter of `decl` at `holeIndex`.
   */
  exported?: (decl: Decl, holeIndex: number, cls: Class) => { path: string; object: string } | undefined
  /**
   * Variants of functions that the files of a run need from each other's output: `add` when this file needs one,
   * `has` for whether another file needs one of this file's. See `Demands` in `derive.ts`.
   */
  demands?: {
    add: (decl: Decl, holeIndex: number, cls: Class, variant: string) => void
    has: (decl: Decl, holeIndex: number, cls: Class, variant: string) => boolean
  }
  /** Generates the bodies of `map`, `reduce` and `traverse`. */
  backend: Backend
  /** Throw a warning instead of collecting it. */
  failOnWarning?: boolean
}

const builtins: Record<string, [module: string, prefix: string]> = {
  Array: ['instances/Array', 'Array'],
  ReadonlyArray: ['instances/Array', 'ReadonlyArray'],
  Record: ['instances/Record', 'Record'],
  Option: ['instances/Option', 'Option']
}

/**
 * The name of a function: `mapList`, or `mapList_K` for a variant. The underscore keeps a variant of one type from
 * being taken for the function of another, such as a type named ListK.
 */
function functionName(cls: Class, suffix: string, variant: string): string {
  return `${methods[cls]}${suffix}${variant === '' ? '' : `_${variant}`}`
}

function fresh(base: string, taken: Array<string>): string {
  let name = base
  for (let i = 1; taken.includes(name); i++) name = `${base}${i}`
  return name
}

/** Replace some descendants of `node` with other text, leaving the rest of its source text alone. */
function rewrite(node: Node, replace: (node: Node) => string | undefined): string {
  const start = node.getStart()
  const edits: Array<[number, number, string]> = []
  const visit = (n: Node): void => {
    const replacement = replace(n)
    if (replacement != null) edits.push([n.getStart() - start, n.getEnd() - start, replacement])
    else n.forEachChild(visit)
    // Members separated only by a line break need a separator once the text is on one line.
    if (Node.isTypeLiteral(n.getParent()) && n.getNextSibling() != null && !/[;,]$/.test(n.getText())) {
      edits.push([n.getEnd() - start, n.getEnd() - start, ';'])
    }
  }
  visit(node)

  let text = node.getText()
  for (const [from, to, replacement] of edits.reverse()) text = text.slice(0, from) + replacement + text.slice(to)
  return text.replace(/\s*\n\s*/g, ' ')
}

export class Emitter {
  readonly out = new Out()
  /** What the backend warned about, once for each message. With the `failOnWarning` option there are none: they are thrown. */
  readonly warnings: Array<DeriveError> = []
  private readonly done = new Set<string>()
  private readonly virtual = new Set<SourceFile>()
  /** Members of the exported objects that hold the instances, by object name, and the type each object is for. */
  private objects = new Map<string, { owner: Decl; members: Array<string> }>()
  private readonly analyzer: Analyzer
  private readonly options: EmitOptions

  constructor(analyzer: Analyzer, options: EmitOptions) {
    this.analyzer = analyzer
    this.options = options
  }

  /** Remove the scratch source files that base functors are analysed in. */
  dispose(project: Project): void {
    for (const sourceFile of this.virtual) project.removeSourceFile(sourceFile)
  }

  private warn(warning: DeriveError): void {
    if (this.options.failOnWarning) throw warning
    if (!this.warnings.some(earlier => earlier.message === warning.message)) this.warnings.push(warning)
  }

  // Imports -----------------------------------------------------------------------------------------------------------

  private runtime(module: string): string {
    const { runtime, outDir } = this.options
    if (!runtime.startsWith('.') && !path.isAbsolute(runtime)) return runtime.replace('*', module)
    return relativeModule(outDir, path.resolve(runtime.replace('*', module)))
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
    if (!decl.isExported()) {
      throw new DeriveError(`${decl.getName()} must be exported so that the generated file can import it`, decl)
    }
    this.out.addNamed(this.importSource(sourceFile), decl.getName(), decl.getName(), true)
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
      if (!decl.isExported()) {
        throw new DeriveError(`${id.getText()} must be exported so that the generated file can import it`, decl)
      }
      out.addNamed(this.importSource(sourceFile), id.getText(), id.getText(), true)
    }
  }

  // Type text ---------------------------------------------------------------------------------------------------------

  /** The type at `node`, as written. */
  private inText(node: Node): string {
    this.importNamesIn(node)
    return rewrite(node, () => undefined)
  }

  // Instances ---------------------------------------------------------------------------------------------------------

  /** What a referenced type stands for, in the order CONTRIBUTING.md gives. Nothing is imported until asked for. */
  private resolve(cls: Class, target: Target, node: Node): Resolved {
    for (const tag of this.options.instanceTags) {
      if (tag.cls !== cls || tag.typeName !== target.typeName) continue
      const isDefault = this.options.defaultHole === 'first' ? target.paramIndex === 0 : target.isLastParam
      if (tag.over == null ? !isDefault : tag.over !== target.paramName) continue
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
        const decl = target.decl
        const module = relativeModule(this.options.outDir, found.path.replace(/\.tsx?$/, this.options.importExtension))
        const expr = (): string => {
          this.out.addNamed(module, found.object)
          return `${found.object}.${cls}`
        }
        const derived: Derived = {
          refersTo: other => other === decl || reachable(decl).has(other),
          variant: variant => {
            // That file exports the function under the name the type has there, whatever else is called the same.
            const suffix = target.isLastParam ? target.typeName : `${target.typeName}Over${target.paramName}`
            const name = functionName(cls, suffix, variant)
            const local = this.out.canImport(module, name) ? name : `${name}_`
            this.options.demands?.add(decl, target.paramIndex, cls, variant)
            this.out.addNamed(module, name, local)
            return local
          }
        }
        return { kind: 'instance', builtin: undefined, derived, expr }
      }
    }

    const entry = builtins[target.typeName]
    const isBuiltin =
      entry != null &&
      target.external &&
      target.isLastParam &&
      (target.typeName !== 'Option' || /[\\/]effect[\\/]/.test(target.sourcePath ?? ''))
    if (isBuiltin) {
      const expr = (): string => {
        const name = `${entry[1]}${cls}`
        this.out.addNamed(this.runtime(entry[0]), name)
        if (target.typeName !== 'Record') return name

        // A Record instance is a function of the key type, which is the first type argument or the index signature's.
        const keyNode = Node.isTypeReference(node)
          ? node.getTypeArguments()[0]
          : node.getFirstDescendantByKind(SyntaxKind.IndexSignature)?.getKeyTypeNode()
        return `${name}<${keyNode == null ? 'string' : this.inText(keyNode)}>()`
      }
      return { kind: 'instance', builtin: target.typeName, expr }
    }

    if (target.local != null) return { kind: 'local', d: target.local() }

    const position = target.paramName == null ? '' : ` (over ${target.paramName})`
    return {
      kind: 'unknown',
      error: new DeriveError(
        `No ${cls} instance is known for ${target.typeName}${position}. Supply one with:\n` +
          `    // @instance ${cls} ${target.typeName} from "<module>#<export>"`,
        node
      )
    }
  }

  // Functions ---------------------------------------------------------------------------------------------------------

  /**
   * Generate the function of `d` for `cls`, unless it exists already, and return its name. A variant that another
   * file of the run needs is exported, under a name that file can work out.
   */
  ensureFunction(cls: Class, d: Derivation, variant = ''): string {
    const exported = variant !== '' && this.options.demands?.has(d.decl, d.holeIndex, cls, variant) === true
    const own = d.holeIndex === d.params.length - 1 ? d.typeName : `${d.typeName}Over${d.hole.getName()}`
    const name = functionName(cls, exported ? own : d.name, variant)
    const id = `${cls}:${d.name}${variant === '' ? '' : `:${variant}`}`
    if (this.done.has(id)) return name
    this.done.add(id)

    this.out.declare(name, 'value', exported)
    this.importDecl(d.decl)
    const text = this.options.backend.emit(cls, this.context(name, d, variant))
    this.out.chunks.push(exported ? `export ${text}` : text)
    return name
  }

  /** What a backend sees of this emitter while it generates the function `name` for `d`. */
  private context(name: string, d: Derivation, variant: string): Context {
    const taken = [...d.params]
    let locals = 0
    return {
      name,
      variant,
      d,
      typeParam: base => {
        const picked = fresh(base, taken)
        taken.push(picked)
        return picked
      },
      local: base => `${base}${++locals}`,
      inText: node => this.inText(node),
      outText: (node, replacement) => {
        this.importNamesIn(node)
        return rewrite(node, n => (isReferenceTo(n, d.hole) ? replacement : undefined))
      },
      resolve: (cls, target, node) => this.resolve(cls, target, node),
      ensure: (cls, other, variant) => this.ensureFunction(cls, other, variant),
      declare: other => this.out.declare(other, 'value', false),
      import: (module, imported, typeOnly = false) => this.out.addNamed(module, imported, imported, typeOnly),
      runtime: module => this.runtime(module),
      warn: (message, node) => this.warn(new DeriveError(message, node))
    }
  }

  // Declarations ------------------------------------------------------------------------------------------------------

  /** Declare the TypeLambda of a derivation. `stem` is the exported name without its `TypeLambda` suffix. */
  typeLambda(d: Derivation, stem: string): string {
    const name = `${stem}TypeLambda`
    if (this.done.has(`TypeLambda:${d.name}`)) return name
    this.done.add(`TypeLambda:${d.name}`)
    this.out.declare(name, 'type')

    const others = d.params.length - 1
    if (others > 2) {
      throw new DeriveError(
        `${d.typeName} has ${d.params.length} type parameters; Effect's TypeLambda encoding leaves room for 3`,
        d.decl
      )
    }
    const slots = ['Out2', 'Out1'].slice(2 - others)
    const args = d.params.map((_, i) => (i === d.holeIndex ? 'this["Target"]' : `this["${slots.shift()}"]`))

    this.importDecl(d.decl)
    this.out.addNamed('effect/HKT', 'TypeLambda', 'TypeLambda', true)
    this.out.chunks.push(
      `export interface ${name} extends TypeLambda {\n  readonly type: ${d.typeName}<${args.join(', ')}>\n}`
    )
    return name
  }

  /**
   * Add an instance to the exported object `<stem>Instances`, and return an expression for it. That of a base functor
   * also gets the function in the backend's continuation-passing variant, if it has one, for the recursion schemes.
   */
  instanceOf(cls: Class, d: Derivation, stem: string, baseFunctor = false): string {
    const name = `${stem}Instances.${cls}`
    if (this.done.has(`${cls}Instance:${d.name}`)) return name
    this.done.add(`${cls}Instance:${d.name}`)

    const lambda = this.typeLambda(d, stem)
    const fn = this.ensureFunction(cls, d)
    this.out.addNamed(this.runtime(`typeclass/${cls}`), 'make', `make${cls}`)
    const variant = baseFunctor && cls !== 'Foldable' ? this.options.backend.schemeVariant : undefined
    const fns = variant == null ? fn : `${fn}, ${this.ensureFunction(cls, d, variant)}`
    this.member(`${stem}Instances`, d.decl, `${cls}: make${cls}<${lambda}>(${fns})`)
    return name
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
    const X = fresh('X', params)

    // The other types that the recursion goes through. Each gets a copy in which the recursion is cut as well.
    const family = [...reachable(decl)].filter(member => member !== decl && reachable(member).has(decl))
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
    const aliases = [decl, ...family].map(member => {
      const nodes = Node.isInterfaceDeclaration(member) ? member.getMembers() : [member.getTypeNodeOrThrow()]
      for (const node of nodes) this.importNamesIn(node, imports, copies)
      const texts = nodes.map(node => rewrite(node, replace).replace(/[;,]$/, ''))
      const definition = Node.isInterfaceDeclaration(member) ? `{ ${texts.join('; ')} }` : texts[0]
      const copy = member === decl ? `${name}<${[...params, X].join(', ')}>` : copies.get(member)
      const directives = readTags(member, 'discriminator').map(text => `// @discriminator ${text}\n`)
      return {
        name: copy!.replace(/<.*/, ''),
        directives: directives.join(''),
        text: `export type ${copy} = ${definition}`
      }
    })

    // Analyse the new declarations in a scratch file next to the output, so that the same front end applies.
    const scratch = project.createSourceFile(
      path.join(this.options.outDir, `__effect-derive.${name}.ts`),
      `${imports.renderImports()}\n\n${aliases.map(alias => `${alias.directives}${alias.text}\n`).join('')}`,
      { overwrite: true }
    )
    this.virtual.add(scratch)
    origins.set(scratch, decl)
    const d = this.analyzer.derivation(scratch.getTypeAliasOrThrow(name), params.length)

    this.out.merge(imports)
    for (const alias of aliases) {
      this.out.declare(alias.name, 'type')
      this.out.chunks.push(alias.text)
    }
    const covariant = this.instanceOf('Covariant', d, name, true)
    for (const cls of ['Foldable', 'Traversable'] as const) {
      // Generate into a scratch emitter first: a function-typed field rules these two out, and that is not an error.
      // What it asks of other files, and what it warns about, counts only if it succeeds.
      const asked: Array<Parameters<NonNullable<EmitOptions['demands']>['add']>> = []
      const outer = this.options.demands
      const demands: EmitOptions['demands'] = outer && {
        has: (...args) => outer.has(...args),
        add: (...args) => void asked.push(args)
      }
      const trial = new Emitter(this.analyzer, { ...this.options, demands })
      for (const sourceFile of this.virtual) trial.virtual.add(sourceFile)
      for (const id of this.done) trial.done.add(id)
      try {
        trial.instanceOf(cls, d, name, true)
      } catch (error) {
        if (error instanceof Unsupported) continue
        throw error
      }
      for (const args of asked) this.options.demands?.add(...args)
      for (const warning of trial.warnings) this.warn(warning)
      this.out.merge(trial.out)
      for (const id of trial.done) this.done.add(id)
      for (const [object, { owner, members }] of trial.objects) {
        for (const m of members) this.member(object, owner, m)
      }
    }

    if (!wants.recursive && !wants.corecursive) return

    this.importDecl(decl)
    const self = params.length === 0 ? typeName : `${typeName}<${params.join(', ')}>`
    const fill = params.length === 0 ? '' : `, ${['never', 'never', 'never', ...params].slice(-3).join(', ')}`
    const generics = params.length === 0 ? '' : `<${params.join(', ')}>`
    const declare = (cls: 'Recursive' | 'Corecursive', method: string): void => {
      this.out.addNamed(this.runtime(`typeclass/${cls}`), cls, cls, true)
      const type = `${cls}<${self}, ${name}TypeLambda${fill}>`
      const value = `{ F: ${covariant}, ${method}: t => t }`
      this.member(
        `${typeName}Instances`,
        decl,
        `${cls}: ${params.length === 0 ? `${value} satisfies ${type} as ${type}` : `${generics}(): ${type} => (${value})`}`
      )
    }
    if (wants.recursive) declare('Recursive', 'project')
    if (wants.corecursive) declare('Corecursive', 'embed')
  }
}

/** The type aliases and interfaces in the user's sources that a declaration refers to, directly or through others. */
function reachable(from: Decl): Set<Decl> {
  const seen = new Set<Decl>()
  const visit = (decl: Decl): void => {
    for (const reference of decl.getDescendantsOfKind(SyntaxKind.TypeReference)) {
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

function relativeModule(fromDir: string, file: string): string {
  const relative = path.relative(fromDir, file).split(path.sep).join('/')
  return relative.startsWith('.') ? relative : `./${relative}`
}
