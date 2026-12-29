import { type EnumDeclaration, type Node, SyntaxKind } from 'ts-morph'
import { overNames } from './analyze.ts'
import { DeriveError, Unsupported } from './errors.ts'
import { bare, type Origin, typeText } from './lower.ts'
import {
  type App,
  type Arg,
  type Case,
  type Derivation,
  type Group,
  groupAt,
  nameIndex,
  type RuntimeKind,
  type Shape,
  type Target,
  type TypeParam
} from './Shape.ts'
import type { Type } from './Type.ts'

/** The functions that are generated for a type and one type parameter, and the class each is a method of. */
export const classOf = {
  map: 'Covariant',
  contramap: 'Contravariant',
  imap: 'Invariant',
  reduce: 'Foldable',
  reduceRightLazy: 'Foldable',
  traverse: 'Traversable'
} as const

export type Class = (typeof classOf)[keyof typeof classOf]

export const methods = Object.keys(classOf) as Array<keyof typeof classOf>

/**
 * Every function that is generated. Each takes an argument for every {@link Group} of its derivation: a function for
 * one type parameter, and for several, or for a record parameter, a record that has a function for each type parameter or
 * property under its name. `bimap` and `dimap` are over two groups, `f` and `g`, and the others over one, `f`.
 * `contramap`, `imap` and `dimap` are for a type parameter alone and do not exist for a record.
 */
export type Method = keyof typeof classOf | 'bimap' | 'dimap'

/**
 * Where a type parameter occurs in a type, as two bits: in positions that produce it, and in positions that consume
 * it. A function parameter turns one into the other.
 */
export type Variance = number
export const produced: Variance = 1
export const consumed: Variance = 2

export function flip(v: Variance): Variance {
  return ((v & produced) << 1) | ((v & consumed) >> 1)
}

/** How a type varies in a parameter inside an argument of another type, which varies in that argument as `outer`. */
export function through(outer: Variance, inner: Variance): Variance {
  return (outer & produced ? inner : 0) | (outer & consumed ? flip(inner) : 0)
}

/**
 * Which way a value is converted: `to` from the type as written to the type with the type parameter replaced, with
 * the function from it, and `from` the other way, with the function into it.
 */
type Dir = 'to' | 'from'

function opposite(dir: Dir): Dir {
  return dir === 'to' ? 'from' : 'to'
}

/** A type parameter is where the function that the class at hand has cannot convert it. */
export class Mismatch extends DeriveError {
  readonly at: Node

  constructor(reason: string, at: Node, origin: Origin | undefined) {
    super(reason, at, origin)
    this.at = at
  }
}

/** What stands behind a referenced type. */
export type Resolved =
  /** An instance object that an `@instance` directive supplies. `expr` imports it and returns an expression. */
  | { kind: 'instance'; expr: () => string }
  /** A type of the standard library. `fn` imports the runtime's function for a method and returns its name. */
  | { kind: 'builtin'; typeName: string; fn: (method: Method) => string }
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
  /** A type as written. Whatever it names is imported. */
  inText(type: Type): string
  /** A type with each type parameter the function is over replaced by the one of `replacements` for it. */
  outText(type: Type, replacements: ReadonlyArray<string>): string
  /** Whether a type can be written in the generated file: every type of the user's that it names is exported. */
  nameable(type: Type): boolean
  resolve(cls: Class, target: Target, type: Type): Resolved
  /** Whether an `@instance` directive of the file is about the type. Its instances are then what the type has. */
  tagged(target: Target): boolean
  /** Where the type parameter at `index` occurs in a shape. */
  variance(shape: Shape, index: number): Variance
  /** Where each type parameter that a derivation is over occurs in its type. */
  varianceOf(d: Derivation): ReadonlyArray<Variance>
  /** How a referenced type varies in one of its parameters, or 0 when it does not say. */
  through(target: Target): Variance
  /** Generate the function of another type, unless it exists already, and return its name. */
  ensure(method: Method, d: Derivation): string
  import(module: string, name: string): void
  /** Import a type of this package's runtime, and return what to write for it. */
  runtimeType(module: string, name: string): string
  /** The module specifier of a module of this package's runtime, for example of `typeclass/Applicative`. */
  runtime(module: string): string
}

const identifier = /^[A-Za-z_$][\w$]*$/

/**
 * Ends the name of a local variable while it is not settled whether the code will have it or, in its place, the
 * value ({@link Printer.placed}). Nothing of the user's has the character, a property called `x1` for one.
 */
const mark = '\uE001'

/** Whether an expression is the name of a variable. */
function isName(expr: string): boolean {
  return identifier.test(expr.endsWith(mark) ? expr.slice(0, -mark.length) : expr)
}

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
  const called = expr.endsWith('()') ? expr.slice(0, -2) : ''
  return isName(called) ? called : `() => ${body(expr)}`
}

/** The shape is converted by an expression that mentions the value once, so the value need not have a name. */
function once(shape: Shape): boolean {
  return shape.kind === 'Const' || shape.kind === 'TypeParam' || shape.kind === 'App'
}

/**
 * The parameters of a generated function as it declares them. One that its body does not use gets an underscore, for
 * projects that compile with `noUnusedParameters`: the `f` of a `map` over a type parameter that the type does not
 * hold a value of. `used` are those that the printer wrote into the body ({@link Printer.uses}).
 */
function parameters(args: ReadonlyArray<[name: string, type: string]>, used: ReadonlySet<string>): string {
  return args.map(([name, type]) => `${used.has(name) ? '' : '_'}${name}: ${type}`).join(', ')
}

/** Names that a generated function uses itself, which a parameter of a function field may therefore not have. */
const reserved = new Set(['self', 'f', 'g', 'to', 'from', 'b', 'F', 'go', 'args'])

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

/** The lines of a call, with the bracket that ends it. */
function closed(lines: Array<string>): Array<string> {
  return lines.map((line, i) => (i === lines.length - 1 ? `${line})` : line))
}

/**
 * Whether a shape has nothing in it to convert, fold or traverse, though it mentions the record parameter: a type that is given
 * the record parameter whole and has none of its properties, as a part of a base functor that has only children does,
 * or an array of those. Its value is then left as it is, and no function of the type is called.
 */
export function inert(shape: Shape): boolean {
  switch (shape.kind) {
    case 'Const':
      return true
    case 'TypeParam':
    case 'Fn':
      return false
    case 'Struct':
      return shape.fields.every(field => inert(field.shape))
    case 'Tuple':
      return shape.elems.every(elem => inert(elem.shape))
    case 'Union':
      return shape.cases.every(c => inert(c.shape))
    case 'Choice':
      return inert(shape.rest) && shape.cases.every(c => inert(c.shape))
    case 'App':
      return shape.recordParams.length > 0
        ? shape.together?.().shape.kind === 'Const'
        : shape.args.every(arg => inert(arg.shape))
  }
}

const arrays = ['Array', 'ReadonlyArray']

/** The longest element type that is written as the type argument of an array's `map`. */
const maxElement = 60

/**
 * Writes one function of one type, as a fold over its {@link Shape}: `map`, `contramap`, `imap`, `bimap`, `dimap`,
 * `reduceRightLazy` and `traverse` as one expression, `reduce` as statements that update an accumulator.
 */
export class Printer {
  private readonly ctx: Context
  /** The output type parameter of a function over one type parameter, which is the accumulator's in `reduce`. */
  private readonly B: string
  /** The applicative's parameters in `traverse`. */
  private readonly R: string
  private readonly O: string
  private readonly E: string
  private readonly F: string
  /** The type parameter that the output type has in place of each one the function is over, as `over` lists them. */
  private outs: Array<string> = []
  /** The parameter of the function that is the argument for each group of the derivation. */
  private readonly holders = ['f', 'g']
  /** The type parameter of the mapped type that a record for a record parameter is, once one is written. */
  private K: string | undefined
  /** The parameters of the function that its body uses. */
  private readonly used = new Set<string>()
  /**
   * The traversal in `F` of each built-in type or supplied instance that the function uses, by the expression for
   * it: a constant declared once, outside the function `go` that calls it at every node.
   */
  private readonly hoisted = new Map<string, string>()
  /**
   * The parameter of the function that converts each type parameter, by direction: `map` has one, `contramap` the
   * other and `imap` both. It is the function itself, or the record that has it ({@link at}).
   */
  private fns: Array<{ to?: string; from?: string }> = []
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

  /** A type after mapping: each type parameter the function is over replaced by its output one. */
  private outText(type: Type): string {
    return this.ctx.outText(type, this.outs)
  }

  private get origin(): Origin | undefined {
    return this.ctx.d.declared.origin
  }

  private kind(target: string): string {
    return `${this.ctx.runtimeType('HKT', 'Kind')}<${this.F}, ${this.R}, ${this.O}, ${this.E}, ${target}>`
  }

  /** A parameter of the function, where the body uses it. */
  private uses(param: string): string {
    this.used.add(param)
    return param
  }

  /** Whether the function for the type parameter at `index` is in a record, under its name. */
  private keyed(index = 0): boolean {
    return groupAt(this.ctx.d, index).kind !== 'one'
  }

  /** The function for the type parameter at `index`, which the parameter `param` is, or has under its name. */
  private at(param: string, index: number): string {
    return this.keyed(index) ? access(this.uses(param), this.ctx.d.names[index]) : this.uses(param)
  }

  /** The function for a type parameter in `reduce`, `reduceRightLazy` and `traverse`. */
  private f(at: TypeParam): string {
    return this.at('f', at.index)
  }

  /**
   * The type of the record for a group: under the name of each type parameter, the function type that `fn` gives for
   * it and for what the output type has in its place.
   */
  private record(group: Group, fn: (a: string, out: string) => string, optional = false): string {
    const out = (i: number): string => this.outs[this.ctx.d.over.indexOf(group.over[i])]
    if (group.kind !== 'recordParam') {
      return `{ ${group.names.map((name, i) => `${key(name)}${optional ? '?' : ''}: ${fn(name, out(i))}`).join('; ')} }`
    }
    const record = group.over[0].name
    const constraint = group.over[0].constraint!
    const text = this.ctx.inText(constraint)
    const keys = `keyof ${constraint.kind === 'Ref' || constraint.kind === 'Object' ? text : `(${text})`}`
    this.K ??= this.ctx.typeParam('K')
    if (optional) return `{ [${this.K} in ${keys}]?: ${fn(`${record}[${this.K}]`, '')} }`
    // Mapped over the keys of the new record, TypeScript infers that record from what the functions return.
    return `{ [${this.K} in keyof ${out(0)} & ${keys}]: ${fn(`${record}[${this.K}]`, `${out(0)}[${this.K}]`)} }`
  }

  /**
   * Settle what `method` puts in place of each type parameter that it is over. Returns those type parameters as the
   * function declares them: a record parameter has the constraint of the one it replaces.
   */
  private begin(method: Method): Array<string> {
    const { ctx } = this
    const { d } = ctx
    // Two type parameters with a function each are named as Bicovariant and Profunctor name them.
    if (d.groups.length === 2 && d.groups.every(group => group.kind === 'one')) {
      this.outs = [ctx.typeParam('C'), ctx.typeParam('D')]
    } else if (!this.keyed() || method === 'map' || method === 'traverse' || method === 'bimap') {
      this.outs = d.groups.flatMap(group =>
        group.kind === 'one' ? [this.B] : group.over.map(typeParam => ctx.typeParam(typeParam.name))
      )
    }
    return this.outs.map((out, i) => {
      const recordParam = d.groups.some(group => group.kind === 'recordParam' && group.over[0] === d.over[i])
      return recordParam ? `${out} extends ${this.outText(d.over[i].constraint!)}` : out
    })
  }

  /** The type of the argument for a group in `map` and `bimap`: a function, whose parameter is `a`, or a record of them. */
  private mapping(group: Group, a = 'a'): string {
    if (group.kind !== 'one') return this.record(group, (from, out) => `(a: ${from}) => ${out}`)
    return `(${a}: ${group.names[0]}) => ${this.outs[this.ctx.d.over.indexOf(group.over[0])]}`
  }

  emit(method: Method): string {
    const { ctx, B } = this
    const { d } = ctx
    const input = `${d.typeName}<${d.params.join(', ')}>`
    const [A, A2] = d.indices.map(i => d.params[i])
    // The type parameters of the type, and those of the output type.
    const params = [ctx.declared, ...this.begin(method)].join(', ')
    const [C, D] = this.outs
    const output = `${d.typeName}<${d.params.map((param, i) => this.outs[d.indices.indexOf(i)] ?? param).join(', ')}>`
    const [first, second] = d.groups

    const convert = (args: Array<[name: string, type: string]>, fns: Printer['fns']): string => {
      this.fns = fns
      const lines = this.root(d.shape, (shape, x) => [`return ${this.convert(shape, x, 'to') ?? x}`])
      this.uses('self')
      return [
        `function ${ctx.name}<${params}>(${parameters([['self', input], ...args], this.used)}): ${output} {`,
        ...indent(lines),
        '}'
      ].join('\n')
    }
    /** What the fold of the type, or of a member of its union, found to fold: with any of it, `self` is used. */
    const found = <T extends { length: number }>(folded: T): T => {
      if (folded.length > 0) this.uses('self')
      return folded
    }

    switch (method) {
      case 'map':
        return convert(
          [['f', this.mapping(first)]],
          d.names.map(() => ({ to: 'f' }))
        )
      case 'contramap':
        return convert([['f', `(b: ${B}) => ${A}`]], [{ from: 'f' }])
      case 'imap':
        return convert(
          [
            ['to', `(a: ${A}) => ${B}`],
            ['from', `(b: ${B}) => ${A}`]
          ],
          [{ to: 'to', from: 'from' }]
        )
      case 'bimap':
        return convert(
          [
            ['f', this.mapping(first)],
            ['g', this.mapping(second, first.kind === 'one' && second.kind === 'one' ? 'b' : 'a')]
          ],
          d.names.map((_, index) => ({ to: this.holders[d.groups.indexOf(groupAt(d, index))] }))
        )
      case 'dimap':
        return convert(
          [
            ['f', `(c: ${C}) => ${A}`],
            ['g', `(b: ${A2}) => ${D}`]
          ],
          [{ from: 'f' }, { to: 'g' }]
        )
      case 'reduce': {
        const lines = this.root(d.shape, (shape, x) => returning(found(this.reduce(shape, x, 'b')), 'b'))
        const f = this.keyed()
          ? this.record(first, a => `(b: ${B}, a: ${a}) => ${B}`, true)
          : `(b: ${B}, a: ${A}) => ${B}`
        const declared = parameters(
          [
            ['self', input],
            ['b', B],
            ['f', f]
          ],
          this.used.add('b')
        )
        return [`function ${ctx.name}<${ctx.declared}, ${B}>(${declared}): ${B} {`, ...indent(lines), '}'].join('\n')
      }
      case 'reduceRightLazy': {
        const lines = this.root(d.shape, (shape, x) => this.steps(shape, x, found))
        const f = this.keyed()
          ? this.record(first, a => `(b: () => ${B}, a: ${a}) => ${B}`, true)
          : `(b: () => ${B}, a: ${A}) => ${B}`
        const declared = parameters(
          [
            ['self', input],
            ['b', `() => ${B}`],
            ['f', f]
          ],
          this.used.add('b')
        )
        return [`function ${ctx.name}<${ctx.declared}, ${B}>(${declared}): ${B} {`, ...indent(lines), '}'].join('\n')
      }
      case 'traverse': {
        const applicative = ctx.runtimeType('typeclass/Applicative', 'Applicative')
        const typeLambda = ctx.runtimeType('HKT', 'TypeLambda')
        const lines = this.root(d.shape, (shape, x) => [
          `return ${this.traverse(shape, x, output) ?? this.of(output, x)}`
        ])
        this.uses('self')
        const f = this.keyed()
          ? this.record(first, (a, out) => `(a: ${a}) => ${this.kind(out)}`)
          : `(a: ${A}) => ${this.kind(B)}`
        return [
          `function ${ctx.name}<${this.F} extends ${typeLambda}>(F: ${applicative}<${this.F}>) {`,
          ...[...this.hoisted].map(([traversal, name]) => `  const ${name} = ${traversal}`),
          `  return function go<${params}, ${this.R}, ${this.O}, ${this.E}>(${parameters(
            [
              ['self', input],
              ['f', f]
            ],
            this.used
          )}): ${this.kind(output)} {`,
          ...indent(lines, '    '),
          '  }',
          '}'
        ].join('\n')
      }
    }
  }

  /** Whether `target` is an array that no `@instance` directive is about, so that it can be looped over. */
  private isArray(cls: Class, target: Target, type: Type): boolean {
    const resolved = this.ctx.resolve(cls, target, type)
    return resolved.kind === 'builtin' && arrays.includes(resolved.typeName)
  }

  /**
   * An expression for the function of `target` that does what `method` does to a value of the type at `node`. One
   * that is generated is given its type arguments ({@link typeArgs}): `dir` is the direction of a conversion, and
   * `done` the type arguments that earlier calls have converted already.
   */
  private callee(
    method: keyof typeof classOf,
    target: Target,
    type: Type,
    dir: Dir = 'to',
    done: ReadonlyArray<number> = []
  ): string {
    const resolved = this.ctx.resolve(classOf[method], target, type)
    switch (resolved.kind) {
      case 'instance':
      case 'builtin': {
        const fn = resolved.kind === 'builtin' ? resolved.fn(method) : `${resolved.expr()}.${method}`
        if (method !== 'traverse') return fn
        const name =
          this.hoisted.get(`${fn}(F)`) ?? this.ctx.reserve(`traverse${target.typeName}F`, [...this.hoisted.values()])
        this.hoisted.set(`${fn}(F)`, name)
        return name
      }
      case 'local': {
        const name = this.ctx.ensure(method, resolved.d)
        const typeArgs = this.typeArgs(method, type, resolved.d, dir, done)
        // Inside the function `go` that `traverse` returns, that is how it calls itself.
        if (method === 'traverse') return `${resolved.d === this.ctx.d ? 'go' : `${name}(F)`}${typeArgs}`
        return `${name}${typeArgs}`
      }
      case 'unknown':
        throw resolved.error
    }
  }

  /**
   * A function body: for a type that is a union at the top, a `switch` on its tag, or without one a test for each
   * member but the last, which returns; and otherwise the statements for the type. They are given the name of the
   * value, which is `self` except in a member that it has to be cast to.
   */
  private root(shape: Shape, statements: (shape: Shape, x: string) => Array<string>): Array<string> {
    if (shape.kind !== 'Union') return statements(shape, 'self')
    const member = (c: Case): Array<string> => {
      // A name for it, since the statements mention it more than once.
      if (c.cast == null) return statements(c.shape, 'self')
      const x = this.ctx.local('self')
      return [`const ${x} = ${this.uses('self')} as ${this.ctx.inText(c.cast)}`, ...statements(c.shape, x)]
    }
    if (shape.tag == null) {
      const members = shape.cases.map(member)
      const last = members.at(-1)!
      // A test that comes to the same either way is left out, with those before it that are only there for it.
      const tested = members.slice(0, -1)
      while (tested.at(-1)?.join('\n') === last.join('\n')) tested.pop()
      return [
        ...tested.flatMap((lines, i) => [
          `if (${this.test(this.uses('self'), shape, shape.cases[i])}) {`,
          ...indent(lines),
          '}'
        ]),
        ...last
      ]
    }
    return [
      `switch (${access(this.uses('self'), shape.tag)}) {`,
      ...shape.cases.flatMap(c => {
        const labels = this.labels(shape, c.values)
        const lines = indent(member(c), '    ')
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

  /** The test for `x` being the member `c` of a union; with `negate`, and without a tag, for its being a later one. */
  private test(x: string, shape: Extract<Shape, { kind: 'Union' }>, c: Case, negate = false): string {
    if (c.when != null) return this.is(access(x, c.when.prop), c.when.kinds, c.when.present !== negate)
    const tests = c.values.map(v => `${access(x, shape.tag!)} === ${v}`)
    return tests.length === 1 ? tests[0] : `(${tests.join(' || ')})`
  }

  private chain(x: string, shape: Extract<Shape, { kind: 'Union' }>, branches: Array<string>): string {
    for (const decl of shape.enums) this.ctx.importEnum(decl)
    const last = branches.at(-1)!
    const tested = branches.slice(0, -1)
    // Without a tag, a test that comes to the same either way is left out.
    while (shape.tag == null && tested.at(-1) === last) tested.pop()
    if (tested.length === 0) return last
    const head = tested.map((e, i) => `${this.test(x, shape, shape.cases[i])} ? ${e} : `)
    return `(${head.join('')}${last})`
  }

  /**
   * What `write` makes of a value that it is given a name for, or `null` when that is nothing: how often the code
   * mentions the value, and the code with the name in it, or with something else in place of the name.
   */
  private placed(
    base: string,
    write: (name: string) => string | null
  ): { name: string; uses: number; named: string; inline: (value: string, name?: string) => string } | null {
    const name = this.ctx.local(base)
    const marked = name + mark
    const e = write(marked)
    if (e == null) return null
    return {
      name,
      uses: e.split(marked).length - 1,
      named: e.replaceAll(marked, name),
      // By way of a function, since a `$` in a replacement text has a meaning.
      inline: (value, suffix = '') => e.replaceAll(marked + suffix, () => value)
    }
  }

  /**
   * What `k` writes for a member of a union that TypeScript does not narrow `x` to, given the value: `x` cast to the
   * member, and handed to a function parameter when it is mentioned more than once.
   */
  private cast(
    c: Case,
    x: string,
    k: (x: string) => string | null,
    type = (type: Type) => this.ctx.inText(type)
  ): string | null {
    const as = `${x} as ${type(c.cast!)}`
    const e = this.placed('x', k)
    if (e == null) return null
    return e.uses > 1 || e.named.includes('=>') ? `(${e.name} => ${body(e.named)})(${as})` : e.inline(`(${as})`)
  }

  /**
   * The value to spread when rebuilding a struct. Optional fields that are rebuilt are hidden from its type first, as
   * are those of an intersection member that is rebuilt whole: otherwise the result would be typed as possibly
   * keeping the old value.
   */
  private spread(
    shape: Extract<Shape, { kind: 'Struct' }>,
    x: string,
    type = (type: Type) => this.ctx.inText(type)
  ): string {
    const rebuilt = shape.fields.flatMap(field => {
      if (field.name == null) return [`keyof ${type(field.type)}`]
      return field.optional && field.shape.kind !== 'Const' ? [JSON.stringify(field.name)] : []
    })
    return rebuilt.length === 0 ? x : `(${x} as Omit<typeof ${x}, ${rebuilt.join(' | ')}>)`
  }

  /**
   * Narrowing a property path such as `self.a.b` does not carry into closures, so hand the narrowed value to a
   * function parameter when the continuation needs it.
   */
  private narrowed(x: string, k: (x: string) => string | null): string | null {
    if (isName(x)) return k(x)
    const e = this.placed('x', k)
    if (e == null) return null
    return e.named.includes('=>') ? `(${e.name} => ${body(e.named)})(${x})` : e.inline(x)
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
   * A value that a test has found to be a member that stays as it is. Next to a type parameter itself (only with
   * `allowUnlawful`), TypeScript narrows that as well, to `A & string` for one, which a literal type such as `'none'`
   * does not accept; so say what it is.
   */
  private same(shape: Extract<Shape, { kind: 'Choice' }>, x: string, type: () => string): string {
    return shape.rest.kind === 'TypeParam' ? `(${x} as ${type()})` : x
  }

  /**
   * An expression for each element of a tuple. From a rest element on they are counted from the end, and TypeScript
   * needs to be told their types again.
   */
  private elems(
    shape: Extract<Shape, { kind: 'Tuple' }>,
    x: string,
    type = (type: Type) => this.ctx.inText(type)
  ): Array<string> {
    const n = shape.elems.length
    const rest = shape.elems.findIndex(elem => elem.rest)
    return shape.elems.map((elem, i) => {
      if (rest < 0 || i < rest) return `${x}[${i}]`
      const from =
        i === rest
          ? `${x}.slice(${[rest, ...(i === n - 1 ? [] : [i + 1 - n])].join(', ')})`
          : `${x}[${x}.length - ${n - i}]`
      return `(${from} as ${type(elem.type)})`
    })
  }

  // map, contramap and imap -------------------------------------------------------------------------------------------

  /** The type at `node` that a conversion in direction `dir` ends at, or the one it starts from. */
  private side(type: Type, dir: Dir, end: boolean): string {
    return (dir === 'to') === end ? this.outText(type) : this.ctx.inText(type)
  }

  /**
   * The function that converts a type parameter in direction `dir`. The class at hand may not have it. `at` is the
   * type parameter, or for a type that is given the record parameter, that type and the index of one of the properties.
   */
  private fn(dir: Dir, at: Pick<TypeParam, 'type' | 'index'>): string {
    const param = this.fns[at.index][dir]
    if (param != null) return this.at(param, at.index)
    const { d } = this.ctx
    const [position, missing, other] =
      dir === 'to'
        ? ['a covariant position', 'Contravariant', 'Covariant']
        : ['a contravariant position (a function parameter, or a type that consumes it)', 'Covariant', 'Contravariant']
    const { origin } = this
    const { node } = at.type
    const where = `${overNames(origin, at.type)} occurs in ${position}`
    if (origin != null) throw new Mismatch(`${where}; ${origin.lacks}`, node, origin)
    const field = node.getFirstAncestorByKind(SyntaxKind.PropertySignature)
    const instead = this.ctx.variance(d.shape, at.index) === (produced | consumed) ? 'Invariant' : other
    const reason = this.keyed(at.index)
      ? `a derivation over ${groupAt(d, at.index).kind === 'several' ? 'several type parameters at once is Covariant in each' : 'a record parameter is Covariant in each of its properties'}, and ${d.typeName} is not`
      : `${d.typeName} has no ${missing} instance over it; derive ${instead} instead`
    throw new Mismatch(`${field == null ? '' : `Field "${field.getName()}": `}${where}, so ${reason}`, node, origin)
  }

  /** Whether the functions at hand convert every type parameter of `shape` in direction `dir`. */
  private can(shape: Shape, dir: Dir): boolean {
    return this.fns.every((fns, index) => {
      const v = this.ctx.variance(shape, index)
      const needs = dir === 'to' ? v : flip(v)
      return ((needs & produced) === 0 || fns.to != null) && ((needs & consumed) === 0 || fns.from != null)
    })
  }

  /** While `x` is narrowed by a test, write what the test guards. Closures written meanwhile do not rely on it. */
  private testing<T>(x: string, guarded: () => T): T {
    if (isName(x)) return guarded()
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
   * An expression for `x` with every type parameter converted, or `null` when `x` would be returned unchanged. In
   * direction `to`, `x` is of the type as written and the result has them replaced; `from` is the other way around.
   * The parameters of a function are converted in the opposite direction to the function itself.
   */
  private convert(shape: Shape, x: string, dir: Dir): string | null {
    switch (shape.kind) {
      case 'Const':
        return null

      case 'TypeParam':
        return `${this.fn(dir, shape)}(${x})`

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
        return `{ ...${this.spread(shape, x, type => this.side(type, dir, false))}, ${parts.join(', ')} }`
      }

      case 'Tuple': {
        const xs = this.elems(shape, x, type => this.side(type, dir, false))
        const elems = shape.elems.map((elem, i) => this.convert(elem.shape, xs[i], dir))
        if (elems.every(e => e == null)) return null
        const items = elems.map((e, i) => `${shape.elems[i].rest ? '...' : ''}${e ?? xs[i]}`)
        return `([${items.join(', ')}] satisfies ${this.side(shape.type, dir, true)})`
      }

      case 'Choice': {
        const [rest, ...branches] = this.testing(x, () =>
          [shape.rest, ...shape.cases.map(c => c.shape)].map(inner => this.convert(inner, x, dir))
        )
        if (rest == null && branches.every(e => e == null)) return null
        const same = this.same(shape, x, () => this.side(shape.type, dir, true))
        const head = shape.cases.map(
          (c, i) => `${this.is(x, c.kinds)} ? ${this.branch(branches[i] ?? unchanged(same, c.kinds))} : `
        )
        return `(${head.join('')}${this.branch(rest ?? x)})`
      }

      case 'Union': {
        const from = (type: Type): string => this.side(type, dir, false)
        const branches = this.testing(x, () =>
          shape.cases.map(c => {
            if (c.cast == null) return this.convert(c.shape, x, dir)
            return this.cast(c, x, y => this.convert(c.shape, y, dir), from)
          })
        )
        if (branches.every(e => e == null)) return null
        return this.chain(
          x,
          shape,
          branches.map(e => this.branch(e ?? x))
        )
      }

      case 'App':
        if (inert(shape)) return null
        // Without a function of the type over all of its arguments, one argument after the other.
        return (
          this.together(shape, x, dir) ??
          shape.args.reduce(
            (e, arg, i) =>
              this.apply(
                shape.type,
                arg,
                e,
                dir,
                shape.args.slice(0, i).map(earlier => earlier.target.paramIndex)
              ),
            x
          )
        )

      case 'Fn':
        return this.closure(x, y => {
          if (shape.params == null) {
            return this.returns(shape, `${y}(...args)`, dir, `...args: Parameters<${this.ctx.inText(shape.type)}>`)
          }
          const names = shape.params.map(({ param }) => this.param(param.name))
          this.scope.push(...names)
          const params = shape.params.map(({ param }, i) => {
            const mark = `${param.rest ? '...' : ''}${names[i]}${param.optional ? '?' : ''}`
            return `${mark}: ${this.side(param.type, dir, true)}`
          })
          const args = shape.params.map(({ param, shape: inner }, i) => {
            const arg = this.convert(inner, names[i], opposite(dir)) ?? names[i]
            return param.rest ? `...${arg}` : arg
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
   * `x` with one argument of its type converted: with the type's `map` when it produces what it is applied to, its
   * `contramap` when it consumes it, and its `imap` when it does both. For a type that does neither, or says nothing,
   * it is whichever the functions at hand allow.
   */
  private apply(
    type: Type,
    { target, shape: arg, type: argType }: Arg,
    x: string,
    dir: Dir,
    done: ReadonlyArray<number> = []
  ): string {
    let v = this.ctx.through(target)
    if (v === 0) v = this.can(arg, dir) ? produced : this.can(arg, opposite(dir)) ? consumed : produced | consumed
    switch (v) {
      case produced:
        // Never `f` itself: `Array.prototype.map` would hand it the index too.
        if (this.isArray('Covariant', target, type)) {
          return `${x}.map${this.elementArg(argType, dir)}(${this.mapper(arg, dir, true)})`
        }
        return `${this.callee('map', target, type, dir, done)}(${x}, ${this.mapper(arg, dir)})`
      case consumed:
        return `${this.callee('contramap', target, type, dir, done)}(${x}, ${this.mapper(arg, opposite(dir))})`
      default:
        return `${this.callee('imap', target, type, dir, done)}(${x}, ${this.mapper(arg, dir)}, ${this.mapper(arg, opposite(dir))})`
    }
  }

  /**
   * The derivation of a type over all of its arguments at once, unless `@instance` directives say what the type has.
   * Those are about one type parameter each, and so never about a type that is given a record parameter whole.
   */
  private joint(shape: App): Derivation | null {
    const tagged = shape.recordParams.length === 0 && shape.args.some(arg => this.ctx.tagged(arg.target))
    return shape.together == null || tagged ? null : shape.together()
  }

  /**
   * `x` converted by the one function that its type has over all of its parameters that are given something of the
   * derivation, or `null` when it has none that fits. That function takes an argument for each group of the type's
   * derivation: for a record parameter that the type is given whole, the record at hand; for one type parameter, a function
   * that converts what it is applied to; for several, a record of those. Two type parameters with a function each
   * are `bimap`, or `dimap` for a type that consumes the first.
   */
  private together(shape: App, x: string, dir: Dir): string | null {
    const ours = this.ctx.d
    const d = this.joint(shape)
    if (d == null || d.groups.length > 2) return null
    const vs = this.ctx.varianceOf(d)
    const at = (arg: Arg): number => nameIndex(d, arg.target.paramIndex)
    for (const { group, paramIndex } of shape.recordParams) {
      // Nothing else converts a record parameter, so this is where a type that is not Covariant in its fields is found out.
      const start = nameIndex(d, paramIndex)
      const index = dir === 'to' ? group.names.findIndex((_, i) => (vs[start + i] & consumed) !== 0) : 0
      if (index >= 0) this.fn('from', { type: shape.type, index: group.start + index })
    }
    const typeArgs = this.typeArgs('map', shape.type, d, dir)
    const argsOf = (group: Group): Array<Arg> => shape.args.filter(arg => group.indices.includes(arg.target.paramIndex))

    if (d.groups.length === 2 && d.groups.every(group => group.kind === 'one')) {
      if ((vs[1] & consumed) !== 0 || vs[0] === (produced | consumed)) return null
      const [first, second] = d.groups.map(group => argsOf(group)[0].shape)
      return (vs[0] & consumed) === 0
        ? `${this.ctx.ensure('bimap', d)}${typeArgs}(${x}, ${this.mapper(first, dir)}, ${this.mapper(second, dir)})`
        : `${this.ctx.ensure('dimap', d)}${typeArgs}(${x}, ${this.mapper(first, opposite(dir))}, ${this.mapper(second, dir)})`
    }

    const consuming = shape.args.find(arg => (vs[at(arg)] & consumed) !== 0)
    if (consuming != null) {
      if (shape.recordParams.length === 0) return null
      // Next to a record parameter there is no going through the type one argument after the other. The function into the
      // type parameter is asked for, which is the error when there is none.
      this.mapper(consuming.shape, opposite(dir))
      throw new Mismatch(
        `"${typeText(consuming.type)}" is in a contravariant position of ${d.typeName}, which is given a record parameter next to it`,
        consuming.type.node,
        this.origin
      )
    }
    const fns = d.groups.map(group => {
      const recordParam = shape.recordParams.find(candidate => candidate.paramIndex === group.indices[0])
      if (recordParam != null) return this.uses(this.holders[ours.groups.indexOf(recordParam.group)])
      if (group.kind === 'one') return this.mapper(argsOf(group)[0].shape, dir)
      return this.functions(argsOf(group), group.names, arg => [this.mapper(arg.shape, dir)])[0]
    })
    return `${this.ctx.ensure(d.groups.length === 1 ? 'map' : 'bimap', d)}${typeArgs}(${x}, ${fns.join(', ')})`
  }

  /**
   * The type arguments for a call of what `d` has for `method`, on a value of the type at `node`: those of the type,
   * then what the call puts in place of the ones `d` is over, or the accumulator's type, and for `traverse` the
   * applicative's. A conversion in direction `dir` starts from the type as written, or ends at it, and the type
   * arguments at `done` have been converted by earlier calls.
   *
   * TypeScript would infer them, but at a cost that grows with the family: in one of 150 types that refer to one
   * another it takes most of a minute to check the calls without them, and a fifth of a second with.
   */
  private typeArgs(
    method: Method,
    type: Type,
    d: Derivation,
    dir: Dir = 'to',
    done: ReadonlyArray<number> = []
  ): string {
    type = bare(type)
    const args = type.kind === 'Ref' ? type.args : []
    // A type argument that is left to its default is not there to be written after mapping.
    if (args.length !== d.typeParams.length) return ''
    const before = args.map((arg, i) => this.side(arg, dir, done.includes(i)))
    const after = d.indices.map(index => this.side(args[index], dir, true))
    const rest =
      method === 'reduce' || method === 'reduceRightLazy'
        ? [this.B]
        : method === 'traverse'
          ? [...after, this.R, this.O, this.E]
          : after
    return `<${[...before, ...rest].join(', ')}>`
  }

  /**
   * The type argument of `Array.prototype.map` on an array of the type at `node`: what the elements are after a
   * conversion in direction `dir`. It is written for the same reason as {@link typeArgs}, and measured the same way:
   * TypeScript infers it from the callback and from the type the result is returned as, and in a family of 153 types
   * with a type parameter, whose base functors have two, the output takes 1.7 seconds to check without it and 0.4 with.
   *
   * Two kinds of element type are left to be inferred: one that names a type which is not exported, since nothing
   * else in the file may need that type by name, and one that is written inline and is too long to read as a type
   * argument.
   */
  private elementArg(type: Type, dir: Dir): string {
    if (!this.ctx.nameable(type)) return ''
    const text = this.side(type, dir, true)
    return text.length > maxElement ? '' : `<${text}>`
  }

  /**
   * The record of functions for a function of another type over several type parameters, which are named `names`,
   * one for each of `args`. It is the record at hand itself where they are its type parameters under the same names,
   * and for a type that is given the record parameter whole, which has no `args`.
   */
  private functions(
    args: ReadonlyArray<Arg>,
    names: ReadonlyArray<string>,
    write: (arg: Arg) => Array<string>
  ): Array<string> {
    const ours = this.ctx.d
    if (args.length === 0) return [this.uses('f')]
    const [first] = args
    const group = first.shape.kind === 'TypeParam' ? groupAt(ours, first.shape.index) : undefined
    const same =
      group?.kind === 'several' &&
      args.every(
        ({ shape }, i) =>
          shape.kind === 'TypeParam' && groupAt(ours, shape.index) === group && ours.names[shape.index] === names[i]
      )
    if (same) return [this.uses(this.holders[ours.groups.indexOf(group)])]
    const entries = args.map((arg, i) => {
      const [head, ...rest] = write(arg)
      return [`${key(names[i])}: ${head}`, ...rest]
    })
    if (entries.every(lines => lines.length === 1)) return [`{ ${entries.flat().join(', ')} }`]
    const last = entries.pop()!
    return ['{', ...indent([...entries.flatMap(lines => [...lines.slice(0, -1), `${lines.at(-1)},`]), ...last]), '}']
  }

  /**
   * The function to hand to another type's `map`, `contramap` or `imap`: the one at hand itself, unless it has to
   * be `wrapped`, or one that converts what that type is applied to.
   */
  private mapper(arg: Shape, dir: Dir, wrapped = false): string {
    if (arg.kind === 'TypeParam') {
      const fn = this.fn(dir, arg)
      return wrapped ? `a => ${fn}(a)` : fn
    }
    const v = this.ctx.local('x')
    return `${v} => ${body(this.convert(arg, v, dir) ?? v)}`
  }

  // reduce ------------------------------------------------------------------------------------------------------------

  /** Statements that fold every type parameter in `x` into the accumulator variable `b`, left to right. */
  private reduce(shape: Shape, x: string, b: string): Array<string> {
    switch (shape.kind) {
      case 'Const':
        return []

      case 'TypeParam': {
        const f = this.f(shape)
        // One that the record has no function for is passed over.
        return [`${this.keyed(shape.index) ? `if (${f} !== undefined) ` : ''}${b} = ${f}(${b}, ${x})`]
      }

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
        const member = (c: Case): Array<string> =>
          this.reduce(c.shape, c.cast == null ? x : `(${x} as ${this.ctx.inText(c.cast)})`, b)
        if (shape.tag == null) {
          // From the last member back: each test has those of the members after it as what it does otherwise.
          let lines: Array<string> = []
          for (const c of shape.cases.toReversed()) {
            const inner = member(c)
            if (c.when == null) lines = inner
            else if (inner.length === 0) {
              if (lines.length > 0) lines = [`if (${this.test(x, shape, c, true)}) {`, ...indent(lines), '}']
            } else {
              const chained = lines.length > 0 && c !== shape.cases.at(-2)
              const otherwise =
                lines.length === 0
                  ? ['}']
                  : chained
                    ? [`} else ${lines[0]}`, ...lines.slice(1)]
                    : ['} else {', ...indent(lines), '}']
              lines = [`if (${this.test(x, shape, c)}) {`, ...indent(inner), ...otherwise]
            }
          }
          return lines
        }
        const tag = shape.tag
        const cases = shape.cases.flatMap(c => {
          const lines = member(c)
          if (lines.length === 0) return []
          return [...this.labels(shape, c.values), ...indent(lines, '    '), '    break']
        })
        return cases.length === 0 ? [] : [`switch (${access(x, tag)}) {`, ...cases, '}']
      }

      case 'App': {
        if (inert(shape)) return []
        const all = this.whole('Foldable', shape)
        if (all != null) {
          const [first, ...rest] = this.functions(shape.args, all.names, arg => this.reducer(arg.shape))
          return closed([
            `${b} = ${this.ctx.ensure('reduce', all)}${this.typeArgs('reduce', shape.type, all)}(${x}, ${b}, ${first}`,
            ...rest
          ])
        }
        const [{ target, shape: arg }] = shape.args
        if (this.isArray('Foldable', target, shape.type)) {
          const v = arg.kind === 'TypeParam' ? 'a' : this.ctx.local('x')
          const lines = this.reduce(arg, v, b)
          if (lines.length === 1) return [`for (const ${v} of ${x}) ${lines[0]}`]
          return lines.length === 0 ? [] : [`for (const ${v} of ${x}) {`, ...indent(lines), '}']
        }
        const [first, ...rest] = this.reducer(arg)
        return closed([`${b} = ${this.callee('reduce', target, shape.type)}(${x}, ${b}, ${first}`, ...rest])
      }

      case 'Fn': {
        if (shape.params?.length !== 0) throw this.needsArguments('Foldable', shape)
        const r = this.ctx.local('r')
        const lines = this.reduce(shape.ret, r, b)
        return lines.length === 0 ? [] : ['{', ...indent([`const ${r} = ${x}()`, ...lines]), '}']
      }
    }
  }

  /** The function to hand to another type's `reduce`, as lines: `f` itself, or one that folds what it is applied to. */
  private reducer(arg: Shape): Array<string> {
    if (arg.kind === 'TypeParam' && !this.keyed(arg.index)) return [this.uses('f')]
    const b1 = this.ctx.local('b')
    const x1 = this.ctx.local('x')
    if (arg.kind === 'TypeParam')
      return [`(${b1}, ${x1}) => (${this.f(arg)} === undefined ? ${b1} : ${this.f(arg)}(${b1}, ${x1}))`]
    const lines = returning(this.reduce(arg, x1, b1), b1)
    if (lines.length === 1) return [`(${b1}, ${x1}) => ${lines[0].slice('return '.length)}`]
    return [`(${b1}, ${x1}) => {`, ...indent(lines), '}']
  }

  private needsArguments(cls: Class, shape: Extract<Shape, { kind: 'Fn' }>): Unsupported {
    const name = overNames(this.origin, ...this.ctx.d.over)
    const where = shape.params?.some(param => param.shape.kind !== 'Const')
      ? 'a function parameter (a contravariant position)'
      : 'the result of a function that takes parameters'
    return new Unsupported(`${name} occurs in ${where}; ${cls} cannot be derived`, shape.type.node, this.origin)
  }

  // reduceRightLazy -----------------------------------------------------------------------------------------------

  /**
   * `rest` is written out where it is used. One that is not a name, and is used more than once, is given a name
   * first, so that the generated code does not double with every optional field.
   */
  private shared(rest: string, write: (rest: string) => string | null): string | null {
    if (isName(rest)) return write(rest)
    const e = this.placed('rest', write)
    if (e == null) return null
    if (e.uses > 1) return `(${e.name} => ${e.named})(${rest})`
    return e.named.includes(`${e.name}()`) ? e.inline(force(rest), '()') : e.inline(rest)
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
   * nested expression, `f(() => f(b, y), x)`. With more of them, or where one may be absent, or its function may
   * be, and so needs what follows it twice, the folds get names instead, last field first.
   */
  private steps(shape: Shape, x: string, found: (folded: string) => string): Array<string> {
    const or = (e: string | null, otherwise: string): string => (e == null ? otherwise : found(e))
    if (shape.kind !== 'Struct' && shape.kind !== 'Tuple') return [`return ${or(this.right(shape, x, 'b'), 'b()')}`]
    const inner = shape.kind === 'Struct' ? shape.fields : shape.elems.filter(elem => elem.shape.kind !== 'Const')
    // The last one is followed by `b`, which has a name already.
    const twice = inner
      .slice(0, -1)
      .some(
        part =>
          ('optional' in part && part.optional) ||
          part.shape.kind === 'Choice' ||
          part.shape.kind === 'Union' ||
          (part.shape.kind === 'TypeParam' && this.keyed(part.shape.index))
      )
    if (inner.length <= 3 && !twice) return [`return ${or(this.sequence(this.parts(shape, x), 'b'), 'b()')}`]

    const lines: Array<string> = []
    let rest = 'b'
    let e: string | null = null
    for (const part of this.parts(shape, x).toReversed()) {
      if (e != null) {
        rest = this.ctx.local('rest')
        lines.push(`const ${rest} = () => ${body(e)}`)
      }
      e = part(rest)
    }
    return [...lines, `return ${or(e, force(rest))}`]
  }

  /**
   * An expression for the lazy right fold of the type parameters in `x`, or `null` when it has none. `rest` is
   * an expression for the function that folds what comes after `x`; nothing after one is looked at until `f` calls it.
   */
  private right(shape: Shape, x: string, rest: string): string | null {
    switch (shape.kind) {
      case 'Const':
        return null

      case 'TypeParam': {
        if (!this.keyed(shape.index)) return `${this.f(shape)}(${rest}, ${x})`
        // One that the record has no function for is passed over.
        const f = this.f(shape)
        return this.shared(rest, k => `(${f} === undefined ? ${force(k)} : ${f}(${k}, ${x}))`)
      }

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
          const branches = shape.cases.map(c => {
            const write = (y: string): string | null => this.right(c.shape, y, k)
            return c.cast == null ? this.narrowed(x, write) : this.cast(c, x, write)
          })
          if (branches.every(e => e == null)) return null
          return this.chain(
            x,
            shape,
            branches.map(e => e ?? force(k))
          )
        })

      case 'App': {
        if (inert(shape)) return null
        const all = this.whole('Foldable', shape)
        if (all != null) {
          const fns = this.functions(shape.args, all.names, arg => [this.righter(arg.shape)])[0]
          const fn = `${this.ctx.ensure('reduceRightLazy', all)}${this.typeArgs('reduceRightLazy', shape.type, all)}`
          return `${fn}(${x}, ${rest}, ${fns})`
        }
        const [{ target, shape: arg }] = shape.args
        return `${this.callee('reduceRightLazy', target, shape.type)}(${x}, ${rest}, ${this.righter(arg)})`
      }

      case 'Fn': {
        if (shape.params?.length !== 0) throw this.needsArguments('Foldable', shape)
        if (once(shape.ret)) return this.right(shape.ret, `${x}()`, rest)
        const r = this.ctx.local('r')
        const e = this.right(shape.ret, r, rest)
        return e == null ? null : `(${r} => ${e})(${x}())`
      }
    }
  }

  /** The function to hand to another type's `reduceRightLazy`: `f` itself, or one that folds what it is applied to. */
  private righter(arg: Shape): string {
    if (arg.kind === 'TypeParam' && !this.keyed(arg.index)) return this.uses('f')
    const k = this.ctx.local('rest')
    const v = this.ctx.local('x')
    return `(${k}, ${v}) => ${this.right(arg, v, k) ?? force(k)}`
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
   * An expression that runs `f` at every type parameter in `x` and rebuilds it inside the applicative, or `null`
   * when `x` has none.
   *
   * `Kind<F, ...>` is invariant in its last argument for an abstract `F`, so the expression's type must be exact:
   * `type` when given, otherwise the mapped type of the shape's own syntax node. Where an expression is of a
   * narrower type than asked for, such as one member of a union, it is cast: every applicative is covariant.
   */
  private traverse(shape: Shape, x: string, type: string | null): string | null {
    switch (shape.kind) {
      case 'Const':
        return null

      case 'TypeParam':
        return type == null ? `${this.f(shape)}(${x})` : `(${this.f(shape)}(${x}) as ${this.kind(type)})`

      case 'Struct': {
        const effects: Array<string> = []
        const vars: Array<string> = []
        const parts: Array<string> = []
        for (const field of shape.fields) {
          if (field.name == null) {
            const v = this.ctx.local('v')
            effects.push(this.traverse(field.shape, x, null) ?? this.of(this.outText(field.type), x))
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
          const present = this.outText(field.type)
          const optional = orUndefined(present)
          const e = this.narrowed(fx, y => this.traverse(field.shape, y, optional))
          if (e == null) continue
          const v = this.ctx.local('v')
          effects.push(`(${fx} === undefined ? ${this.of(optional, 'undefined')} : ${e})`)
          vars.push(v)
          // Whether the property is there is decided on the input, as in `map`, not on what `f` returned; so the
          // result is said to be what it is when the property is there, which exactOptionalPropertyTypes asks for.
          parts.push(`...(${fx} === undefined ? {} : { ${key(field.name)}: ${v} as ${present} })`)
        }
        if (effects.length === 0) return null
        return this.combine(
          effects,
          vars,
          type ?? this.outText(shape.type),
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
        return this.combine(effects, vars, type ?? this.outText(shape.type), `[${elems.join(', ')}]`)
      }

      case 'Choice': {
        const wide = type ?? this.outText(shape.type)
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
        const wide = type ?? this.outText(shape.type)
        const branches = shape.cases.map(c => {
          const write = (y: string): string | null => this.traverse(c.shape, y, wide)
          return c.cast == null ? this.narrowed(x, write) : this.cast(c, x, write)
        })
        if (branches.every(e => e == null)) return null
        return this.chain(
          x,
          shape,
          branches.map(e => e ?? this.of(wide, x))
        )
      }

      case 'App': {
        if (inert(shape)) return null
        const all = this.whole('Traversable', shape)
        const name = all == null ? '' : this.ctx.ensure('traverse', all)
        const e =
          all == null
            ? `${this.callee('traverse', shape.args[0].target, shape.type)}(${x}, ${this.traverser(shape.args[0])})`
            : `${all === this.ctx.d ? 'go' : `${name}(F)`}${this.typeArgs('traverse', shape.type, all)}(${x}, ${this.functions(shape.args, all.names, arg => [this.traverser(arg)])[0]})`
        return type == null ? e : `(${e} as ${this.kind(type)})`
      }

      case 'Fn': {
        if (shape.params?.length !== 0) throw this.needsArguments('Traversable', shape)
        const r = this.ctx.local('r')
        const e = this.traverse(shape.ret, r, null)
        if (e == null) return null
        // Run the function now, and hand back one that returns the traversed result.
        const v = this.ctx.local('v')
        return `(${r} => F.map(${e}, (${v}): ${type ?? `(${this.outText(shape.type)})`} => () => ${v}))(${x}())`
      }
    }
  }

  /** The function to hand to another type's `traverse`: the one for a type parameter itself, or one that traverses what it is applied to. */
  private traverser(arg: Arg): string {
    if (arg.shape.kind === 'TypeParam') return this.f(arg.shape)
    const v = this.ctx.local('x')
    return `${v} => ${this.traverse(arg.shape, v, null) ?? this.of(this.outText(arg.type), v)}`
  }

  /**
   * The derivation of a type over all of its arguments that mention one, whose `reduce` or `traverse` is the only way
   * to fold or traverse several of them in the order of the fields; `null` for a type with one such argument.
   */
  private whole(cls: Class, shape: App): Derivation | null {
    const all = this.joint(shape)
    if (all != null || shape.args.length === 1) return all
    const tagged = shape.args.some(arg => this.ctx.tagged(arg.target))
    throw new DeriveError(
      `"${typeText(shape.type)}" mentions the ${this.ctx.d.groups[0].kind === 'recordParam' ? 'properties' : 'type parameters'} that this derivation is over in ${shape.args.length} of its type arguments. ${cls} can be derived through such a type only when it is one of your own${tagged ? ' and no @instance directive is about it' : ''}: the instances over one type parameter each would visit the values of one argument before those of the next, whatever the order of the fields`,
      shape.type.node,
      this.origin
    )
  }
}
