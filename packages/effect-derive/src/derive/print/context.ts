/**
 * The function being written, as the four printers see it: its names and type parameters, what it has used so far,
 * and the code that all of them write the same way. For example:
 *
 *     f.a                                   the function for a type parameter (at, f)
 *     typeof x === "string" ? ... : ...     telling the members of a union apart (is, test, choice, union)
 *     (x1 => ...)(self.a as Leaf<A>)        naming a value that is cast or narrowed (given, narrowed)
 *     mapTree<A, B>(self.left, f)           calling the function of another type (callee, delegate, typeArgs)
 *
 * One context is made for one function, and every printer that works on that function is handed it.
 */

import { overNames } from '../analyze.ts'
import { block, breaks, call, cell, cond, count, type Doc, join, late, list, text } from '../Doc.ts'
import type { Emitter } from '../emit.ts'
import { DeriveError, Unsupported } from '../errors.ts'
import { bare, type Origin, typeDoc, typeText } from '../lower.ts'
import type { ShapeF_App, ShapeF_Arg, ShapeF_Case, ShapeF_Tuple, ShapeF_Union } from '../Shape.derived.ts'
import { type Derivation, groupAt, type RuntimeKind, type Target, type TypeParam } from '../Shape.ts'
import type { Type } from '../Type.ts'
import { access, bind, body, type Dir, isName, key, type Layer, type Part, record } from './common.ts'
import { type Class, classOf, fresh, type Method } from './vocabulary.ts'

/** Whether an expression has a function in it. */
function closes(expr: Doc): boolean {
  return text(expr).includes('=>')
}

/** A value known to be one of `kinds`, as an expression: the literal when there is only one, otherwise `x`. */
function unchanged(x: Doc, kinds: Array<RuntimeKind>): Doc {
  return kinds.length === 1 && (kinds[0] === 'null' || kinds[0] === 'undefined') ? kinds[0] : x
}

export class Context {
  readonly e: Emitter
  readonly d: Derivation
  /** The names of type parameters in reach, which one that the function declares may therefore not have. */
  private readonly taken: Array<string>
  /** How many local variables the function has, each of which has its number in its name. */
  private locals = 0
  /** The output type parameter of a function over one type parameter, which is the accumulator's in `reduce`. */
  readonly B: string
  /** The applicative's parameters in `traverse`. */
  readonly R: string
  readonly O: string
  readonly E: string
  readonly F: string
  /** The type parameter that the output type has in place of each one the function is over, as `over` lists them. */
  outs: Array<string> = []
  /** The parameter of the function that is the argument for each group of the derivation. */
  readonly holders = ['f', 'g']
  /** The parameters of the function that its body uses. */
  readonly used = new Set<string>()
  /**
   * The traversal in `F` of each built-in type or supplied instance that the function uses, by the expression for
   * it: a constant declared once, outside the function `go` that calls it at every node.
   */
  readonly hoisted = new Map<string, { name: string; traversal: Doc }>()

  // The rest of the state is for `convert.ts` alone.

  /**
   * The parameter of the function that converts each type parameter, by direction: `map` has one, `contramap` the
   * other and `imap` both. It is the function itself, or the record that has it ({@link at}).
   */
  fns: Array<{ to?: string; from?: string }> = []
  /** Property paths that a test around the code being written has narrowed, which a closure does not see. */
  readonly tested: Array<string> = []
  /** Parameters of the function fields being written, innermost last. */
  readonly scope: Array<string> = []
  /** Function expressions written so far, which need parentheses as a branch of a conditional. */
  readonly arrows = new WeakSet<object>()

  constructor(emitter: Emitter, d: Derivation, taken: Array<string>) {
    this.e = emitter
    this.d = d
    this.taken = taken
    this.B = this.typeParam('B')
    this.R = this.typeParam('R')
    this.O = this.typeParam('O')
    this.E = this.typeParam('E')
    this.F = this.typeParam('F')
  }

  // Names and types ---------------------------------------------------------------------------------------------------

  /** A type parameter name that the type's own parameters, and earlier calls, do not use. */
  typeParam(base: string): string {
    const picked = fresh(base, this.taken)
    this.taken.push(picked)
    return picked
  }

  local(base: string): string {
    return `${base}${++this.locals}`
  }

  inDoc = (type: Type): Doc => this.e.inDoc(type)

  /** A type after mapping: each type parameter the function is over replaced by its output one. */
  outDoc(type: Type): Doc {
    this.e.importNamesIn(type)
    return typeDoc(type, param => {
      const to = this.outs[this.d.over.indexOf(param)]
      return to == null ? undefined : { doc: to, level: 4 }
    })
  }

  /** The type at `node` that a conversion in direction `dir` ends at, or the one it starts from. */
  side(type: Type, dir: Dir, end: boolean): Doc {
    return (dir === 'to') === end ? this.outDoc(type) : this.inDoc(type)
  }

  get origin(): Origin | undefined {
    return this.d.declared.origin
  }

  kind(target: Doc): Doc {
    return late([this.e.runtimeType('HKT', 'Kind'), list('<', [this.F, this.R, this.O, this.E, target], '>')])
  }

  /** A parameter of the function, where the body uses it. */
  uses(param: string): string {
    this.used.add(param)
    return param
  }

  /** Whether the function for the type parameter at `index` is in a record, under its name. */
  keyed(index = 0): boolean {
    return groupAt(this.d, index).kind !== 'one'
  }

  /** The function for the type parameter at `index`, which the parameter `param` is, or has under its name. */
  at(param: string, index: number): Doc {
    return this.keyed(index) ? access(this.uses(param), this.d.names[index]) : this.uses(param)
  }

  /** The function for a type parameter in `reduce`, `reduceRightLazy` and `traverse`. */
  f(at: TypeParam): Doc {
    return this.at('f', at.index)
  }

  // Telling the members of a union apart, and naming what is narrowed ---------------------------------------------------

  /** The `case` labels of one member of a union, or `default` for the member that is whatever the others are not. */
  labels(shape: ShapeF_Union<unknown>, values: Array<string>): Array<string> {
    for (const decl of shape.enums) this.e.importEnum(decl)
    return values.length === 0 ? ['default:'] : values.map(v => `case ${v}:`)
  }

  /** The test for `x` being the member `c` of a union; with `negate`, and without a tag, for its being a later one. */
  test(x: Doc, shape: ShapeF_Union<unknown>, c: ShapeF_Case<unknown>, negate = false): Doc {
    if (c.when != null) return this.is(access(x, c.when.prop), c.when.kinds, c.when.present !== negate)
    const tests = c.values.map(v => [access(x, shape.tag!), ' === ', v])
    return tests.length === 1 ? tests[0] : ['(', join(' || ', tests), ')']
  }

  /** A test for `x` being one of `kinds` at runtime, or with `negate` none of them. */
  is(x: Doc, kinds: Array<RuntimeKind>, negate = false): Doc {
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
   * What `write` makes of `value`, or `null` when that is nothing. A value that is not a name already is handed to a
   * function parameter when `keep` says so of what was written, given how often that mentions the value. Otherwise
   * `inline` is written wherever the value is mentioned.
   */
  given(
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

  /** Narrowing a property path such as `self.a.b` does not carry into closures, which get the narrowed value by name. */
  narrowed(x: Doc, k: (x: Doc) => Doc | null): Doc | null {
    return this.given(x, k, closes)
  }

  /**
   * The value to spread when rebuilding a struct. Optional fields that are rebuilt are hidden from its type first, as
   * are those of an intersection member that is rebuilt whole: otherwise the result would be typed as possibly
   * keeping the old value.
   */
  spread(shape: Layer<'Struct'>, x: Doc, type = this.inDoc): Doc {
    const rebuilt = shape.fields.flatMap((field): Array<Doc> => {
      if (field.name == null) return [['keyof ', type(field.type)]]
      return field.optional && field.shape[0].kind !== 'Const' ? [JSON.stringify(field.name)] : []
    })
    return rebuilt.length === 0 ? x : ['(', x, ' as Omit<typeof ', x, ', ', join(' | ', rebuilt), '>)']
  }

  /**
   * An expression for a {@link Choice}: what `member` writes for the member that `x` is, where it writes anything, and
   * elsewhere what `otherwise` makes of the value, which stays as it is. `null` when `member` writes nothing at all.
   *
   * Next to a type parameter itself (only with `allowUnlawful`), TypeScript narrows a member that stays as it is as
   * well, to `A & string` for one, which a literal type such as `'none'` does not accept; so it is cast to `type`.
   */
  choice<R>(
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
  union<R>(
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
  elems(shape: ShapeF_Tuple<unknown>, x: Doc, type = this.inDoc): Array<Doc> {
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

  // Calling the function of another type --------------------------------------------------------------------------------

  /** Whether `target` is an array that no `@instance` directive is about, so that it can be looped over. */
  isArray(cls: Class, target: Target, type: Type): boolean {
    const resolved = this.e.resolve(cls, target, type, this.origin)
    return resolved.kind === 'instance' && resolved.array
  }

  /**
   * An expression for the function of `target` that does what `method` does to a value of the type at `node`. One
   * that is generated is given its type arguments ({@link typeArgs}): `dir` is the direction of a conversion, and
   * `done` the type arguments that earlier calls have converted already.
   */
  callee(method: Method, target: Target, type: Type, dir: Dir = 'to', done: ReadonlyArray<number> = []): Doc {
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
  delegate<R>(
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
   * The derivation of a type over all of its arguments at once, unless `@instance` directives say what the type has.
   * Those are about one type parameter each, and so never about a type that is given a record parameter whole.
   */
  joint(shape: ShapeF_App<unknown>): Derivation | null {
    const tagged = shape.recordParams.length === 0 && shape.args.some(arg => this.e.supplied(arg.target))
    return shape.together == null || tagged ? null : shape.together()
  }

  /**
   * The derivation of a type over all of its arguments that mention one, whose `reduce` or `traverse` is the only way
   * to fold or traverse several of them in the order of the fields; `null` for a type with one such argument.
   */
  whole(cls: Class, shape: ShapeF_App<unknown>): Derivation | null {
    const all = this.joint(shape)
    if (all != null || shape.args.length === 1) return all
    const tagged = shape.args.some(arg => this.e.supplied(arg.target))
    throw new DeriveError(
      `"${typeText(shape.type)}" mentions the ${this.d.groups[0].kind === 'recordParam' ? 'properties' : 'type parameters'} that this derivation is over in ${shape.args.length} of its type arguments. ${cls} can be derived through such a type only when it is one of your own${tagged ? ' and no @instance directive is about it' : ''}: the instances over one type parameter each would visit the values of one argument before those of the next, whatever the order of the fields`,
      shape.type.node,
      this.origin
    )
  }

  /**
   * The record of functions for a function of another type over several type parameters, which are named `names`,
   * one for each of `args`. It is the record at hand itself where they are its type parameters under the same names,
   * and for a type that is given the record parameter whole, which has no `args`.
   */
  functions<R>(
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
   * The type arguments for a call of what `d` has for `method`, on a value of the type at `node`: those of the type,
   * then what the call puts in place of the ones `d` is over, or the accumulator's type, and for `traverse` the
   * applicative's. A conversion in direction `dir` starts from the type as written, or ends at it, and the type
   * arguments at `done` have been converted by earlier calls.
   *
   * TypeScript would infer them, but at a cost that grows with the family: in one of 150 types that refer to one
   * another it takes most of a minute to check the calls without them, and a fifth of a second with.
   */
  typeArgs(method: Method, type: Type, d: Derivation, dir: Dir = 'to', done: ReadonlyArray<number> = []): Doc {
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

  /** The error for a function field that `reduce`, `reduceRightLazy` or `traverse` would have to call with arguments. */
  needsArguments(cls: Class, shape: Layer<'Fn'>): Unsupported {
    const name = overNames(this.origin, ...this.d.over)
    const where = shape.params?.some(param => param.shape[0].kind !== 'Const')
      ? 'a function parameter (a contravariant position)'
      : 'the result of a function that takes parameters'
    return new Unsupported(`${name} occurs in ${where}; ${cls} cannot be derived`, shape.type.node, this.origin)
  }
}
