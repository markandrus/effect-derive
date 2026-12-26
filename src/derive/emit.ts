import * as path from 'node:path'

import { type Identifier, Node, type Project, type SourceFile, SyntaxKind } from 'ts-morph'

import { Out } from './Out.ts'
import type { Decl, Derivation, RuntimeKind, Shape, Target } from './Shape.ts'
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

export type Class = 'Covariant' | 'Foldable' | 'Traversable'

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
}

const builtins: Record<string, [module: string, prefix: string]> = {
  Array: ['instances/Array', 'Array'],
  ReadonlyArray: ['instances/Array', 'ReadonlyArray'],
  Record: ['instances/Record', 'Record'],
  Option: ['instances/Option', 'Option']
}

const methods = { Covariant: 'map', Foldable: 'reduce', Traversable: 'traverse' } as const

/** Names that are in scope while generating one function. */
interface Scope {
  d: Derivation
  /** The output type parameter, and the applicative's parameters in `traverse`. */
  B: string
  R: string
  O: string
  E: string
  F: string
  counter: { n: number }
}

const identifier = /^[A-Za-z_$][\w$]*$/

function access(x: string, name: string): string {
  return identifier.test(name) ? `${x}.${name}` : `${x}[${JSON.stringify(name)}]`
}

function key(name: string): string {
  return identifier.test(name) ? name : JSON.stringify(name)
}

function body(expr: string): string {
  return expr.startsWith('{') ? `(${expr})` : expr
}

function indent(lines: Array<string>, by = '  '): Array<string> {
  return lines.map(line => by + line)
}

/** A union with `undefined`, parenthesising types that would otherwise swallow it. */
function orUndefined(type: string): string {
  return /=>|\?/.test(type) ? `(${type}) | undefined` : `${type} | undefined`
}

/** A value known to be one of `kinds`, as an expression: the literal when there is only one, otherwise `x`. */
function unchanged(x: string, kinds: Array<RuntimeKind>): string {
  return kinds.length === 1 && (kinds[0] === 'null' || kinds[0] === 'undefined') ? kinds[0] : x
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

  /** The type at `node` after mapping: the hole replaced by the output type parameter. */
  private outText(node: Node, s: Scope): string {
    this.importNamesIn(node)
    return rewrite(node, n => (isReferenceTo(n, s.d.hole) ? s.B : undefined))
  }

  private scope(d: Derivation): Scope {
    const taken = [...d.params]
    const pick = (base: string): string => {
      const name = fresh(base, taken)
      taken.push(name)
      return name
    }
    return { d, B: pick('B'), R: pick('R'), O: pick('O'), E: pick('E'), F: pick('F'), counter: { n: 0 } }
  }

  private local(s: Scope, base: string): string {
    return `${base}${++s.counter.n}`
  }

  // Instances ---------------------------------------------------------------------------------------------------------

  /** An expression for the function that maps, reduces or traverses through `target`. */
  private callee(cls: Class, target: Target, node: Node, s: Scope): string {
    const instance = this.instance(cls, target, node)
    if (instance != null) return cls === 'Traversable' ? `${instance}.traverse(F)` : `${instance}.${methods[cls]}`

    if (target.local != null) {
      const d = target.local()
      this.ensureFunction(cls, d)
      if (cls === 'Traversable') return d === s.d ? 'go' : `traverse${d.name}(F)`
      return `${methods[cls]}${d.name}`
    }

    const position = target.paramName == null ? '' : ` (over ${target.paramName})`
    throw new DeriveError(
      `No ${cls} instance is known for ${target.typeName}${position}. Supply one with:\n` +
        `    // @instance ${cls} ${target.typeName} from "<module>#<export>"`,
      node
    )
  }

  private instance(cls: Class, target: Target, node: Node): string | undefined {
    for (const tag of this.options.instanceTags) {
      if (tag.cls !== cls || tag.typeName !== target.typeName) continue
      const isDefault = this.options.defaultHole === 'first' ? target.paramIndex === 0 : target.isLastParam
      if (tag.over == null ? !isDefault : tag.over !== target.paramName) continue
      const [root, ...rest] = tag.exportName.split('.')
      const module = this.rebase(tag.module, this.options.inputFile)
      // Imported under its own name, unless the generated file already uses that name for something else.
      const local = this.out.canImport(module, root) ? root : `${root}_`
      this.out.addNamed(module, root, local)
      return [local, ...rest].join('.')
    }

    // A type of another source file that derives this instance itself: use what that file's output exports.
    if (target.decl != null && target.decl.getSourceFile() !== this.options.inputFile) {
      const found = this.options.exported?.(target.decl, target.paramIndex, cls)
      if (found != null) {
        const file = found.path.replace(/\.tsx?$/, this.options.importExtension)
        this.out.addNamed(relativeModule(this.options.outDir, file), found.object)
        return `${found.object}.${cls}`
      }
    }

    const entry = builtins[target.typeName]
    if (entry == null || !target.external || !target.isLastParam) return undefined
    if (target.typeName === 'Option' && !/[\\/]effect[\\/]/.test(target.sourcePath ?? '')) return undefined
    const name = `${entry[1]}${cls}`
    this.out.addNamed(this.runtime(entry[0]), name)
    if (target.typeName !== 'Record') return name

    // A Record instance is a function of the key type, which is the first type argument or the index signature's.
    const keyNode = Node.isTypeReference(node)
      ? node.getTypeArguments()[0]
      : node.getFirstDescendantByKind(SyntaxKind.IndexSignature)?.getKeyTypeNode()
    return `${name}<${keyNode == null ? 'string' : this.inText(keyNode)}>()`
  }

  // Functions ---------------------------------------------------------------------------------------------------------

  ensureFunction(cls: Class, d: Derivation): string {
    const name = `${methods[cls]}${d.name}`
    const id = `${cls}:${d.name}`
    if (this.done.has(id)) return name
    this.done.add(id)

    this.out.declare(name, 'value', false)
    this.importDecl(d.decl)
    const s = this.scope(d)
    const params = d.params.join(', ')
    const A = d.params[d.holeIndex]
    const input = `${d.typeName}<${params}>`
    const output = `${d.typeName}<${d.params.map((p, i) => (i === d.holeIndex ? s.B : p)).join(', ')}>`

    let text: string
    switch (cls) {
      case 'Covariant': {
        const lines = this.root(d.shape, shape => `return ${this.map(shape, 'self', s) ?? 'self'}`)
        text = [
          `function ${name}<${params}, ${s.B}>(self: ${input}, f: (a: ${A}) => ${s.B}): ${output} {`,
          ...indent(lines),
          '}'
        ].join('\n')
        break
      }
      case 'Foldable': {
        const lines = this.reduce(d.shape, 'self', 'b', s)
        text = [
          `function ${name}<${params}, ${s.B}>(self: ${input}, b: ${s.B}, f: (b: ${s.B}, a: ${A}) => ${s.B}): ${s.B} {`,
          ...indent([...lines, 'return b']),
          '}'
        ].join('\n')
        break
      }
      case 'Traversable': {
        this.out.addNamed(this.runtime('typeclass/Applicative'), 'Applicative', 'Applicative', true)
        this.out.addNamed('effect/HKT', 'Kind', 'Kind', true)
        this.out.addNamed('effect/HKT', 'TypeLambda', 'TypeLambda', true)
        const kind = (target: string): string => `Kind<${s.F}, ${s.R}, ${s.O}, ${s.E}, ${target}>`
        const lines = this.root(
          d.shape,
          shape => `return ${this.traverse(shape, 'self', output, s) ?? this.of(output, 'self', s)}`
        )
        text = [
          `function ${name}<${s.F} extends TypeLambda>(F: Applicative<${s.F}>) {`,
          `  return function go<${params}, ${s.B}, ${s.R}, ${s.O}, ${s.E}>(self: ${input}, f: (a: ${A}) => ${kind(s.B)}): ${kind(output)} {`,
          ...indent(lines, '    '),
          '  }',
          '}'
        ].join('\n')
        break
      }
    }

    this.out.chunks.push(text)
    return name
  }

  /** A function body: a `switch` when the type is a union at the top, one statement otherwise. */
  private root(shape: Shape, statement: (shape: Shape) => string): Array<string> {
    if (shape.kind !== 'Union') return [statement(shape)]
    return [
      `switch (${access('self', shape.tag)}) {`,
      ...shape.cases.flatMap(c => [...c.values.map(v => `  case ${v}:`), `    ${statement(c.shape)}`]),
      '}'
    ]
  }

  private condition(x: string, tag: string, values: Array<string>): string {
    const tests = values.map(v => `${access(x, tag)} === ${v}`)
    return tests.length === 1 ? tests[0] : `(${tests.join(' || ')})`
  }

  private chain(x: string, shape: Extract<Shape, { kind: 'Union' }>, branches: Array<string>): string {
    const last = branches.length - 1
    const head = branches
      .slice(0, last)
      .map((e, i) => `${this.condition(x, shape.tag, shape.cases[i].values)} ? ${e} : `)
    return `(${head.join('')}${branches[last]})`
  }

  /**
   * The value to spread when rebuilding a struct. Optional fields that are rebuilt are hidden from its type first, as
   * are those of an intersection member that is rebuilt whole: otherwise the result would be typed as possibly
   * keeping the old value.
   */
  private spread(shape: Extract<Shape, { kind: 'Struct' }>, x: string): string {
    const rebuilt = shape.fields.flatMap(field => {
      if (field.name == null) return [`keyof ${this.inText(field.node)}`]
      return field.optional && field.shape.kind !== 'Const' ? [JSON.stringify(field.name)] : []
    })
    return rebuilt.length === 0 ? x : `(${x} as Omit<typeof ${x}, ${rebuilt.join(' | ')}>)`
  }

  /**
   * Narrowing a property path such as `self.a.b` does not carry into closures, so hand the narrowed value to a
   * function parameter when the continuation needs it.
   */
  private narrowed(x: string, s: Scope, k: (x: string) => string | null): string | null {
    if (identifier.test(x)) return k(x)
    const v = this.local(s, 'x')
    const e = k(v)
    return e == null ? null : `(${v} => ${body(e)})(${x})`
  }

  /** A test for `x` being one of `kinds` at runtime, or with `negate` none of them. */
  private is(x: string, kinds: Array<RuntimeKind>, negate = false): string {
    const eq = negate ? '!==' : '==='
    const tests = kinds.map(kind => {
      if (kind === 'null' || kind === 'undefined') return `${x} ${eq} ${kind}`
      if (kind !== 'array') return `typeof ${x} ${eq} ${JSON.stringify(kind)}`
      // Array.isArray does not narrow readonly arrays; this is the same function, typed so that it does.
      this.out.addNamed(this.runtime('instances/Array'), 'isArray')
      return `${negate ? '!' : ''}isArray(${x})`
    })
    return negate ? tests.join(' && ') : tests.length === 1 ? tests[0] : `(${tests.join(' || ')})`
  }

  /**
   * A value that a test has found to be a member that stays as it is. Next to the hole itself (only with `lax`),
   * TypeScript narrows the hole as well, to `A & string` for one, which a literal type such as `'none'` does not
   * accept; so say what it is.
   */
  private same(shape: Extract<Shape, { kind: 'Choice' }>, x: string, type: () => string): string {
    return shape.rest.kind === 'Hole' ? `(${x} as ${type()})` : x
  }

  /**
   * An expression for each element of a tuple. From a rest element on they are counted from the end, and TypeScript
   * needs to be told their types again.
   */
  private elems(shape: Extract<Shape, { kind: 'Tuple' }>, x: string): Array<string> {
    const n = shape.elems.length
    const rest = shape.elems.findIndex(elem => elem.rest)
    return shape.elems.map((elem, i) => {
      if (rest < 0 || i < rest) return `${x}[${i}]`
      const from =
        i === rest
          ? `${x}.slice(${[rest, ...(i === n - 1 ? [] : [i + 1 - n])].join(', ')})`
          : `${x}[${x}.length - ${n - i}]`
      return `(${from} as ${this.inText(elem.node)})`
    })
  }

  // map ---------------------------------------------------------------------------------------------------------------

  /** An expression for `x` with `f` applied at every hole, or `null` when `x` would be returned unchanged. */
  private map(shape: Shape, x: string, s: Scope): string | null {
    switch (shape.kind) {
      case 'Const':
        return null

      case 'Hole':
        return `f(${x})`

      case 'Struct': {
        const parts: Array<string> = []
        for (const field of shape.fields) {
          if (field.name == null) {
            // Spread first: it may carry stale copies of the fields that follow.
            parts.unshift(`...${this.map(field.shape, x, s) ?? x}`)
            continue
          }
          const fx = access(x, field.name)
          const e = this.map(field.shape, fx, s)
          if (e == null) continue
          parts.push(
            field.optional ? `...(${fx} === undefined ? {} : { ${key(field.name)}: ${e} })` : `${key(field.name)}: ${e}`
          )
        }
        return parts.length === 0 ? null : `{ ...${this.spread(shape, x)}, ${parts.join(', ')} }`
      }

      case 'Tuple': {
        const xs = this.elems(shape, x)
        const elems = shape.elems.map((elem, i) => this.map(elem.shape, xs[i], s))
        if (elems.every(e => e == null)) return null
        const items = elems.map((e, i) => `${shape.elems[i].rest ? '...' : ''}${e ?? xs[i]}`)
        return `([${items.join(', ')}] satisfies ${this.outText(shape.node, s)})`
      }

      case 'Choice': {
        const rest = this.map(shape.rest, x, s)
        const branches = shape.cases.map(c => this.map(c.shape, x, s))
        if (rest == null && branches.every(e => e == null)) return null
        const same = this.same(shape, x, () => this.outText(shape.node, s))
        const head = shape.cases.map((c, i) => `${this.is(x, c.kinds)} ? ${branches[i] ?? unchanged(same, c.kinds)} : `)
        return `(${head.join('')}${rest ?? x})`
      }

      case 'Union': {
        const branches = shape.cases.map(c => this.map(c.shape, x, s))
        if (branches.every(e => e == null)) return null
        return this.chain(
          x,
          shape,
          branches.map(e => e ?? x)
        )
      }

      case 'App': {
        const fn = this.callee('Covariant', shape.target, shape.node, s)
        if (shape.arg.kind === 'Hole') return `${fn}(${x}, f)`
        const v = this.local(s, 'x')
        return `${fn}(${x}, ${v} => ${body(this.map(shape.arg, v, s) ?? v)})`
      }

      case 'Fn': {
        const r = this.local(s, 'r')
        const e = this.map(shape.ret, r, s) ?? r
        const params = shape.thunk ? '' : `...args: Parameters<${this.inText(shape.node)}>`
        const call = shape.thunk ? '()' : '(...args)'
        return this.narrowed(x, s, y => `(${params}) => { const ${r} = ${y}${call}; return ${e} }`)
      }
    }
  }

  // reduce ------------------------------------------------------------------------------------------------------------

  /** Statements that fold every hole in `x` into the accumulator variable `b`, left to right. */
  private reduce(shape: Shape, x: string, b: string, s: Scope): Array<string> {
    switch (shape.kind) {
      case 'Const':
        return []

      case 'Hole':
        return [`${b} = f(${b}, ${x})`]

      case 'Struct':
        return shape.fields.flatMap(field => {
          const fx = field.name == null ? x : access(x, field.name)
          const lines = this.reduce(field.shape, fx, b, s)
          return field.optional && lines.length > 0 ? [`if (${fx} !== undefined) {`, ...indent(lines), '}'] : lines
        })

      case 'Tuple': {
        const xs = this.elems(shape, x)
        return shape.elems.flatMap((elem, i) => this.reduce(elem.shape, xs[i], b, s))
      }

      case 'Choice': {
        let lines = this.reduce(shape.rest, x, b, s)
        for (const c of shape.cases.toReversed()) {
          const inner = this.reduce(c.shape, x, b, s)
          if (inner.length > 0) {
            const otherwise = lines.length === 0 ? ['}'] : ['} else {', ...indent(lines), '}']
            lines = [`if (${this.is(x, c.kinds)}) {`, ...indent(inner), ...otherwise]
          } else if (lines.length > 0) {
            lines = [`if (${this.is(x, c.kinds, true)}) {`, ...indent(lines), '}']
          }
        }
        return lines
      }

      case 'Union': {
        const cases = shape.cases.flatMap(c => {
          const lines = this.reduce(c.shape, x, b, s)
          if (lines.length === 0) return []
          return [...c.values.map(v => `  case ${v}:`), ...indent(lines, '    '), '    break']
        })
        return cases.length === 0 ? [] : [`switch (${access(x, shape.tag)}) {`, ...cases, '}']
      }

      case 'App': {
        const fn = this.callee('Foldable', shape.target, shape.node, s)
        if (shape.arg.kind === 'Hole') return [`${b} = ${fn}(${x}, ${b}, f)`]
        const b1 = this.local(s, 'b')
        const x1 = this.local(s, 'x')
        return [
          `${b} = ${fn}(${x}, ${b}, (${b1}, ${x1}) => {`,
          ...indent([...this.reduce(shape.arg, x1, b1, s), `return ${b1}`]),
          '})'
        ]
      }

      case 'Fn': {
        if (!shape.thunk) throw this.needsArguments('Foldable', shape.node, s)
        const r = this.local(s, 'r')
        const lines = this.reduce(shape.ret, r, b, s)
        return lines.length === 0 ? [] : ['{', ...indent([`const ${r} = ${x}()`, ...lines]), '}']
      }
    }
  }

  private needsArguments(cls: Class, node: Node, s: Scope): Unsupported {
    return new Unsupported(
      `${s.d.hole.getName()} occurs in the result of a function that takes parameters; ${cls} cannot be derived`,
      node
    )
  }

  // traverse ----------------------------------------------------------------------------------------------------------

  private of(type: string, x: string, s: Scope): string {
    return `F.of<${type}, ${s.R}, ${s.O}, ${s.E}>(${x})`
  }

  /** Combine effects left to right with `product`, then rebuild the value from their results. */
  private combine(effects: Array<string>, vars: Array<string>, type: string, build: string): string {
    let acc = effects[0]
    let pattern = vars[0]
    for (let i = 1; i < effects.length; i++) {
      acc = `F.product(${acc}, ${effects[i]})`
      pattern = `[${pattern}, ${vars[i]}]`
    }
    return `F.map(${acc}, (${pattern}): ${type} => ${body(build)})`
  }

  /**
   * An expression that runs `f` at every hole in `x` and rebuilds it inside the applicative, or `null` when `x` has
   * no holes.
   *
   * `Kind<F, ...>` is invariant in its last argument for an abstract `F`, so the expression's type must be exact:
   * `type` when given, otherwise the mapped type of the shape's own syntax node.
   */
  private traverse(shape: Shape, x: string, type: string | null, s: Scope): string | null {
    switch (shape.kind) {
      case 'Const':
        return null

      case 'Hole': {
        if (type == null) return `f(${x})`
        const v = this.local(s, 'v')
        return `F.map(f(${x}), (${v}): ${type} => ${v})`
      }

      case 'Struct': {
        const effects: Array<string> = []
        const vars: Array<string> = []
        const parts: Array<string> = []
        for (const field of shape.fields) {
          if (field.name == null) {
            const v = this.local(s, 'v')
            effects.push(this.traverse(field.shape, x, null, s) ?? this.of(this.outText(field.node, s), x, s))
            vars.push(v)
            // Spread first: it may carry stale copies of the fields that follow.
            parts.unshift(`...${v}`)
            continue
          }
          const fx = access(x, field.name)
          if (!field.optional) {
            const e = this.traverse(field.shape, fx, null, s)
            if (e == null) continue
            const v = this.local(s, 'v')
            effects.push(e)
            vars.push(v)
            parts.push(`${key(field.name)}: ${v}`)
            continue
          }
          const optional = orUndefined(this.outText(field.node, s))
          const e = this.narrowed(fx, s, y => this.traverse(field.shape, y, optional, s))
          if (e == null) continue
          const v = this.local(s, 'v')
          effects.push(`(${fx} === undefined ? ${this.of(optional, 'undefined', s)} : ${e})`)
          vars.push(v)
          parts.push(`...(${v} === undefined ? {} : { ${key(field.name)}: ${v} })`)
        }
        if (effects.length === 0) return null
        return this.combine(
          effects,
          vars,
          type ?? this.outText(shape.node, s),
          `{ ...${this.spread(shape, x)}, ${parts.join(', ')} }`
        )
      }

      case 'Tuple': {
        const effects: Array<string> = []
        const vars: Array<string> = []
        const xs = this.elems(shape, x)
        const elems = shape.elems.map((elem, i) => {
          const spread = elem.rest ? '...' : ''
          const e = this.traverse(elem.shape, xs[i], null, s)
          if (e == null) return spread + xs[i]
          const v = this.local(s, 'v')
          effects.push(e)
          vars.push(v)
          return spread + v
        })
        if (effects.length === 0) return null
        return this.combine(effects, vars, type ?? this.outText(shape.node, s), `[${elems.join(', ')}]`)
      }

      case 'Choice': {
        const wide = type ?? this.outText(shape.node, s)
        const rest = this.narrowed(x, s, y => this.traverse(shape.rest, y, wide, s))
        const branches = shape.cases.map(c =>
          c.shape.kind === 'Const' ? null : this.narrowed(x, s, y => this.traverse(c.shape, y, wide, s))
        )
        if (rest == null && branches.every(e => e == null)) return null
        const same = this.same(shape, x, () => wide)
        const head = shape.cases.map(
          (c, i) => `${this.is(x, c.kinds)} ? ${branches[i] ?? this.of(wide, unchanged(same, c.kinds), s)} : `
        )
        return `(${head.join('')}${rest ?? this.of(wide, x, s)})`
      }

      case 'Union': {
        const wide = type ?? this.outText(shape.node, s)
        const branches = shape.cases.map(c => this.narrowed(x, s, y => this.traverse(c.shape, y, wide, s)))
        if (branches.every(e => e == null)) return null
        return this.chain(
          x,
          shape,
          branches.map(e => e ?? this.of(wide, x, s))
        )
      }

      case 'App': {
        const fn = this.callee('Traversable', shape.target, shape.node, s)
        let e: string
        if (shape.arg.kind === 'Hole') {
          e = `${fn}(${x}, f)`
        } else {
          const v = this.local(s, 'x')
          e = `${fn}(${x}, ${v} => ${this.traverse(shape.arg, v, null, s) ?? this.of(this.outText(shape.node, s), v, s)})`
        }
        if (type == null) return e
        const v = this.local(s, 'v')
        return `F.map(${e}, (${v}): ${type} => ${v})`
      }

      case 'Fn': {
        if (!shape.thunk) throw this.needsArguments('Traversable', shape.node, s)
        const r = this.local(s, 'r')
        const e = this.traverse(shape.ret, r, null, s)
        if (e == null) return null
        // Run the function now, and hand back one that returns the traversed result.
        const v = this.local(s, 'v')
        return `(${r} => F.map(${e}, (${v}): ${type ?? `(${this.outText(shape.node, s)})`} => () => ${v}))(${x}())`
      }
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

  /** Add an instance to the exported object `<stem>Instances`, and return an expression for it. */
  instanceOf(cls: Class, d: Derivation, stem: string): string {
    const name = `${stem}Instances.${cls}`
    if (this.done.has(`${cls}Instance:${d.name}`)) return name
    this.done.add(`${cls}Instance:${d.name}`)

    const lambda = this.typeLambda(d, stem)
    const fn = this.ensureFunction(cls, d)
    this.out.addNamed(this.runtime(`typeclass/${cls}`), 'make', `make${cls}`)
    this.member(`${stem}Instances`, d.decl, `${cls}: make${cls}<${lambda}>(${fn})`)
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
    const covariant = this.instanceOf('Covariant', d, name)
    for (const cls of ['Foldable', 'Traversable'] as const) {
      // Generate into a scratch emitter first: a function-typed field rules these two out, and that is not an error.
      const trial = new Emitter(this.analyzer, this.options)
      for (const sourceFile of this.virtual) trial.virtual.add(sourceFile)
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
