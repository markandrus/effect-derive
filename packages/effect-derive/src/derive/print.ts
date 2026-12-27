import { type EnumDeclaration, type Node, SyntaxKind } from 'ts-morph'
import { DeriveError, holeName, origins, Unsupported } from './analyze.ts'
import type { Derivation, RuntimeKind, Shape, Target } from './Shape.ts'

/** The functions that are generated for a type and one of its type parameters, and the class each is a method of. */
export const classOf = {
  map: 'Covariant',
  contramap: 'Contravariant',
  imap: 'Invariant',
  reduce: 'Foldable',
  reduceRightLazy: 'Foldable',
  traverse: 'Traversable'
} as const

export type Method = keyof typeof classOf
export type Class = (typeof classOf)[Method]

export const methods = Object.keys(classOf) as Array<Method>

/**
 * Where the hole occurs in a type, as two bits: in positions that produce it, and in positions that consume it. A
 * function parameter turns one into the other.
 */
export type Variance = number
export const produced: Variance = 1
export const consumed: Variance = 2

export function flip(v: Variance): Variance {
  return ((v & produced) << 1) | ((v & consumed) >> 1)
}

/**
 * Which way a value is converted: `to` from the type as written to the type with the hole replaced, with the
 * function from the hole, and `from` the other way, with the function into the hole.
 */
type Dir = 'to' | 'from'

function opposite(dir: Dir): Dir {
  return dir === 'to' ? 'from' : 'to'
}

/** The hole is where the function that the class at hand has cannot convert it. */
export class Mismatch extends DeriveError {
  readonly at: Node

  constructor(reason: string, at: Node) {
    super(reason, at)
    this.at = at
  }
}

/** What stands behind a referenced type. */
export type Resolved =
  /** An instance object, and whether it is one of the built-in ones. `expr` imports it and returns an expression. */
  | { kind: 'instance'; builtin: string | undefined; expr: () => string }
  /** One of the user's own types, to be derived as a private function. */
  | { kind: 'local'; d: Derivation }
  /** Nothing; `error` says how to supply an instance. */
  | { kind: 'unknown'; error: DeriveError }

/** What a {@link Printer} asks of the emitter while it writes one function. */
export interface Context {
  /** The name of the function, for example `mapList`. */
  readonly name: string
  readonly d: Derivation
  /** A type parameter name that the type's own parameters, and earlier calls, do not use. */
  typeParam(base: string): string
  /** A name for a local variable that nothing else in this function uses. */
  local(base: string): string
  /** The type parameters of the type as the function declares them, with their constraints: `K extends string, A`. */
  readonly declared: string
  /** A name for a constant inside the function that nothing at the top level of the generated file has. */
  reserve(base: string, inUse: ReadonlyArray<string>): string
  /** Import an enum as a value, so that the code can compare with its members. */
  importEnum(decl: EnumDeclaration): void
  /** The type at `node` as written. Whatever it names is imported. */
  inText(node: Node): string
  /** The type at `node` with the type parameter the function is over replaced by `replacement`. */
  outText(node: Node, replacement: string): string
  resolve(cls: Class, target: Target, node: Node): Resolved
  /** Where the hole occurs in a shape. */
  variance(shape: Shape): Variance
  /** How a referenced type varies in the parameter that carries the hole, or 0 when it does not say. */
  through(target: Target): Variance
  /** Generate the function of another type, unless it exists already, and return its name. */
  ensure(method: Method, d: Derivation): string
  import(module: string, name: string, typeOnly?: boolean): void
  /** The module specifier of a module of this package's runtime, for example of `typeclass/Applicative`. */
  runtime(module: string): string
}

const identifier = /^[A-Za-z_$][\w$]*$/

function access(x: string, name: string): string {
  return identifier.test(name) ? `${x}.${name}` : `${x}[${JSON.stringify(name)}]`
}

/** A property name in an object literal. Written plainly, `__proto__` would set the prototype. */
function key(name: string): string {
  if (name === '__proto__') return '["__proto__"]'
  return identifier.test(name) ? name : JSON.stringify(name)
}

function body(expr: string): string {
  return expr.startsWith('{') ? `(${expr})` : expr
}

/** The value of a function without parameters, given an expression for the function. */
function force(fn: string): string {
  return fn.startsWith('() => ') ? fn.slice('() => '.length) : `${fn}()`
}

/** A function without parameters that returns `expr`. */
function thunk(expr: string): string {
  const called = /^([A-Za-z_$][\w$]*)\(\)$/.exec(expr)
  return called == null ? `() => ${body(expr)}` : called[1]
}

/** The shape is converted by an expression that mentions the value once, so the value need not have a name. */
function once(shape: Shape): boolean {
  return shape.kind === 'Const' || shape.kind === 'Hole' || shape.kind === 'App'
}

/** Names that a generated function uses itself, which a parameter of a function field may therefore not have. */
const reserved = new Set(['self', 'f', 'to', 'from', 'b', 'F', 'go', 'args'])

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

/**
 * End the statements of a `reduce` by returning the accumulator `b`: the value that the last of them assigns to it,
 * when it is an assignment.
 */
function returning(lines: Array<string>, b: string): Array<string> {
  const last = lines.findLastIndex(line => !/^[\s})]/.test(line))
  if (last < 0 || !lines[last].startsWith(`${b} = `)) return [...lines, `return ${b}`]
  return [...lines.slice(0, last), `return ${lines[last].slice(b.length + 3)}`, ...lines.slice(last + 1)]
}

const arrays = ['Array', 'ReadonlyArray']

/**
 * Writes one function of one type, as a fold over its {@link Shape}: `map`, `contramap`, `imap`, `reduceRightLazy` and
 * `traverse` as one expression, `reduce` as statements that update an accumulator.
 */
export class Printer {
  private readonly ctx: Context
  /** The output type parameter, and the applicative's parameters in `traverse`. */
  private readonly B: string
  private readonly R: string
  private readonly O: string
  private readonly E: string
  private readonly F: string
  /**
   * The `traverse` of each built-in instance that the function uses, by the expression for the instance: a constant
   * declared once, outside the function `go` that calls it at every node.
   */
  private readonly hoisted = new Map<string, string>()
  /** The functions that convert the hole, by direction: `map` has one, `contramap` the other and `imap` both. */
  private fns: { to?: string; from?: string } = {}
  private readonly used = new Set<Dir>()
  /** Property paths that a test around the code being written has narrowed, which a closure does not see. */
  private readonly tested: Array<string> = []
  /** Parameters of the function fields being written, innermost last. */
  private readonly scope: Array<string> = []
  /** Function expressions written so far, which need parentheses as a branch of a conditional. */
  private readonly arrows = new Set<string>()

  constructor(ctx: Context) {
    this.ctx = ctx
    this.B = ctx.typeParam('B')
    this.R = ctx.typeParam('R')
    this.O = ctx.typeParam('O')
    this.E = ctx.typeParam('E')
    this.F = ctx.typeParam('F')
  }

  /** The type at `node` after mapping: the hole replaced by the output type parameter. */
  private outText(node: Node): string {
    return this.ctx.outText(node, this.B)
  }

  /** The input type, the output type and the type parameter the function is over. */
  private types(): { params: string; A: string; input: string; output: string } {
    const { d } = this.ctx
    return {
      params: this.ctx.declared,
      A: d.params[d.holeIndex],
      input: `${d.typeName}<${d.params.join(', ')}>`,
      output: `${d.typeName}<${d.params.map((p, i) => (i === d.holeIndex ? this.B : p)).join(', ')}>`
    }
  }

  private kind(target: string): string {
    return `Kind<${this.F}, ${this.R}, ${this.O}, ${this.E}, ${target}>`
  }

  emit(method: Method): string {
    const { ctx, B } = this
    const { params, A, input, output } = this.types()
    const convert = (...fns: Array<[Dir, string, string]>): string => {
      this.fns = Object.fromEntries(fns)
      const lines = this.root(ctx.d.shape, shape => [`return ${this.convert(shape, 'self', 'to') ?? 'self'}`])
      // A parameter that is not used gets an underscore, for projects that compile with noUnusedParameters.
      const args = fns.map(
        ([dir, name, type]) => `${fns.length === 1 || this.used.has(dir) ? '' : '_'}${name}: ${type}`
      )
      return [
        `function ${ctx.name}<${params}, ${B}>(self: ${input}, ${args.join(', ')}): ${output} {`,
        ...indent(lines),
        '}'
      ].join('\n')
    }

    switch (method) {
      case 'map':
        return convert(['to', 'f', `(a: ${A}) => ${B}`])
      case 'contramap':
        return convert(['from', 'f', `(b: ${B}) => ${A}`])
      case 'imap':
        return convert(['to', 'to', `(a: ${A}) => ${B}`], ['from', 'from', `(b: ${B}) => ${A}`])
      case 'reduce': {
        const lines = this.root(ctx.d.shape, shape => returning(this.reduce(shape, 'self', 'b'), 'b'))
        return [
          `function ${ctx.name}<${params}, ${B}>(self: ${input}, b: ${B}, f: (b: ${B}, a: ${A}) => ${B}): ${B} {`,
          ...indent(lines),
          '}'
        ].join('\n')
      }
      case 'reduceRightLazy': {
        const lines = this.root(ctx.d.shape, shape => this.steps(shape))
        return [
          `function ${ctx.name}<${params}, ${B}>(self: ${input}, b: () => ${B}, f: (b: () => ${B}, a: ${A}) => ${B}): ${B} {`,
          ...indent(lines),
          '}'
        ].join('\n')
      }
      case 'traverse': {
        ctx.import(ctx.runtime('typeclass/Applicative'), 'Applicative', true)
        ctx.import('effect/HKT', 'Kind', true)
        ctx.import('effect/HKT', 'TypeLambda', true)
        const lines = this.root(ctx.d.shape, shape => [
          `return ${this.traverse(shape, 'self', output) ?? this.of(output, 'self')}`
        ])
        return [
          `function ${ctx.name}<${this.F} extends TypeLambda>(F: Applicative<${this.F}>) {`,
          ...[...this.hoisted].map(([instance, name]) => `  const ${name} = ${instance}.traverse(F)`),
          `  return function go<${params}, ${B}, ${this.R}, ${this.O}, ${this.E}>(self: ${input}, f: (a: ${A}) => ${this.kind(B)}): ${this.kind(output)} {`,
          ...indent(lines, '    '),
          '  }',
          '}'
        ].join('\n')
      }
    }
  }

  /** Whether `target` is an array that nothing but the built-in instance stands behind, so that it can be looped over. */
  private isArray(cls: Class, target: Target, node: Node): boolean {
    const resolved = this.ctx.resolve(cls, target, node)
    return resolved.kind === 'instance' && resolved.builtin != null && arrays.includes(resolved.builtin)
  }

  /** An expression for the function of `target` that does what `method` does. */
  private callee(method: Method, target: Target, node: Node): string {
    const resolved = this.ctx.resolve(classOf[method], target, node)
    switch (resolved.kind) {
      case 'instance': {
        const instance = resolved.expr()
        if (method !== 'traverse') return `${instance}.${method}`
        // An instance for a key type that is a type parameter can only be written where that parameter is in scope.
        const generic = this.ctx.d.params.some(param => new RegExp(`\\b${param}\\b`).test(instance))
        if (resolved.builtin == null || generic) return `${instance}.traverse(F)`
        const name =
          this.hoisted.get(instance) ?? this.ctx.reserve(`traverse${resolved.builtin}`, [...this.hoisted.values()])
        this.hoisted.set(instance, name)
        return name
      }
      case 'local': {
        const name = this.ctx.ensure(method, resolved.d)
        // Inside the function `go` that `traverse` returns, that is how it calls itself.
        if (method === 'traverse') return resolved.d === this.ctx.d ? 'go' : `${name}(F)`
        return name
      }
      case 'unknown':
        throw resolved.error
    }
  }

  /** A function body: a `switch` when the type is a union at the top, and otherwise the statements for the type. */
  private root(shape: Shape, statements: (shape: Shape) => Array<string>): Array<string> {
    if (shape.kind !== 'Union') return statements(shape)
    return [
      `switch (${access('self', shape.tag)}) {`,
      ...shape.cases.flatMap(c => {
        const labels = this.labels(shape, c.values)
        const lines = indent(statements(c.shape), '    ')
        // Constants of one member are kept out of the scope that the members share.
        if (!lines.some(line => line.startsWith('    const '))) return [...labels, ...lines]
        return [...labels.slice(0, -1), `${labels[labels.length - 1]} {`, ...lines, '  }']
      }),
      '}'
    ]
  }

  /** The `case` labels of one member of a union, or `default` for the member that is whatever the others are not. */
  private labels(shape: Extract<Shape, { kind: 'Union' }>, values: Array<string>): Array<string> {
    for (const decl of shape.enums) this.ctx.importEnum(decl)
    return values.length === 0 ? ['  default:'] : values.map(v => `  case ${v}:`)
  }

  private condition(x: string, tag: string, values: Array<string>): string {
    const tests = values.map(v => `${access(x, tag)} === ${v}`)
    return tests.length === 1 ? tests[0] : `(${tests.join(' || ')})`
  }

  private chain(x: string, shape: Extract<Shape, { kind: 'Union' }>, branches: Array<string>): string {
    for (const decl of shape.enums) this.ctx.importEnum(decl)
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
  private spread(
    shape: Extract<Shape, { kind: 'Struct' }>,
    x: string,
    type = (node: Node) => this.ctx.inText(node)
  ): string {
    const rebuilt = shape.fields.flatMap(field => {
      if (field.name == null) return [`keyof ${type(field.node)}`]
      return field.optional && field.shape.kind !== 'Const' ? [JSON.stringify(field.name)] : []
    })
    return rebuilt.length === 0 ? x : `(${x} as Omit<typeof ${x}, ${rebuilt.join(' | ')}>)`
  }

  /**
   * Narrowing a property path such as `self.a.b` does not carry into closures, so hand the narrowed value to a
   * function parameter when the continuation needs it.
   */
  private narrowed(x: string, k: (x: string) => string | null): string | null {
    if (identifier.test(x)) return k(x)
    const v = this.ctx.local('x')
    const e = k(v)
    if (e == null) return null
    return e.includes('=>') ? `(${v} => ${body(e)})(${x})` : e.replace(new RegExp(`\\b${v}\\b`, 'g'), x)
  }

  /** A test for `x` being one of `kinds` at runtime, or with `negate` none of them. */
  private is(x: string, kinds: Array<RuntimeKind>, negate = false): string {
    const eq = negate ? '!==' : '==='
    const tests = kinds.map(kind => {
      if (kind === 'null' || kind === 'undefined') return `${x} ${eq} ${kind}`
      if (kind !== 'array') return `typeof ${x} ${eq} ${JSON.stringify(kind)}`
      // Array.isArray does not narrow readonly arrays; this is the same function, typed so that it does.
      this.ctx.import(this.ctx.runtime('instances/Array'), 'isArray')
      return `${negate ? '!' : ''}isArray(${x})`
    })
    return negate ? tests.join(' && ') : tests.length === 1 ? tests[0] : `(${tests.join(' || ')})`
  }

  /**
   * A value that a test has found to be a member that stays as it is. Next to the hole itself (only with `allowUnlawful`),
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
  private elems(
    shape: Extract<Shape, { kind: 'Tuple' }>,
    x: string,
    type = (node: Node) => this.ctx.inText(node)
  ): Array<string> {
    const n = shape.elems.length
    const rest = shape.elems.findIndex(elem => elem.rest)
    return shape.elems.map((elem, i) => {
      if (rest < 0 || i < rest) return `${x}[${i}]`
      const from =
        i === rest
          ? `${x}.slice(${[rest, ...(i === n - 1 ? [] : [i + 1 - n])].join(', ')})`
          : `${x}[${x}.length - ${n - i}]`
      return `(${from} as ${type(elem.node)})`
    })
  }

  // map, contramap and imap -------------------------------------------------------------------------------------------

  /** The type at `node` that a conversion in direction `dir` ends at, or the one it starts from. */
  private side(node: Node, dir: Dir, end: boolean): string {
    return (dir === 'to') === end ? this.outText(node) : this.ctx.inText(node)
  }

  /** The function that converts the hole in direction `dir`. The class at hand may not have it. */
  private fn(dir: Dir, hole: Node): string {
    const name = this.fns[dir]
    if (name != null) {
      this.used.add(dir)
      return name
    }
    const { d } = this.ctx
    const [position, missing, other] =
      dir === 'to'
        ? ['a covariant position', 'Contravariant', 'Covariant']
        : ['a contravariant position (a function parameter, or a type that consumes it)', 'Covariant', 'Contravariant']
    const where = `${holeName(d.hole)} occurs in ${position}`
    if (origins.has(hole.getSourceFile())) throw new Mismatch(`${where}; such a type has no base functor`, hole)
    const field = hole.getFirstAncestorByKind(SyntaxKind.PropertySignature)
    const instead = this.ctx.variance(d.shape) === (produced | consumed) ? 'Invariant' : other
    throw new Mismatch(
      `${field == null ? '' : `Field "${field.getName()}": `}${where}, so ${d.typeName} has no ${missing} instance over it; derive ${instead} instead`,
      hole
    )
  }

  /** Whether the functions at hand convert every hole of `shape` in direction `dir`. */
  private can(shape: Shape, dir: Dir): boolean {
    const v = this.ctx.variance(shape)
    const needs = dir === 'to' ? v : flip(v)
    return ((needs & produced) === 0 || this.fns.to != null) && ((needs & consumed) === 0 || this.fns.from != null)
  }

  /** While `x` is narrowed by a test, write what the test guards. Closures written meanwhile do not rely on it. */
  private testing<T>(x: string, guarded: () => T): T {
    if (identifier.test(x)) return guarded()
    this.tested.push(x)
    try {
      return guarded()
    } finally {
      this.tested.pop()
    }
  }

  /** A function expression that calls `x`. Where a test has narrowed `x`, it is handed to a parameter first. */
  private closure(x: string, write: (x: string) => string): string {
    if (!this.tested.some(path => x.includes(path))) return write(x)
    const v = this.ctx.local('x')
    return `(${v} => ${write(v)})(${x})`
  }

  /** The name of a parameter of a function field: its own, unless something else in reach has that name. */
  private param(name: string): string {
    const free = !reserved.has(name) && !this.scope.includes(name) && !/\d$/.test(name)
    return free && this.ctx.reserve(name, []) === name ? name : this.ctx.local(name.replace(/\d+$/, '') || 'x')
  }

  private branch(expr: string): string {
    return this.arrows.has(expr) ? `(${expr})` : expr
  }

  /**
   * An expression for `x` with every hole converted, or `null` when `x` would be returned unchanged. In direction
   * `to`, `x` is of the type as written and the result has the hole replaced; `from` is the other way around. The
   * parameters of a function are converted in the opposite direction to the function itself.
   */
  private convert(shape: Shape, x: string, dir: Dir): string | null {
    switch (shape.kind) {
      case 'Const':
        return null

      case 'Hole':
        return `${this.fn(dir, shape.node)}(${x})`

      case 'Struct': {
        const parts: Array<string> = []
        for (const field of shape.fields) {
          if (field.name == null) {
            parts.push(`...${this.convert(field.shape, x, dir) ?? x}`)
            continue
          }
          const fx = access(x, field.name)
          if (!field.optional) {
            const e = this.convert(field.shape, fx, dir)
            if (e != null) parts.push(`${key(field.name)}: ${e}`)
            continue
          }
          const e = this.testing(fx, () => this.convert(field.shape, fx, dir))
          if (e != null) parts.push(`...(${fx} === undefined ? {} : { ${key(field.name)}: ${e} })`)
        }
        if (parts.length === 0) return null
        return `{ ...${this.spread(shape, x, node => this.side(node, dir, false))}, ${parts.join(', ')} }`
      }

      case 'Tuple': {
        const xs = this.elems(shape, x, node => this.side(node, dir, false))
        const elems = shape.elems.map((elem, i) => this.convert(elem.shape, xs[i], dir))
        if (elems.every(e => e == null)) return null
        const items = elems.map((e, i) => `${shape.elems[i].rest ? '...' : ''}${e ?? xs[i]}`)
        return `([${items.join(', ')}] satisfies ${this.side(shape.node, dir, true)})`
      }

      case 'Choice': {
        const [rest, ...branches] = this.testing(x, () =>
          [shape.rest, ...shape.cases.map(c => c.shape)].map(inner => this.convert(inner, x, dir))
        )
        if (rest == null && branches.every(e => e == null)) return null
        const same = this.same(shape, x, () => this.side(shape.node, dir, true))
        const head = shape.cases.map(
          (c, i) => `${this.is(x, c.kinds)} ? ${this.branch(branches[i] ?? unchanged(same, c.kinds))} : `
        )
        return `(${head.join('')}${this.branch(rest ?? x)})`
      }

      case 'Union': {
        const branches = this.testing(x, () => shape.cases.map(c => this.convert(c.shape, x, dir)))
        if (branches.every(e => e == null)) return null
        return this.chain(
          x,
          shape,
          branches.map(e => this.branch(e ?? x))
        )
      }

      case 'App': {
        const { target, node, arg } = shape
        switch (this.through(shape, dir)) {
          case produced:
            // Never `f` itself: `Array.prototype.map` would hand it the index too.
            if (this.isArray('Covariant', target, node)) return `${x}.map(${this.mapper(arg, dir, true)})`
            return `${this.callee('map', target, node)}(${x}, ${this.mapper(arg, dir)})`
          case consumed:
            return `${this.callee('contramap', target, node)}(${x}, ${this.mapper(arg, opposite(dir))})`
          default:
            return `${this.callee('imap', target, node)}(${x}, ${this.mapper(arg, dir)}, ${this.mapper(arg, opposite(dir))})`
        }
      }

      case 'Fn':
        return this.closure(x, y => {
          if (shape.params == null) {
            return this.returns(shape, `${y}(...args)`, dir, `...args: Parameters<${this.ctx.inText(shape.node)}>`)
          }
          const names = shape.params.map(param => this.param(param.name))
          this.scope.push(...names)
          const params = shape.params.map(({ node, type }, i) => {
            const mark = `${node.isRestParameter() ? '...' : ''}${names[i]}${node.hasQuestionToken() ? '?' : ''}`
            return `${mark}: ${this.side(type, dir, true)}`
          })
          const args = shape.params.map(({ node, shape: inner }, i) => {
            const arg = this.convert(inner, names[i], opposite(dir)) ?? names[i]
            return node.isRestParameter() ? `...${arg}` : arg
          })
          const fn = this.returns(shape, `${y}(${args.join(', ')})`, dir, params.join(', '))
          this.scope.length -= names.length
          return fn
        })
    }
  }

  /** The new function for a function field, given the call of the old one. */
  private returns(shape: Extract<Shape, { kind: 'Fn' }>, call: string, dir: Dir, params: string): string {
    const r = once(shape.ret) ? call : this.ctx.local('r')
    const e = this.convert(shape.ret, r, dir) ?? r
    const fn = `(${params}) => ${r === call ? body(e) : `{ const ${r} = ${call}; return ${e} }`}`
    this.arrows.add(fn)
    return fn
  }

  /**
   * How to go through a referenced type: with its `map` when it produces what it is applied to, its `contramap` when
   * it consumes it, and its `imap` when it does both. For a type that does neither, or says nothing, it is whichever
   * the functions at hand allow.
   */
  private through(shape: Extract<Shape, { kind: 'App' }>, dir: Dir): Variance {
    const v = this.ctx.through(shape.target)
    if (v !== 0) return v
    if (this.can(shape.arg, dir)) return produced
    return this.can(shape.arg, opposite(dir)) ? consumed : produced | consumed
  }

  /**
   * The function to hand to another type's `map`, `contramap` or `imap`: the one at hand itself, unless it has to
   * be `wrapped`, or one that converts what that type is applied to.
   */
  private mapper(arg: Shape, dir: Dir, wrapped = false): string {
    if (arg.kind === 'Hole') {
      const fn = this.fn(dir, arg.node)
      return wrapped ? `a => ${fn}(a)` : fn
    }
    const v = this.ctx.local('x')
    return `${v} => ${body(this.convert(arg, v, dir) ?? v)}`
  }

  // reduce ------------------------------------------------------------------------------------------------------------

  /** Statements that fold every hole in `x` into the accumulator variable `b`, left to right. */
  private reduce(shape: Shape, x: string, b: string): Array<string> {
    switch (shape.kind) {
      case 'Const':
        return []

      case 'Hole':
        return [`${b} = f(${b}, ${x})`]

      case 'Struct':
        return shape.fields.flatMap(field => {
          const fx = field.name == null ? x : access(x, field.name)
          const lines = this.reduce(field.shape, fx, b)
          return field.optional && lines.length > 0 ? [`if (${fx} !== undefined) {`, ...indent(lines), '}'] : lines
        })

      case 'Tuple': {
        const xs = this.elems(shape, x)
        return shape.elems.flatMap((elem, i) => this.reduce(elem.shape, xs[i], b))
      }

      case 'Choice': {
        let lines = this.reduce(shape.rest, x, b)
        for (const c of shape.cases.toReversed()) {
          const inner = this.reduce(c.shape, x, b)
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
          const lines = this.reduce(c.shape, x, b)
          if (lines.length === 0) return []
          return [...this.labels(shape, c.values), ...indent(lines, '    '), '    break']
        })
        return cases.length === 0 ? [] : [`switch (${access(x, shape.tag)}) {`, ...cases, '}']
      }

      case 'App': {
        if (this.isArray('Foldable', shape.target, shape.node)) {
          const v = shape.arg.kind === 'Hole' ? 'a' : this.ctx.local('x')
          const lines = this.reduce(shape.arg, v, b)
          if (lines.length === 1) return [`for (const ${v} of ${x}) ${lines[0]}`]
          return lines.length === 0 ? [] : [`for (const ${v} of ${x}) {`, ...indent(lines), '}']
        }
        const fn = this.callee('reduce', shape.target, shape.node)
        const [first, ...rest] = this.reducer(shape.arg)
        return [`${b} = ${fn}(${x}, ${b}, ${first}`, ...rest].map((line, i, all) =>
          i === all.length - 1 ? `${line})` : line
        )
      }

      case 'Fn': {
        if (!shape.thunk) throw this.needsArguments('Foldable', shape)
        const r = this.ctx.local('r')
        const lines = this.reduce(shape.ret, r, b)
        return lines.length === 0 ? [] : ['{', ...indent([`const ${r} = ${x}()`, ...lines]), '}']
      }
    }
  }

  /** The function to hand to another type's `reduce`, as lines: `f` itself, or one that folds what it is applied to. */
  private reducer(arg: Shape): Array<string> {
    if (arg.kind === 'Hole') return ['f']
    const b1 = this.ctx.local('b')
    const x1 = this.ctx.local('x')
    const lines = returning(this.reduce(arg, x1, b1), b1)
    if (lines.length === 1) return [`(${b1}, ${x1}) => ${lines[0].slice('return '.length)}`]
    return [`(${b1}, ${x1}) => {`, ...indent(lines), '}']
  }

  private needsArguments(cls: Class, shape: Extract<Shape, { kind: 'Fn' }>): Unsupported {
    const hole = holeName(this.ctx.d.hole)
    const where = shape.params?.some(param => param.shape.kind !== 'Const')
      ? 'a function parameter (a contravariant position)'
      : 'the result of a function that takes parameters'
    return new Unsupported(`${hole} occurs in ${where}; ${cls} cannot be derived`, shape.node)
  }

  // reduceRightLazy -----------------------------------------------------------------------------------------------

  /**
   * `rest` is written out where it is used. One that is not a name, and is used more than once, is given a name
   * first, so that the generated code does not double with every optional field.
   */
  private shared(rest: string, write: (rest: string) => string | null): string | null {
    if (identifier.test(rest)) return write(rest)
    const k = this.ctx.local('rest')
    const e = write(k)
    if (e == null) return null
    const uses = e.split(new RegExp(`\\b${k}\\b`))
    if (uses.length === 1) return e
    if (uses.length > 2) return `(${k} => ${e})(${rest})`
    const called = uses[1].startsWith('()')
    return `${uses[0]}${called ? force(rest) : rest}${called ? uses[1].slice(2) : uses[1]}`
  }

  /** The fields of an object, or the elements of a tuple, each as a fold that is given what folds those after it. */
  private parts(
    shape: Extract<Shape, { kind: 'Struct' | 'Tuple' }>,
    x: string
  ): Array<(rest: string) => string | null> {
    if (shape.kind === 'Tuple') {
      const xs = this.elems(shape, x)
      return shape.elems.map((elem, i) => (rest: string) => this.right(elem.shape, xs[i], rest))
    }
    return shape.fields.map(field => (rest: string) => {
      const fx = field.name == null ? x : access(x, field.name)
      if (!field.optional) return this.right(field.shape, fx, rest)
      return this.shared(rest, k => {
        const e = this.narrowed(fx, y => this.right(field.shape, y, k))
        return e == null ? null : `(${fx} === undefined ? ${force(k)} : ${e})`
      })
    })
  }

  /** Fold one part after the other, each with the fold of those after it as its `rest`. */
  private sequence(parts: Array<(rest: string) => string | null>, rest: string): string | null {
    let e: string | null = null
    for (const part of parts.toReversed()) e = part(e == null ? rest : thunk(e)) ?? e
    return e
  }

  /**
   * The body of `reduceRightLazy`, for the type or for one member of its union. An object with a few fields is one
   * nested expression, `f(() => f(b, y), x)`. With more of them, or where one may be absent and so needs what
   * follows it twice, the folds get names instead, last field first.
   */
  private steps(shape: Shape): Array<string> {
    if (shape.kind !== 'Struct' && shape.kind !== 'Tuple') return [`return ${this.right(shape, 'self', 'b') ?? 'b()'}`]
    const inner = shape.kind === 'Struct' ? shape.fields : shape.elems.filter(elem => elem.shape.kind !== 'Const')
    // The last one is followed by `b`, which has a name already.
    const twice = inner
      .slice(0, -1)
      .some(
        part => ('optional' in part && part.optional) || part.shape.kind === 'Choice' || part.shape.kind === 'Union'
      )
    if (inner.length <= 3 && !twice) return [`return ${this.sequence(this.parts(shape, 'self'), 'b') ?? 'b()'}`]

    const lines: Array<string> = []
    let rest = 'b'
    let e: string | null = null
    for (const part of this.parts(shape, 'self').toReversed()) {
      if (e != null) {
        rest = this.ctx.local('rest')
        lines.push(`const ${rest} = () => ${body(e)}`)
      }
      e = part(rest)
    }
    return [...lines, `return ${e ?? force(rest)}`]
  }

  /**
   * An expression for the lazy right fold of the holes in `x`, or `null` when it has none. `rest` is an expression
   * for the function that folds what comes after `x`; nothing after a hole is looked at until `f` calls it.
   */
  private right(shape: Shape, x: string, rest: string): string | null {
    switch (shape.kind) {
      case 'Const':
        return null

      case 'Hole':
        return `f(${rest}, ${x})`

      case 'Struct':
      case 'Tuple':
        return this.sequence(this.parts(shape, x), rest)

      case 'Choice':
        return this.shared(rest, k => {
          const [last, ...branches] = [shape.rest, ...shape.cases.map(c => c.shape)].map(inner =>
            this.narrowed(x, y => this.right(inner, y, k))
          )
          if (last == null && branches.every(e => e == null)) return null
          const head = shape.cases.map((c, i) => `${this.is(x, c.kinds)} ? ${branches[i] ?? force(k)} : `)
          return `(${head.join('')}${last ?? force(k)})`
        })

      case 'Union':
        return this.shared(rest, k => {
          const branches = shape.cases.map(c => this.narrowed(x, y => this.right(c.shape, y, k)))
          if (branches.every(e => e == null)) return null
          return this.chain(
            x,
            shape,
            branches.map(e => e ?? force(k))
          )
        })

      case 'App': {
        const fn = this.callee('reduceRightLazy', shape.target, shape.node)
        if (shape.arg.kind === 'Hole') return `${fn}(${x}, ${rest}, f)`
        const k = this.ctx.local('rest')
        const v = this.ctx.local('x')
        return `${fn}(${x}, ${rest}, (${k}, ${v}) => ${this.right(shape.arg, v, k) ?? force(k)})`
      }

      case 'Fn': {
        if (!shape.thunk) throw this.needsArguments('Foldable', shape)
        if (once(shape.ret)) return this.right(shape.ret, `${x}()`, rest)
        const r = this.ctx.local('r')
        const e = this.right(shape.ret, r, rest)
        return e == null ? null : `(${r} => ${e})(${x}())`
      }
    }
  }

  // traverse ----------------------------------------------------------------------------------------------------------

  private of(type: string, x: string): string {
    return `F.of<${type}, ${this.R}, ${this.O}, ${this.E}>(${x})`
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
   * `type` when given, otherwise the mapped type of the shape's own syntax node. Where an expression is of a
   * narrower type than asked for, such as one member of a union, it is cast: every applicative is covariant.
   */
  private traverse(shape: Shape, x: string, type: string | null): string | null {
    switch (shape.kind) {
      case 'Const':
        return null

      case 'Hole':
        return type == null ? `f(${x})` : `(f(${x}) as ${this.kind(type)})`

      case 'Struct': {
        const effects: Array<string> = []
        const vars: Array<string> = []
        const parts: Array<string> = []
        for (const field of shape.fields) {
          if (field.name == null) {
            const v = this.ctx.local('v')
            effects.push(this.traverse(field.shape, x, null) ?? this.of(this.outText(field.node), x))
            vars.push(v)
            parts.push(`...${v}`)
            continue
          }
          const fx = access(x, field.name)
          if (!field.optional) {
            const e = this.traverse(field.shape, fx, null)
            if (e == null) continue
            const v = this.ctx.local('v')
            effects.push(e)
            vars.push(v)
            parts.push(`${key(field.name)}: ${v}`)
            continue
          }
          const optional = orUndefined(this.outText(field.node))
          const e = this.narrowed(fx, y => this.traverse(field.shape, y, optional))
          if (e == null) continue
          const v = this.ctx.local('v')
          effects.push(`(${fx} === undefined ? ${this.of(optional, 'undefined')} : ${e})`)
          vars.push(v)
          // Whether the property is there is decided on the input, as in `map`, not on what `f` returned.
          parts.push(`...(${fx} === undefined ? {} : { ${key(field.name)}: ${v} })`)
        }
        if (effects.length === 0) return null
        return this.combine(
          effects,
          vars,
          type ?? this.outText(shape.node),
          `{ ...${this.spread(shape, x)}, ${parts.join(', ')} }`
        )
      }

      case 'Tuple': {
        const effects: Array<string> = []
        const vars: Array<string> = []
        const xs = this.elems(shape, x)
        const elems = shape.elems.map((elem, i) => {
          const spread = elem.rest ? '...' : ''
          const e = this.traverse(elem.shape, xs[i], null)
          if (e == null) return spread + xs[i]
          const v = this.ctx.local('v')
          effects.push(e)
          vars.push(v)
          return spread + v
        })
        if (effects.length === 0) return null
        return this.combine(effects, vars, type ?? this.outText(shape.node), `[${elems.join(', ')}]`)
      }

      case 'Choice': {
        const wide = type ?? this.outText(shape.node)
        const rest = this.narrowed(x, y => this.traverse(shape.rest, y, wide))
        const branches = shape.cases.map(c =>
          c.shape.kind === 'Const' ? null : this.narrowed(x, y => this.traverse(c.shape, y, wide))
        )
        if (rest == null && branches.every(e => e == null)) return null
        const same = this.same(shape, x, () => wide)
        const head = shape.cases.map(
          (c, i) => `${this.is(x, c.kinds)} ? ${branches[i] ?? this.of(wide, unchanged(same, c.kinds))} : `
        )
        return `(${head.join('')}${rest ?? this.of(wide, x)})`
      }

      case 'Union': {
        const wide = type ?? this.outText(shape.node)
        const branches = shape.cases.map(c => this.narrowed(x, y => this.traverse(c.shape, y, wide)))
        if (branches.every(e => e == null)) return null
        return this.chain(
          x,
          shape,
          branches.map(e => e ?? this.of(wide, x))
        )
      }

      case 'App': {
        const fn = this.callee('traverse', shape.target, shape.node)
        const e = `${fn}(${x}, ${this.traverser(shape)})`
        return type == null ? e : `(${e} as ${this.kind(type)})`
      }

      case 'Fn': {
        if (!shape.thunk) throw this.needsArguments('Traversable', shape)
        const r = this.ctx.local('r')
        const e = this.traverse(shape.ret, r, null)
        if (e == null) return null
        // Run the function now, and hand back one that returns the traversed result.
        const v = this.ctx.local('v')
        return `(${r} => F.map(${e}, (${v}): ${type ?? `(${this.outText(shape.node)})`} => () => ${v}))(${x}())`
      }
    }
  }

  /** The function to hand to another type's `traverse`: `f` itself, or one that traverses what it is applied to. */
  private traverser(shape: Extract<Shape, { kind: 'App' }>): string {
    if (shape.arg.kind === 'Hole') return 'f'
    const v = this.ctx.local('x')
    return `${v} => ${this.traverse(shape.arg, v, null) ?? this.of(this.outText(shape.node), v)}`
  }
}
