import { para } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import { type Node, SyntaxKind } from 'ts-morph'
import { overNames } from './analyze.ts'
import {
  block,
  braces,
  breaks,
  call,
  cell,
  cond,
  count,
  type Doc,
  hard,
  indent,
  isArray,
  join,
  late,
  line,
  list,
  signature,
  text
} from './Doc.ts'
import type { Emitter } from './emit.ts'
import { DeriveError, Unsupported } from './errors.ts'
import { bare, type Origin, typeDoc, typeText } from './lower.ts'
import {
  cataShape,
  mapShapeF,
  reduceShapeF,
  type ShapeF,
  type ShapeF_App,
  type ShapeF_Arg,
  type ShapeF_Case,
  type ShapeF_Tuple,
  type ShapeF_Union,
  ShapeInstances
} from './Shape.derived.ts'
import {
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

/**
 * Every function that is generated, and the class each is a method of. Each takes an argument for every {@link Group} of its derivation: a function for
 * one type parameter, and for several, or for a record parameter, a record that has a function for each type parameter or
 * property under its name. `bimap` and `dimap` are over two groups, `f` and `g`, and the others over one, `f`.
 * `contramap`, `imap` and `dimap` are for a type parameter alone and do not exist for a record.
 */
export const classOf = {
  map: 'Covariant',
  contramap: 'Contravariant',
  imap: 'Invariant',
  reduce: 'Foldable',
  reduceRightLazy: 'Foldable',
  traverse: 'Traversable',
  bimap: 'Bicovariant',
  dimap: 'Profunctor'
} as const

export type Method = keyof typeof classOf
export type Class = (typeof classOf)[Method]

// `classOf` is an object literal, so its keys are exactly the methods.
const methods = Object.keys(classOf) as Array<Method>

/** The methods of a class, in the order that its `makeAt` takes them. */
export function methodsOf(cls: string): Array<Method> {
  return methods.filter(method => classOf[method] === cls)
}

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
  /**
   * An instance that an `@instance` directive supplies, or the runtime's functions for a type of the standard
   * library. `fn` imports what has a method and returns an expression for it. `array` is for a built-in array.
   */
  | { kind: 'instance'; fn: (method: Method) => Doc; array: boolean }
  /** One of the user's own types, to be derived as a private function. */
  | { kind: 'local'; d: Derivation }
  /** Nothing; `error` says how to supply an instance. */
  | { kind: 'unknown'; error: DeriveError }

export function fresh(base: string, taken: ReadonlyArray<string>): string {
  let name = base
  for (let i = 1; taken.includes(name); i++) name = `${base}${i}`
  return name
}

const identifier = /^[A-Za-z_$][\w$]*$/

/**
 * What folds the rest of a value in `reduceRightLazy`: a function without parameters, and its value. They are kept
 * together so that the value of `() => e` is written `e`.
 */
interface Rest {
  fn: Doc
  value: Doc
}

const named = (name: string): Rest => ({ fn: name, value: `${name}()` })
const lazy = (value: Doc): Rest => ({ fn: ['() => ', body(value)], value: body(value) })

/** Whether an expression is the name of a variable. A cell in this file stands for one ({@link Printer.given}). */
function isName(expr: Doc): boolean {
  return typeof expr === 'string' ? identifier.test(expr) : !isArray(expr) && expr.kind === 'cell'
}

function access(x: Doc, name: string): Doc {
  return identifier.test(name) ? [x, '.', name] : [x, '[', JSON.stringify(name), ']']
}

/** A property name in an object literal. Written plainly, `__proto__` would set the prototype. */
function key(name: string): string {
  if (name === '__proto__') return '["__proto__"]'
  return identifier.test(name) ? name : JSON.stringify(name)
}

function body(expr: Doc): Doc {
  return text(expr).startsWith('{') ? ['(', expr, ')'] : expr
}

/** Whether an expression has a function in it. */
function closes(expr: Doc): boolean {
  return text(expr).includes('=>')
}

/** `(name => expr)(value)` */
function bind(name: string, expr: Doc, value: Doc): Doc {
  return ['(', name, ' => ', expr, ')(', value, ')']
}

function record(entries: ReadonlyArray<Doc>): Doc {
  return list('{', entries, '}', line)
}

/** The shape is converted by an expression that mentions the value once, so the value need not have a name. */
function once(shape: Shape): boolean {
  return shape.kind === 'Const' || shape.kind === 'TypeParam' || shape.kind === 'App'
}

/** Names that a generated function uses itself, which a parameter of a function field may therefore not have. */
const reserved = new Set(['self', 'f', 'g', 'to', 'from', 'b', 'F', 'go', 'args'])

/** A union with `undefined`, parenthesising types that would otherwise swallow it. */
function orUndefined(type: Doc): Doc {
  return /=>|\?/.test(text(type)) ? ['(', type, ') | undefined'] : [type, ' | undefined']
}

/** A value known to be one of `kinds`, as an expression: the literal when there is only one, otherwise `x`. */
function unchanged(x: Doc, kinds: Array<RuntimeKind>): Doc {
  return kinds.length === 1 && (kinds[0] === 'null' || kinds[0] === 'undefined') ? kinds[0] : x
}

/**
 * End the statements of a `reduce`: what comes before the `return`, and the value to return, which is the
 * accumulator `b`, or what the last statement assigns to it.
 */
function returning(lines: Array<Doc>, b: Doc): { before: Array<Doc>; value: Doc } {
  const last = lines.at(-1)
  // An assignment is written `[b, ' = ', value]` ({@link Printer.reduce}).
  const assigns = last != null && isArray(last) && last.length === 3 && last[0] === b && last[1] === ' = '
  return assigns ? { before: lines.slice(0, -1), value: last[2] } : { before: lines, value: b }
}

/** The members of a `switch`. Constants of one member are kept out of the scope that the members share. */
function switchOn(tag: Doc, members: ReadonlyArray<{ labels: Array<string>; lines: Array<Doc> }>): Doc {
  return block(
    ['switch (', tag, ') {'],
    members.map(({ labels, lines }) => {
      const body = indent(lines.map(statement => [hard, statement]))
      const scoped = lines.some(statement => text(statement).startsWith('const '))
      return scoped ? [join(hard, labels), ' {', body, hard, '}'] : [join(hard, labels), body]
    })
  )
}

function when(test: Doc, lines: Array<Doc>, otherwise: Doc = '}'): Doc {
  return block(['if (', test, ') {'], lines, otherwise)
}

/**
 * Whether a shape has nothing in it to convert, fold or traverse, though it mentions the record parameter: a type that is given
 * the record parameter whole and has none of its properties, as a part of a base functor that has only children does,
 * or an array of those. Its value is then left as it is, and no function of the type is called.
 */
function inert(shape: Shape): boolean {
  // Each part answers when asked, so that the derivation of another type is looked at only where the answer is still open.
  return cataShape<() => boolean>(shape, layer => () => {
    if (layer.kind === 'TypeParam' || layer.kind === 'Fn') return false
    if (layer.kind !== 'App') return reduceShapeF(layer, true, (all, part) => all && part())
    return layer.recordParams.length > 0
      ? layer.together?.().shape.kind === 'Const'
      : layer.args.every(arg => arg.shape())
  })()
}

/**
 * A part of a shape as an algebra sees it: the part itself, and what the fold made of it. Every function that is
 * generated is a fold of a {@link Shape} with {@link folded}; what it makes of a shape is a function of the value that
 * has the shape, and of whatever else the parts are told on the way down.
 */
type Part<R> = [shape: Shape, folded: R]

/** One layer of a shape of the kinds `K`, with its parts folded. */
type Layer<K extends Shape['kind'], R = unknown> = Extract<ShapeF<Part<R>>, { kind: K }>

const folded = para(ShapeInstances.Recursive)

/** The shape that a layer is of. */
function shapeOf<R>(layer: ShapeF<Part<R>>): Shape {
  return mapShapeF(layer, ([shape]) => shape)
}

/** `(x, dir)`: the value, and which way it is converted. */
type Convert = (x: Doc, dir: Dir) => Doc | null
/** `(x, b)`: the value, and the name of the accumulator. */
type Reduce = (x: Doc, b: string) => Array<Doc>
/** `(x, rest)`: the value, and what folds the values after it. */
type Right = (x: Doc, rest: Rest) => Doc | null
/** `(x, type)`: the value, and the type that the expression must have exactly, when it is not that of the shape. */
type Traverse = (x: Doc, type: Doc | null) => Doc | null

/** The longest element type that is written as the type argument of an array's `map`. */
const maxElement = 60

/**
 * Writes one function of one type, as a fold over its {@link Shape}: `map`, `contramap`, `imap`, `bimap`, `dimap`,
 * `reduceRightLazy` and `traverse` as one expression, `reduce` as statements that update an accumulator.
 */
export class Printer {
  private readonly e: Emitter
  /** The name of the function, for example `mapList`. */
  private readonly name: string
  private readonly d: Derivation
  /** The names of type parameters in reach, which one that the function declares may therefore not have. */
  private readonly taken: Array<string>
  /** How many local variables the function has, each of which has its number in its name. */
  private locals = 0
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
  private readonly hoisted = new Map<string, { name: string; traversal: Doc }>()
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
  private readonly arrows = new WeakSet<object>()

  constructor(emitter: Emitter, name: string, d: Derivation, taken: Array<string>) {
    this.e = emitter
    this.name = name
    this.d = d
    this.taken = taken
    this.B = this.typeParam('B')
    this.R = this.typeParam('R')
    this.O = this.typeParam('O')
    this.E = this.typeParam('E')
    this.F = this.typeParam('F')
  }

  /** A type parameter name that the type's own parameters, and earlier calls, do not use. */
  private typeParam(base: string): string {
    const picked = fresh(base, this.taken)
    this.taken.push(picked)
    return picked
  }

  private local(base: string): string {
    return `${base}${++this.locals}`
  }

  private inDoc = (type: Type): Doc => this.e.inDoc(type)

  /** A type after mapping: each type parameter the function is over replaced by its output one. */
  private outDoc(type: Type): Doc {
    this.e.importNamesIn(type)
    return typeDoc(type, param => {
      const to = this.outs[this.d.over.indexOf(param)]
      return to == null ? undefined : { doc: to, level: 4 }
    })
  }

  private get origin(): Origin | undefined {
    return this.d.declared.origin
  }

  private kind(target: Doc): Doc {
    return late([this.e.runtimeType('HKT', 'Kind'), list('<', [this.F, this.R, this.O, this.E, target], '>')])
  }

  /** A parameter of the function, where the body uses it. */
  private uses(param: string): string {
    this.used.add(param)
    return param
  }

  /** Whether the function for the type parameter at `index` is in a record, under its name. */
  private keyed(index = 0): boolean {
    return groupAt(this.d, index).kind !== 'one'
  }

  /** The function for the type parameter at `index`, which the parameter `param` is, or has under its name. */
  private at(param: string, index: number): Doc {
    return this.keyed(index) ? access(this.uses(param), this.d.names[index]) : this.uses(param)
  }

  /** The function for a type parameter in `reduce`, `reduceRightLazy` and `traverse`. */
  private f(at: TypeParam): Doc {
    return this.at('f', at.index)
  }

  /**
   * The type of the record for a group: under the name of each type parameter, the function type that `fn` gives for
   * it and for what the output type has in its place.
   */
  private record(group: Group, fn: (a: string, out: string) => Doc, optional = false): Doc {
    const out = (i: number): string => this.outs[this.d.over.indexOf(group.over[i])]
    if (group.kind !== 'recordParam') {
      return braces(group.names.map((name, i) => [`${key(name)}${optional ? '?' : ''}: `, fn(name, out(i))]))
    }
    const param = group.over[0].name
    const constraint = group.over[0].constraint!
    const written = this.inDoc(constraint)
    const keys = ['keyof ', constraint.kind === 'Ref' || constraint.kind === 'Object' ? written : ['(', written, ')']]
    this.K ??= this.typeParam('K')
    if (optional) return [`{ [${this.K} in `, keys, ']?: ', fn(`${param}[${this.K}]`, ''), ' }']
    // Mapped over the keys of the new record, TypeScript infers that record from what the functions return.
    const mapped = fn(`${param}[${this.K}]`, `${out(0)}[${this.K}]`)
    return [`{ [${this.K} in keyof ${out(0)} & `, keys, ']: ', mapped, ' }']
  }

  /**
   * Settle what `method` puts in place of each type parameter that it is over. Returns those type parameters as the
   * function declares them: a record parameter has the constraint of the one it replaces.
   */
  private begin(method: Method): Array<Doc> {
    const { d } = this
    // Two type parameters with a function each are named as Bicovariant and Profunctor name them.
    if (d.groups.length === 2 && d.groups.every(group => group.kind === 'one')) {
      this.outs = [this.typeParam('C'), this.typeParam('D')]
    } else if (!this.keyed() || method === 'map' || method === 'traverse' || method === 'bimap') {
      this.outs = d.groups.flatMap(group =>
        group.kind === 'one' ? [this.B] : group.over.map(typeParam => this.typeParam(typeParam.name))
      )
    }
    return this.outs.map((out, i) => {
      const recordParam = d.groups.some(group => group.kind === 'recordParam' && group.over[0] === d.over[i])
      return recordParam ? [out, ' extends ', this.outDoc(d.over[i].constraint!)] : out
    })
  }

  /** The type of the argument for a group in `map` and `bimap`: a function, whose parameter is `a`, or a record of them. */
  private mapping(group: Group, a = 'a'): Doc {
    if (group.kind !== 'one') return this.record(group, (from, out) => `(a: ${from}) => ${out}`)
    return `(${a}: ${group.names[0]}) => ${this.outs[this.d.over.indexOf(group.over[0])]}`
  }

  /**
   * A function declaration. A parameter that the body does not use gets an underscore, for projects that compile with
   * `noUnusedParameters`: the `f` of a `map` over a type parameter that the type does not hold a value of.
   */
  private declaration(
    head: Doc,
    typeParams: ReadonlyArray<Doc>,
    params: ReadonlyArray<[name: string, type: Doc]>,
    result: Doc,
    lines: Array<Doc>
  ): Doc {
    const declared = params.map(([name, type]) => [`${this.used.has(name) ? '' : '_'}${name}: `, type])
    return block([head, signature(typeParams, declared, result)], lines)
  }

  emit(method: Method): Doc {
    const { d, B } = this
    const input = `${d.typeName}<${d.params.join(', ')}>`
    const [A, A2] = d.indices.map(i => d.params[i])
    const declared = this.e.declared(d.declared.params)
    // The type parameters of the type, and those of the output type.
    const params = [...declared, ...this.begin(method)]
    const [C, D] = this.outs
    const output = `${d.typeName}<${d.params.map((param, i) => this.outs[d.indices.indexOf(i)] ?? param).join(', ')}>`
    const [first, second] = d.groups
    const head = `function ${this.name}`

    const convert = (args: Array<[name: string, type: Doc]>, fns: Printer['fns']): Doc => {
      this.fns = fns
      const lines = this.root(d.shape, (shape, x) => [['return ', this.convert(shape)(x, 'to') ?? x]])
      this.uses('self')
      return this.declaration(head, params, [['self', input], ...args], output, lines)
    }
    const fold = (b: string, lines: Array<Doc>): Doc => {
      const fn = (a: string): string => `(b: ${b}, a: ${a}) => ${B}`
      const f = this.keyed() ? this.record(first, fn, true) : fn(A)
      this.used.add('b')
      const args: Array<[string, Doc]> = [
        ['self', input],
        ['b', b],
        ['f', f]
      ]
      return this.declaration(head, [...declared, B], args, B, lines)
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
      case 'reduce':
        return fold(
          B,
          this.root(d.shape, (shape, x) => {
            const lines = this.reduce(shape)(x, 'b')
            // With anything to fold, `self` is used.
            if (lines.length > 0) this.uses('self')
            const { before, value } = returning(lines, 'b')
            return [...before, ['return ', value]]
          })
        )
      case 'reduceRightLazy':
        return fold(
          `() => ${B}`,
          this.root(d.shape, (shape, x) => this.steps(shape, x))
        )
      case 'traverse': {
        const applicative = this.e.runtimeType('typeclass/Applicative', 'Applicative')
        const typeLambda = this.e.runtimeType('HKT', 'TypeLambda')
        const lines = this.root(d.shape, (shape, x) => [
          ['return ', this.traverse(shape)(x, output) ?? this.of(output, x)]
        ])
        this.uses('self')
        const fn = (a: string, out: string): Doc => [`(a: ${a}) => `, this.kind(out)]
        const f = this.keyed() ? this.record(first, fn) : fn(A, B)
        const go = this.declaration(
          'return function go',
          [...params, this.R, this.O, this.E],
          [
            ['self', input],
            ['f', f]
          ],
          this.kind(output),
          lines
        )
        return block(
          [head, `<${this.F} extends `, typeLambda, '>(F: ', applicative, `<${this.F}>) {`],
          [...[...this.hoisted.values()].map(({ name, traversal }) => ['const ', name, ' = ', traversal]), go]
        )
      }
    }
  }

  /** Whether `target` is an array that no `@instance` directive is about, so that it can be looped over. */
  private isArray(cls: Class, target: Target, type: Type): boolean {
    const resolved = this.e.resolve(cls, target, type, this.origin)
    return resolved.kind === 'instance' && resolved.array
  }

  /**
   * An expression for the function of `target` that does what `method` does to a value of the type at `node`. One
   * that is generated is given its type arguments ({@link typeArgs}): `dir` is the direction of a conversion, and
   * `done` the type arguments that earlier calls have converted already.
   */
  private callee(method: Method, target: Target, type: Type, dir: Dir = 'to', done: ReadonlyArray<number> = []): Doc {
    const resolved = this.e.resolve(classOf[method], target, type, this.origin)
    switch (resolved.kind) {
      case 'instance': {
        const fn = resolved.fn(method)
        if (method !== 'traverse') return fn
        const id = text(fn)
        const names = [...this.hoisted.values()].map(({ name }) => name)
        const name = this.hoisted.get(id)?.name ?? this.e.out.reserve(`traverse${target.typeName}F`, names)
        this.hoisted.set(id, { name, traversal: [fn, '(F)'] })
        return name
      }
      case 'local':
        return this.own(method, resolved.d, type, dir, done)
      case 'unknown':
        throw resolved.error
    }
  }

  /** The generated function of `d` for `method`, with its type arguments ({@link typeArgs}). */
  private own(method: Method, d: Derivation, type: Type, dir: Dir = 'to', done: ReadonlyArray<number> = []): Doc {
    const name = this.e.ensureFunction(method, d)
    // Inside the function `go` that `traverse` returns, that is how it calls itself.
    const fn = method !== 'traverse' ? name : d === this.d ? 'go' : `${name}(F)`
    return [fn, this.typeArgs(method, type, d, dir, done)]
  }

  /**
   * The call of another type's `reduce`, `reduceRightLazy` or `traverse` on `x`, then `acc`, then what `fn` writes for
   * what the type is applied to: the type's own function over all of its arguments at once ({@link whole}), or the
   * function over its one argument.
   */
  private delegate<R>(
    method: 'reduce' | 'reduceRightLazy' | 'traverse',
    shape: Layer<'App', R>,
    x: Doc,
    acc: ReadonlyArray<Doc>,
    fn: (arg: ShapeF_Arg<Part<R>>) => Doc
  ): Doc {
    const all = this.whole(classOf[method], shape)
    const [arg] = shape.args
    if (all == null) return call(this.callee(method, arg.target, shape.type), [x, ...acc, fn(arg)])
    return call(this.own(method, all, shape.type), [x, ...acc, this.functions(shape.args, all.names, fn)])
  }

  /**
   * A function body: for a type that is a union at the top, a `switch` on its tag, or without one a test for each
   * member but the last, which returns; and otherwise the statements for the type. They are given the name of the
   * value, which is `self` except in a member that it has to be cast to.
   */
  private root(shape: Shape, statements: (shape: Shape, x: string) => Array<Doc>): Array<Doc> {
    if (shape.kind !== 'Union') return statements(shape, 'self')
    const member = (c: Case): Array<Doc> => {
      // A name for it, since the statements mention it more than once.
      if (c.cast == null) return statements(c.shape, 'self')
      const x = this.local('self')
      return [['const ', x, ' = ', this.uses('self'), ' as ', this.inDoc(c.cast)], ...statements(c.shape, x)]
    }
    if (shape.tag == null) {
      const members = shape.cases.map(member)
      const last = members.at(-1)!
      // A test that comes to the same either way is left out, with those before it that are only there for it.
      const tested = members.slice(0, -1)
      while (tested.length > 0 && text(join(hard, tested.at(-1)!)) === text(join(hard, last))) tested.pop()
      return [...tested.map((lines, i) => when(this.test(this.uses('self'), shape, shape.cases[i]), lines)), ...last]
    }
    const members = shape.cases.map(c => ({ lines: member(c), labels: this.labels(shape, c.values) }))
    return [switchOn(access(this.uses('self'), shape.tag), members)]
  }

  /** The `case` labels of one member of a union, or `default` for the member that is whatever the others are not. */
  private labels(shape: ShapeF_Union<unknown>, values: Array<string>): Array<string> {
    for (const decl of shape.enums) this.e.importEnum(decl)
    return values.length === 0 ? ['default:'] : values.map(v => `case ${v}:`)
  }

  /** The test for `x` being the member `c` of a union; with `negate`, and without a tag, for its being a later one. */
  private test(x: Doc, shape: ShapeF_Union<unknown>, c: ShapeF_Case<unknown>, negate = false): Doc {
    if (c.when != null) return this.is(access(x, c.when.prop), c.when.kinds, c.when.present !== negate)
    const tests = c.values.map(v => [access(x, shape.tag!), ' === ', v])
    return tests.length === 1 ? tests[0] : ['(', join(' || ', tests), ')']
  }

  /**
   * What `write` makes of `value`, or `null` when that is nothing. A value that is not a name already is handed to a
   * function parameter when `keep` says so of what was written, given how often that mentions the value. Otherwise
   * `inline` is written wherever the value is mentioned.
   */
  private given(
    value: Doc,
    write: (x: Doc) => Doc | null,
    keep: (doc: Doc, uses: number) => boolean,
    inline = value
  ): Doc | null {
    if (isName(value)) return write(value)
    const name = this.local('x')
    const at = cell(name)
    const doc = write(at)
    if (doc == null) return null
    if (keep(doc, count(doc, at))) return bind(name, body(doc), value)
    at.doc = inline
    return doc
  }

  /** What `k` writes for a member of a union that TypeScript does not narrow `x` to, given `x` cast to the member. */
  private cast(c: ShapeF_Case<unknown>, x: Doc, k: (x: Doc) => Doc | null, type = this.inDoc): Doc | null {
    const as = [x, ' as ', type(c.cast!)]
    return this.given(as, k, (doc, uses) => uses > 1 || closes(doc), ['(', as, ')'])
  }

  /**
   * The value to spread when rebuilding a struct. Optional fields that are rebuilt are hidden from its type first, as
   * are those of an intersection member that is rebuilt whole: otherwise the result would be typed as possibly
   * keeping the old value.
   */
  private spread(shape: Layer<'Struct'>, x: Doc, type = this.inDoc): Doc {
    const rebuilt = shape.fields.flatMap((field): Array<Doc> => {
      if (field.name == null) return [['keyof ', type(field.type)]]
      return field.optional && field.shape[0].kind !== 'Const' ? [JSON.stringify(field.name)] : []
    })
    return rebuilt.length === 0 ? x : ['(', x, ' as Omit<typeof ', x, ', ', join(' | ', rebuilt), '>)']
  }

  /** Narrowing a property path such as `self.a.b` does not carry into closures, which get the narrowed value by name. */
  private narrowed(x: Doc, k: (x: Doc) => Doc | null): Doc | null {
    return this.given(x, k, closes)
  }

  /** A test for `x` being one of `kinds` at runtime, or with `negate` none of them. */
  private is(x: Doc, kinds: Array<RuntimeKind>, negate = false): Doc {
    const eq = negate ? '!==' : '==='
    const tests = kinds.map((kind): Doc => {
      if (kind === 'null' || kind === 'undefined') return [x, ` ${eq} ${kind}`]
      if (kind !== 'array') return ['typeof ', x, ` ${eq} ${JSON.stringify(kind)}`]
      // Array.isArray does not narrow readonly arrays; this is the same function, typed so that it does.
      this.e.out.addNamed(this.e.runtime('instances/Array'), 'isArray')
      return [negate ? '!' : '', 'isArray(', x, ')']
    })
    return negate ? join(' && ', tests) : tests.length === 1 ? tests[0] : ['(', join(' || ', tests), ')']
  }

  /**
   * An expression for a {@link Choice}: what `member` writes for the member that `x` is, where it writes anything, and
   * elsewhere what `otherwise` makes of the value, which stays as it is. `null` when `member` writes nothing at all.
   *
   * Next to a type parameter itself (only with `allowUnlawful`), TypeScript narrows a member that stays as it is as
   * well, to `A & string` for one, which a literal type such as `'none'` does not accept; so it is cast to `type`.
   */
  private choice<R>(
    shape: Layer<'Choice', R>,
    x: Doc,
    member: (inner: Part<R>, i: number) => Doc | null,
    otherwise: (value: Doc) => Doc,
    type?: () => Doc
  ): Doc | null {
    const [rest, ...branches] = [shape.rest, ...shape.cases.map(c => c.shape)].map(member)
    if (rest == null && branches.every(e => e == null)) return null
    const same = type != null && shape.rest[0].kind === 'TypeParam' ? ['(', x, ' as ', type(), ')'] : x
    return cond(
      shape.cases.map(c => this.is(x, c.kinds)),
      shape.cases.map((c, i) => branches[i] ?? otherwise(unchanged(same, c.kinds))),
      rest ?? otherwise(x)
    )
  }

  /**
   * An expression for a {@link Union}: a test for each member but the last, and what `member` writes for it given
   * the value, or `otherwise`. `null` when `member` writes nothing at all. `narrow` is how the value is handed on
   * in a member that TypeScript narrows `x` to; one that it does not is cast, to a type that `type` writes.
   */
  private union<R>(
    shape: Layer<'Union', R>,
    x: Doc,
    member: (inner: Part<R>, y: Doc) => Doc | null,
    otherwise: () => Doc,
    narrow = (y: Doc, k: (y: Doc) => Doc | null): Doc | null => this.narrowed(y, k),
    type = this.inDoc
  ): Doc | null {
    const written = shape.cases.map(c => {
      const write = (y: Doc): Doc | null => member(c.shape, y)
      return c.cast == null ? narrow(x, write) : this.cast(c, x, write, type)
    })
    if (written.every(e => e == null)) return null
    for (const decl of shape.enums) this.e.importEnum(decl)
    const branches = written.map(e => e ?? otherwise())
    const last = branches.pop()!
    // Without a tag, a test that comes to the same either way is left out.
    while (shape.tag == null && branches.length > 0 && text(branches.at(-1)!) === text(last)) branches.pop()
    if (branches.length === 0) return last
    return cond(
      branches.map((_, i) => this.test(x, shape, shape.cases[i])),
      branches,
      last
    )
  }

  /**
   * An expression for each element of a tuple. From a rest element on they are counted from the end, and TypeScript
   * needs to be told their types again.
   */
  private elems(shape: ShapeF_Tuple<unknown>, x: Doc, type = this.inDoc): Array<Doc> {
    const n = shape.elems.length
    const rest = shape.elems.findIndex(elem => elem.rest)
    return shape.elems.map((elem, i) => {
      if (rest < 0 || i < rest) return [x, `[${i}]`]
      const from =
        i === rest
          ? [x, `.slice(${[rest, ...(i === n - 1 ? [] : [i + 1 - n])].join(', ')})`]
          : [x, '[', x, `.length - ${n - i}]`]
      return ['(', from, ' as ', type(elem.type), ')']
    })
  }

  // map, contramap and imap -------------------------------------------------------------------------------------------

  /** The type at `node` that a conversion in direction `dir` ends at, or the one it starts from. */
  private side(type: Type, dir: Dir, end: boolean): Doc {
    return (dir === 'to') === end ? this.outDoc(type) : this.inDoc(type)
  }

  /**
   * The function that converts a type parameter in direction `dir`. The class at hand may not have it. `at` is the
   * type parameter, or for a type that is given the record parameter, that type and the index of one of the properties.
   */
  private fn(dir: Dir, at: Pick<TypeParam, 'type' | 'index'>): Doc {
    const param = this.fns[at.index][dir]
    if (param != null) return this.at(param, at.index)
    const { d, origin } = this
    const [position, missing, other] =
      dir === 'to'
        ? ['a covariant position', 'Contravariant', 'Covariant']
        : ['a contravariant position (a function parameter, or a type that consumes it)', 'Covariant', 'Contravariant']
    const { node } = at.type
    const where = `${overNames(origin, at.type)} occurs in ${position}`
    if (origin != null) throw new Mismatch(`${where}; ${origin.lacks}`, node, origin)
    const field = node.getFirstAncestorByKind(SyntaxKind.PropertySignature)
    const instead = this.e.variance(d.shape, at.index) === (produced | consumed) ? 'Invariant' : other
    const reason = this.keyed(at.index)
      ? `a derivation over ${groupAt(d, at.index).kind === 'several' ? 'several type parameters at once is Covariant in each' : 'a record parameter is Covariant in each of its properties'}, and ${d.typeName} is not`
      : `${d.typeName} has no ${missing} instance over it; derive ${instead} instead`
    throw new Mismatch(`${field == null ? '' : `Field "${field.getName()}": `}${where}, so ${reason}`, node, origin)
  }

  /** Whether the functions at hand convert every type parameter of `shape` in direction `dir`. */
  private can(shape: Shape, dir: Dir): boolean {
    return this.fns.every((fns, index) => {
      const v = this.e.variance(shape, index)
      const needs = dir === 'to' ? v : flip(v)
      return ((needs & produced) === 0 || fns.to != null) && ((needs & consumed) === 0 || fns.from != null)
    })
  }

  /** While `x` is narrowed by a test, write what the test guards. Closures written meanwhile do not rely on it. */
  private testing<T>(x: Doc, guarded: () => T): T {
    if (isName(x)) return guarded()
    this.tested.push(text(x))
    try {
      return guarded()
    } finally {
      this.tested.pop()
    }
  }

  /** The name of a parameter of a function field: its own, unless something else in reach has that name. */
  private param(name: string): string {
    const free = !reserved.has(name) && !this.scope.includes(name) && !/\d$/.test(name)
    return free && this.e.out.reserve(name) === name ? name : this.local(name.replace(/\d+$/, '') || 'x')
  }

  private branch(expr: Doc | null): Doc | null {
    return typeof expr === 'object' && expr != null && this.arrows.has(expr) ? ['(', expr, ')'] : expr
  }

  /**
   * An expression for `x` with every type parameter converted, or `null` when `x` would be returned unchanged. In
   * direction `to`, `x` is of the type as written and the result has them replaced; `from` is the other way around.
   * The parameters of a function are converted in the opposite direction to the function itself.
   */
  private readonly convert = folded<Convert>(layer => (x, dir) => {
    const from = (type: Type): Doc => this.side(type, dir, false)
    switch (layer.kind) {
      case 'Const':
        return null

      case 'TypeParam':
        return [this.fn(dir, layer), '(', x, ')']

      case 'Struct': {
        const parts: Array<Doc> = []
        for (const {
          name,
          optional,
          shape: [, convert]
        } of layer.fields) {
          if (name == null) {
            parts.push(['...', convert(x, dir) ?? x])
            continue
          }
          const fx = access(x, name)
          const e = optional ? this.testing(fx, () => convert(fx, dir)) : convert(fx, dir)
          if (e == null) continue
          const entry = [key(name), ': ', e]
          parts.push(optional ? ['...', cond([[fx, ' === undefined']], ['{}'], record([entry]))] : entry)
        }
        if (parts.length === 0) return null
        return record([['...', this.spread(layer, x, from)], ...parts])
      }

      case 'Tuple': {
        const xs = this.elems(layer, x, from)
        const elems = layer.elems.map(({ shape: [, convert] }, i) => convert(xs[i], dir))
        if (elems.every(e => e == null)) return null
        const items = elems.map((e, i) => [layer.elems[i].rest ? '...' : '', e ?? xs[i]])
        return ['(', list('[', items, ']'), ' satisfies ', this.side(layer.type, dir, true), ')']
      }

      case 'Choice':
        return this.testing(x, () =>
          this.choice(
            layer,
            x,
            ([, convert]) => this.branch(convert(x, dir)),
            value => value,
            () => this.side(layer.type, dir, true)
          )
        )

      case 'Union':
        return this.testing(x, () =>
          this.union(
            layer,
            x,
            ([, convert], y) => convert(y, dir),
            () => x,
            (y, k) => k(y),
            from
          )
        )

      case 'App':
        if (inert(shapeOf(layer))) return null
        // Without a function of the type over all of its arguments, one argument after the other.
        return (
          this.together(layer, x, dir) ??
          layer.args.reduce(
            (e, arg, i) =>
              this.apply(
                layer.type,
                arg,
                e,
                dir,
                layer.args.slice(0, i).map(earlier => earlier.target.paramIndex)
              ),
            x
          )
        )

      case 'Fn': {
        // Where a test has narrowed `x`, it is handed to a parameter first.
        const narrowed = this.tested.some(path => text(x).includes(path))
        const y = narrowed ? this.local('x') : x
        let fn: Doc
        if (layer.params == null) {
          fn = this.returns(layer.ret, [y, '(...args)'], dir, [['...args: Parameters<', this.inDoc(layer.type), '>']])
        } else {
          const names = layer.params.map(({ param }) => this.param(param.name))
          this.scope.push(...names)
          const params = layer.params.map(({ param }, i) => [
            `${param.rest ? '...' : ''}${names[i]}${param.optional ? '?' : ''}: `,
            this.side(param.type, dir, true)
          ])
          const args = layer.params.map(({ param, shape: [, convert] }, i) => [
            param.rest ? '...' : '',
            convert(names[i], opposite(dir)) ?? names[i]
          ])
          fn = this.returns(layer.ret, [y, list('(', args, ')')], dir, params)
          this.scope.length -= names.length
        }
        return narrowed ? ['(', y, ' => ', fn, ')(', x, ')'] : fn
      }
    }
  })

  /** The new function for a function field, given its result and the call of the old one. */
  private returns([ret, convert]: Part<Convert>, called: Doc, dir: Dir, params: Array<Doc>): Doc {
    const r = once(ret) ? called : this.local('r')
    const e = convert(r, dir) ?? r
    const statements = [
      ['const ', r, ' = ', called],
      ['return ', e]
    ]
    const fn = [list('(', params, ')'), ' => ', r === called ? body(e) : braces(statements)]
    this.arrows.add(fn)
    return fn
  }

  /**
   * `x` with one argument of its type converted: with the type's `map` when it produces what it is applied to, its
   * `contramap` when it consumes it, and its `imap` when it does both. For a type that does neither, or says nothing,
   * it is whichever the functions at hand allow.
   */
  private apply(type: Type, arg: ShapeF_Arg<Part<Convert>>, x: Doc, dir: Dir, done: Array<number>): Doc {
    const { target, shape: part } = arg
    let v = this.e.through(target)
    if (v === 0)
      v = this.can(part[0], dir) ? produced : this.can(part[0], opposite(dir)) ? consumed : produced | consumed
    switch (v) {
      case produced:
        // Never `f` itself: `Array.prototype.map` would hand it the index too.
        if (this.isArray('Covariant', target, type)) {
          return call([x, '.map', this.elementArg(arg.type, dir)], [this.mapper(part, dir, true)])
        }
        return call(this.callee('map', target, type, dir, done), [x, this.mapper(part, dir)])
      case consumed:
        return call(this.callee('contramap', target, type, dir, done), [x, this.mapper(part, opposite(dir))])
      default:
        return call(this.callee('imap', target, type, dir, done), [
          x,
          this.mapper(part, dir),
          this.mapper(part, opposite(dir))
        ])
    }
  }

  /**
   * The derivation of a type over all of its arguments at once, unless `@instance` directives say what the type has.
   * Those are about one type parameter each, and so never about a type that is given a record parameter whole.
   */
  private joint(shape: ShapeF_App<unknown>): Derivation | null {
    const tagged = shape.recordParams.length === 0 && shape.args.some(arg => this.e.supplied(arg.target))
    return shape.together == null || tagged ? null : shape.together()
  }

  /**
   * `x` converted by the one function that its type has over all of its parameters that are given something of the
   * derivation, or `null` when it has none that fits. That function takes an argument for each group of the type's
   * derivation: for a record parameter that the type is given whole, the record at hand; for one type parameter, a function
   * that converts what it is applied to; for several, a record of those. Two type parameters with a function each
   * are `bimap`, or `dimap` for a type that consumes the first.
   */
  private together(shape: Layer<'App', Convert>, x: Doc, dir: Dir): Doc | null {
    const ours = this.d
    const d = this.joint(shape)
    if (d == null || d.groups.length > 2) return null
    const vs = this.e.varianceOf(d)
    const at = (arg: ShapeF_Arg<unknown>): number => nameIndex(d, arg.target.paramIndex)
    for (const { group, paramIndex } of shape.recordParams) {
      // Nothing else converts a record parameter, so this is where a type that is not Covariant in its fields is found out.
      const start = nameIndex(d, paramIndex)
      const index = dir === 'to' ? group.names.findIndex((_, i) => (vs[start + i] & consumed) !== 0) : 0
      if (index >= 0) this.fn('from', { type: shape.type, index: group.start + index })
    }
    const typeArgs = this.typeArgs('map', shape.type, d, dir)
    const argsOf = (group: Group) => shape.args.filter(arg => group.indices.includes(arg.target.paramIndex))

    if (d.groups.length === 2 && d.groups.every(group => group.kind === 'one')) {
      if ((vs[1] & consumed) !== 0 || vs[0] === (produced | consumed)) return null
      const [first, second] = d.groups.map(group => argsOf(group)[0].shape)
      const method = (vs[0] & consumed) === 0 ? 'bimap' : 'dimap'
      return call(
        [this.e.ensureFunction(method, d), typeArgs],
        [x, this.mapper(first, method === 'bimap' ? dir : opposite(dir)), this.mapper(second, dir)]
      )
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
      return this.functions(argsOf(group), group.names, arg => this.mapper(arg.shape, dir))
    })
    return call([this.e.ensureFunction(d.groups.length === 1 ? 'map' : 'bimap', d), typeArgs], [x, ...fns])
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
  private typeArgs(method: Method, type: Type, d: Derivation, dir: Dir = 'to', done: ReadonlyArray<number> = []): Doc {
    type = bare(type)
    const args = type.kind === 'Ref' ? type.args : []
    // A type argument that is left to its default is not there to be written after mapping.
    if (args.length !== d.params.length) return ''
    const before = args.map((arg, i) => this.side(arg, dir, done.includes(i)))
    const after = d.indices.map(index => this.side(args[index], dir, true))
    const rest =
      method === 'reduce' || method === 'reduceRightLazy'
        ? [this.B]
        : method === 'traverse'
          ? [...after, this.R, this.O, this.E]
          : after
    return late(list('<', [...before, ...rest], '>'))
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
  private elementArg(type: Type, dir: Dir): Doc {
    if (!this.e.nameable(type)) return ''
    const written = this.side(type, dir, true)
    return text(written).length > maxElement ? '' : ['<', written, '>']
  }

  /**
   * The record of functions for a function of another type over several type parameters, which are named `names`,
   * one for each of `args`. It is the record at hand itself where they are its type parameters under the same names,
   * and for a type that is given the record parameter whole, which has no `args`.
   */
  private functions<R>(
    args: ReadonlyArray<ShapeF_Arg<Part<R>>>,
    names: ReadonlyArray<string>,
    write: (arg: ShapeF_Arg<Part<R>>) => Doc
  ): Doc {
    const ours = this.d
    if (args.length === 0) return this.uses('f')
    const [first] = args[0].shape
    const group = first.kind === 'TypeParam' ? groupAt(ours, first.index) : undefined
    const same =
      group?.kind === 'several' &&
      args.every(
        ({ shape: [shape] }, i) =>
          shape.kind === 'TypeParam' && groupAt(ours, shape.index) === group && ours.names[shape.index] === names[i]
      )
    if (same) return this.uses(this.holders[ours.groups.indexOf(group)])
    const entries = args.map((arg, i) => [key(names[i]), ': ', write(arg)])
    if (!entries.some(breaks)) return record(entries)
    return block(
      '{',
      entries.map((entry, i) => [entry, i === entries.length - 1 ? '' : ','])
    )
  }

  /**
   * The function to hand to another type's `map`, `contramap` or `imap`: the one at hand itself, unless it has to
   * be `wrapped`, or one that converts what that type is applied to.
   */
  private mapper([arg, convert]: Part<Convert>, dir: Dir, wrapped = false): Doc {
    if (arg.kind === 'TypeParam') {
      const fn = this.fn(dir, arg)
      return wrapped ? ['a => ', fn, '(a)'] : fn
    }
    const v = this.local('x')
    return [v, ' => ', body(convert(v, dir) ?? v)]
  }

  // reduce ------------------------------------------------------------------------------------------------------------

  /** Statements that fold every type parameter in `x` into the accumulator variable `b`, left to right. */
  private readonly reduce = folded<Reduce>(layer => (x, b) => {
    switch (layer.kind) {
      case 'Const':
        return []

      case 'TypeParam': {
        const f = this.f(layer)
        const set = [b, ' = ', [f, '(', b, ', ', x, ')']]
        // One that the record has no function for is passed over.
        return [this.keyed(layer.index) ? ['if (', f, ' !== undefined) ', set] : set]
      }

      case 'Struct':
        return layer.fields.flatMap(({ name, optional, shape: [, reduce] }) => {
          const fx = name == null ? x : access(x, name)
          const lines = reduce(fx, b)
          return optional && lines.length > 0 ? [when([fx, ' !== undefined'], lines)] : lines
        })

      case 'Tuple': {
        const xs = this.elems(layer, x)
        return layer.elems.flatMap(({ shape: [, reduce] }, i) => reduce(xs[i], b))
      }

      case 'Choice': {
        let lines = layer.rest[1](x, b)
        for (const {
          kinds,
          shape: [, reduce]
        } of layer.cases.toReversed()) {
          const inner = reduce(x, b)
          if (inner.length > 0) {
            lines = [when(this.is(x, kinds), inner, lines.length === 0 ? '}' : block('} else {', lines))]
          } else if (lines.length > 0) {
            lines = [when(this.is(x, kinds, true), lines)]
          }
        }
        return lines
      }

      case 'Union': {
        const member = (c: ShapeF_Case<Part<Reduce>>): Array<Doc> =>
          c.shape[1](c.cast == null ? x : ['(', x, ' as ', this.inDoc(c.cast), ')'], b)
        if (layer.tag == null) {
          // From the last member back: each test has those of the members after it as what it does otherwise.
          let lines: Array<Doc> = []
          for (const c of layer.cases.toReversed()) {
            const inner = member(c)
            if (c.when == null) lines = inner
            else if (inner.length === 0) {
              if (lines.length > 0) lines = [when(this.test(x, layer, c, true), lines)]
            } else {
              const chained = lines.length > 0 && c !== layer.cases.at(-2)
              const otherwise = lines.length === 0 ? '}' : chained ? ['} else ', lines] : block('} else {', lines)
              lines = [when(this.test(x, layer, c), inner, otherwise)]
            }
          }
          return lines
        }
        const members = layer.cases.flatMap(c => {
          const lines = member(c)
          return lines.length === 0 ? [] : [{ labels: this.labels(layer, c.values), lines: [...lines, 'break'] }]
        })
        return members.length === 0 ? [] : [switchOn(access(x, layer.tag), members)]
      }

      case 'App': {
        if (inert(shapeOf(layer))) return []
        const only = this.whole('Foldable', layer) == null ? layer.args[0] : undefined
        if (only != null && this.isArray('Foldable', only.target, layer.type)) {
          const [elem, reduce] = only.shape
          const v = elem.kind === 'TypeParam' ? 'a' : this.local('x')
          const lines = reduce(v, b)
          const head = ['for (const ', v, ' of ', x, ')']
          if (lines.length === 1 && !breaks(lines[0])) return [[head, ' ', lines[0]]]
          return lines.length === 0 ? [] : [block([head, ' {'], lines)]
        }
        return [[b, ' = ', this.delegate('reduce', layer, x, [b], arg => this.reducer(arg.shape))]]
      }

      case 'Fn': {
        if (layer.params?.length !== 0) throw this.needsArguments('Foldable', layer)
        const r = this.local('r')
        const lines = layer.ret[1](r, b)
        return lines.length === 0 ? [] : [block('{', [['const ', r, ' = ', x, '()'], ...lines])]
      }
    }
  })

  /** The function to hand to another type's `reduce`: `f` itself, or one that folds what it is applied to. */
  private reducer([arg, reduce]: Part<Reduce>): Doc {
    if (arg.kind === 'TypeParam' && !this.keyed(arg.index)) return this.uses('f')
    const b1 = this.local('b')
    const x1 = this.local('x')
    const head = `(${b1}, ${x1}) => `
    if (arg.kind === 'TypeParam') {
      const f = this.f(arg)
      return [head, cond([[f, ' === undefined']], [b1], [f, `(${b1}, ${x1})`])]
    }
    const { before, value } = returning(reduce(x1, b1), b1)
    if (before.length === 0 && !breaks(value)) return [head, value]
    return block([head, '{'], [...before, ['return ', value]])
  }

  private needsArguments(cls: Class, shape: Layer<'Fn'>): Unsupported {
    const name = overNames(this.origin, ...this.d.over)
    const where = shape.params?.some(param => param.shape[0].kind !== 'Const')
      ? 'a function parameter (a contravariant position)'
      : 'the result of a function that takes parameters'
    return new Unsupported(`${name} occurs in ${where}; ${cls} cannot be derived`, shape.type.node, this.origin)
  }

  // reduceRightLazy -----------------------------------------------------------------------------------------------

  /**
   * `rest` is written out where it is used. One that is not a name, and is used more than once, is given a name
   * first, so that the generated code does not double with every optional field.
   */
  private shared(rest: Rest, write: (rest: Rest) => Doc | null): Doc | null {
    if (isName(rest.fn)) return write(rest)
    const name = this.local('rest')
    const at = { fn: cell(name), value: cell(`${name}()`) }
    const doc = write(at)
    if (doc == null) return null
    if (count(doc, at.fn) + count(doc, at.value) > 1) return bind(name, doc, rest.fn)
    at.fn.doc = rest.fn
    at.value.doc = rest.value
    return doc
  }

  /** The fields of an object, or the elements of a tuple, each as a fold that is given what folds those after it. */
  private parts(shape: Layer<'Struct' | 'Tuple', Right>, x: Doc): Array<(rest: Rest) => Doc | null> {
    if (shape.kind === 'Tuple') {
      const xs = this.elems(shape, x)
      return shape.elems.map(
        ({ shape: [, right] }, i) =>
          (rest: Rest) =>
            right(xs[i], rest)
      )
    }
    return shape.fields.map(({ name, optional, shape: [, right] }) => (rest: Rest) => {
      const fx = name == null ? x : access(x, name)
      if (!optional) return right(fx, rest)
      return this.shared(rest, k => {
        const e = this.narrowed(fx, y => right(y, k))
        return e == null ? null : cond([[fx, ' === undefined']], [k.value], e)
      })
    })
  }

  /** Fold one part after the other, each with the fold of those after it as its `rest`. */
  private sequence(parts: Array<(rest: Rest) => Doc | null>, rest: Rest): Doc | null {
    let e: Doc | null = null
    for (const part of parts.toReversed()) e = part(e == null ? rest : lazy(e)) ?? e
    return e
  }

  /**
   * The body of `reduceRightLazy`, for the type or for one member of its union. An object with a few fields is one
   * nested expression, `f(() => f(b, y), x)`. With more of them, or where one may be absent, or its function may
   * be, and so needs what follows it twice, the folds get names instead, last field first.
   */
  private steps(shape: Shape, x: Doc): Array<Doc> {
    // With anything to fold, `self` is used.
    const or = (e: Doc | null, otherwise: Doc): Doc => {
      if (e != null) this.uses('self')
      return e ?? otherwise
    }
    // The top of the shape is written here; the parts under it are folded as anywhere else.
    const layer = mapShapeF<Shape, Part<Right>>(shape, part => [part, this.right(part)])
    if (layer.kind !== 'Struct' && layer.kind !== 'Tuple')
      return [['return ', or(this.right(shape)(x, named('b')), 'b()')]]
    const inner = layer.kind === 'Struct' ? layer.fields : layer.elems.filter(elem => elem.shape[0].kind !== 'Const')
    // The last one is followed by `b`, which has a name already.
    const twice = inner.slice(0, -1).some(part => {
      const [of] = part.shape
      return (
        ('optional' in part && part.optional) ||
        of.kind === 'Choice' ||
        of.kind === 'Union' ||
        (of.kind === 'TypeParam' && this.keyed(of.index))
      )
    })
    if (inner.length <= 3 && !twice) return [['return ', or(this.sequence(this.parts(layer, x), named('b')), 'b()')]]

    const lines: Array<Doc> = []
    let rest = 'b'
    let e: Doc | null = null
    for (const part of this.parts(layer, x).toReversed()) {
      if (e != null) {
        rest = this.local('rest')
        lines.push(['const ', rest, ' = () => ', body(e)])
      }
      e = part(named(rest))
    }
    return [...lines, ['return ', or(e, `${rest}()`)]]
  }

  /**
   * An expression for the lazy right fold of the type parameters in `x`, or `null` when it has none. `rest` is
   * an expression for the function that folds what comes after `x`; nothing after one is looked at until `f` calls it.
   */
  private readonly right = folded<Right>(layer => (x, rest) => {
    switch (layer.kind) {
      case 'Const':
        return null

      case 'TypeParam': {
        const f = this.f(layer)
        if (!this.keyed(layer.index)) return call(f, [rest.fn, x])
        // One that the record has no function for is passed over.
        return this.shared(rest, k => cond([[f, ' === undefined']], [k.value], call(f, [k.fn, x])))
      }

      case 'Struct':
      case 'Tuple':
        return this.sequence(this.parts(layer, x), rest)

      case 'Choice':
        return this.shared(rest, k =>
          this.choice(
            layer,
            x,
            ([, right]) => this.narrowed(x, y => right(y, k)),
            () => k.value
          )
        )

      case 'Union':
        return this.shared(rest, k =>
          this.union(
            layer,
            x,
            ([, right], y) => right(y, k),
            () => k.value
          )
        )

      case 'App':
        if (inert(shapeOf(layer))) return null
        return this.delegate('reduceRightLazy', layer, x, [rest.fn], arg => this.righter(arg.shape))

      case 'Fn': {
        if (layer.params?.length !== 0) throw this.needsArguments('Foldable', layer)
        const [ret, right] = layer.ret
        if (once(ret)) return right([x, '()'], rest)
        const r = this.local('r')
        const e = right(r, rest)
        return e == null ? null : bind(r, e, [x, '()'])
      }
    }
  })

  /** The function to hand to another type's `reduceRightLazy`: `f` itself, or one that folds what it is applied to. */
  private righter([arg, right]: Part<Right>): Doc {
    if (arg.kind === 'TypeParam' && !this.keyed(arg.index)) return this.uses('f')
    const k = this.local('rest')
    const v = this.local('x')
    return [`(${k}, ${v}) => `, right(v, named(k)) ?? `${k}()`]
  }

  // traverse ----------------------------------------------------------------------------------------------------------

  private of(type: Doc, x: Doc): Doc {
    return call(['F.of', list('<', [type, this.R, this.O, this.E], '>')], [x])
  }

  /**
   * The effects of a struct or a tuple, to combine left to right with `product`. `bind` adds one and returns the name
   * of its result. `map` is what `build` rebuilds from the results, inside the applicative, or `null` without any
   * effect; its type is `type`, or the mapped type of the shape.
   */
  private effects(shape: Layer<'Struct' | 'Tuple'>, type: Doc | null) {
    const effects: Array<Doc> = []
    const vars: Array<string> = []
    return {
      bind: (e: Doc): string => {
        effects.push(e)
        return vars[vars.push(this.local('v')) - 1]
      },
      map: (build: () => Doc): Doc | null => {
        if (effects.length === 0) return null
        const all = effects.reduce((acc, e) => call('F.product', [acc, e]))
        const pattern = vars.reduce((acc, v) => `[${acc}, ${v}]`)
        return call('F.map', [all, [`(${pattern}): `, type ?? this.outDoc(shape.type), ' => ', body(build())]])
      }
    }
  }

  /**
   * An expression that runs `f` at every type parameter in `x` and rebuilds it inside the applicative, or `null`
   * when `x` has none.
   *
   * `Kind<F, ...>` is invariant in its last argument for an abstract `F`, so the expression's type must be exact:
   * `type` when given, otherwise the mapped type of the shape's own syntax node. Where an expression is of a
   * narrower type than asked for, such as one member of a union, it is cast: every applicative is covariant.
   */
  private readonly traverse = folded<Traverse>(layer => (x, type) => {
    const exact = (e: Doc): Doc => (type == null ? e : ['(', e, ' as ', this.kind(type), ')'])
    switch (layer.kind) {
      case 'Const':
        return null

      case 'TypeParam':
        return exact([this.f(layer), '(', x, ')'])

      case 'Struct': {
        const effects = this.effects(layer, type)
        const parts: Array<Doc> = []
        for (const field of layer.fields) {
          const [, traverse] = field.shape
          if (field.name == null) {
            const e = traverse(x, null) ?? this.of(this.outDoc(field.type), x)
            parts.push(`...${effects.bind(e)}`)
            continue
          }
          const fx = access(x, field.name)
          if (!field.optional) {
            const e = traverse(fx, null)
            if (e != null) parts.push(`${key(field.name)}: ${effects.bind(e)}`)
            continue
          }
          const present = this.outDoc(field.type)
          const optional = orUndefined(present)
          const e = this.narrowed(fx, y => traverse(y, optional))
          if (e == null) continue
          const absent = [fx, ' === undefined']
          const v = effects.bind(cond([absent], [this.of(optional, 'undefined')], e))
          // Whether the property is there is decided on the input, as in `map`, not on what `f` returned; so the
          // result is said to be what it is when the property is there, which exactOptionalPropertyTypes asks for.
          parts.push(['...', cond([absent], ['{}'], record([[`${key(field.name)}: ${v} as `, present]]))])
        }
        return effects.map(() => record([['...', this.spread(layer, x)], ...parts]))
      }

      case 'Tuple': {
        const effects = this.effects(layer, type)
        const xs = this.elems(layer, x)
        const elems = layer.elems.map(({ rest, shape: [, traverse] }, i) => {
          const e = traverse(xs[i], null)
          return [rest ? '...' : '', e == null ? xs[i] : effects.bind(e)]
        })
        return effects.map(() => list('[', elems, ']'))
      }

      case 'Choice': {
        const wide = type ?? this.outDoc(layer.type)
        return this.choice(
          layer,
          x,
          ([inner, traverse], i) => (i > 0 && inner.kind === 'Const' ? null : this.narrowed(x, y => traverse(y, wide))),
          value => this.of(wide, value),
          () => wide
        )
      }

      case 'Union': {
        const wide = type ?? this.outDoc(layer.type)
        return this.union(
          layer,
          x,
          ([, traverse], y) => traverse(y, wide),
          () => this.of(wide, x)
        )
      }

      case 'App':
        if (inert(shapeOf(layer))) return null
        return exact(this.delegate('traverse', layer, x, [], arg => this.traverser(arg)))

      case 'Fn': {
        if (layer.params?.length !== 0) throw this.needsArguments('Traversable', layer)
        const r = this.local('r')
        const e = layer.ret[1](r, null)
        if (e == null) return null
        // Run the function now, and hand back one that returns the traversed result.
        const v = this.local('v')
        const result = type ?? ['(', this.outDoc(layer.type), ')']
        return bind(r, call('F.map', [e, [`(${v}): `, result, ` => () => ${v}`]]), [x, '()'])
      }
    }
  })

  /** The function to hand to another type's `traverse`: the one for a type parameter itself, or one that traverses what it is applied to. */
  private traverser({ type, shape: [arg, traverse] }: ShapeF_Arg<Part<Traverse>>): Doc {
    if (arg.kind === 'TypeParam') return this.f(arg)
    const v = this.local('x')
    return [v, ' => ', traverse(v, null) ?? this.of(this.outDoc(type), v)]
  }

  /**
   * The derivation of a type over all of its arguments that mention one, whose `reduce` or `traverse` is the only way
   * to fold or traverse several of them in the order of the fields; `null` for a type with one such argument.
   */
  private whole(cls: Class, shape: ShapeF_App<unknown>): Derivation | null {
    const all = this.joint(shape)
    if (all != null || shape.args.length === 1) return all
    const tagged = shape.args.some(arg => this.e.supplied(arg.target))
    throw new DeriveError(
      `"${typeText(shape.type)}" mentions the ${this.d.groups[0].kind === 'recordParam' ? 'properties' : 'type parameters'} that this derivation is over in ${shape.args.length} of its type arguments. ${cls} can be derived through such a type only when it is one of your own${tagged ? ' and no @instance directive is about it' : ''}: the instances over one type parameter each would visit the values of one argument before those of the next, whatever the order of the fields`,
      shape.type.node,
      this.origin
    )
  }
}
