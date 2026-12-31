/**
 * The state of the generated function that is being written, and the helpers that depend on that state.
 *
 * `Printer` creates one {@link Context} for each function, and passes it to the printer module that writes the body.
 * The context holds the names and the type parameters of the function, and records what the body has used so far. It
 * also writes the code that all three printers write in the same way. For example:
 *
 *     f.a                                   the function for a type parameter (functionAt, functionFor)
 *     typeof x === "string" ? ... : ...     telling the members of a union apart (kindTest, memberTest, choice, union)
 *     (x1 => ...)(self.a as Leaf<A>)        naming a value that is cast or narrowed (named)
 *     mapTree<A, B>(self.left, f)           calling the function of another type (callee, delegate, typeArgs)
 */

import { overNames } from '../Analyzer.ts'
import {
  type Code,
  call,
  code,
  conditional,
  entry,
  loose,
  member,
  named,
  objectOf,
  op,
  raw,
  sameAs,
  separated,
  variable
} from '../Code.ts'
import { type Doc, join, late, list } from '../Doc.ts'
import type { Emitter } from '../Emitter.ts'
import { DeriveError } from '../errors.ts'
import { type Origin, typeDoc, typeText, withoutParens } from '../lower.ts'
import type { ShapeF_App, ShapeF_Arg, ShapeF_Case, ShapeF_Tuple, ShapeF_Union } from '../Shape.derived.ts'
import { type Derivation, groupAt, type Literal, type RuntimeKind, type Target, type TypeParam } from '../Shape.ts'
import type { Type } from '../Type.ts'
import type { Dir, Layer, Part } from './common.ts'
import { type Class, classOf, fresh, type Method, type OptionFn, overGroups } from './vocabulary.ts'

/**
 * Writes a value that is known to be one of `kinds` at runtime. When the only kind is `null` or `undefined`, the
 * literal is written. Otherwise the expression `x` is written.
 */
function unchanged(x: Code, kinds: Array<RuntimeKind>): Code {
  return kinds.length === 1 && (kinds[0] === 'null' || kinds[0] === 'undefined') ? variable(kinds[0]) : x
}

/** The state of one generated function while it is being written. See the top of this file. */
export class Context {
  readonly emitter: Emitter
  /** The derivation that the function is generated from. */
  readonly d: Derivation
  /**
   * The type parameter names that are already in use. A type parameter that the function declares must have a different
   * name.
   */
  private readonly taken: Array<string>
  /**
   * The number of local variables created so far. Each local variable ends in the next number (`x1`, `v2`), so no two
   * of them have the same name.
   */
  private locals = 0
  /**
   * The name of the output type parameter of a function over one type parameter: the `B` of `mapList<A, B>`. In
   * `reduce` it is the type of the accumulator.
   */
  readonly B: string
  /**
   * The names of the type parameters that only `traverse` declares. `R`, `O` and `E` are passed through to the
   * applicative, as in `Kind<F, R, O, E, B>`. `F` is the type parameter for the TypeLambda of the applicative.
   */
  readonly R: string
  readonly O: string
  readonly E: string
  readonly F: string
  /**
   * The output type parameters. For each type parameter that the function is over, in the order of `d.over`, this is
   * the name of the type parameter that replaces it in the output type. For `mapList<A, B>` it is `['B']`.
   */
  outputTypeParams: Array<string> = []
  /**
   * The names of the parameters that take the functions: `f` for the first group of the derivation, and `g` for the
   * second.
   */
  readonly groupParams = ['f', 'g']
  /**
   * The parameters that the body of the function uses. `Printer` declares every other parameter with a leading
   * underscore.
   */
  readonly used = new Set<string>()
  /**
   * The traversals of built-in types and of supplied instances that `traverse` uses, by the `id` of the instance. Each
   * one is applied to the applicative once, in a constant that is declared outside the inner function `go`. Otherwise
   * `go` would apply it again at every node.
   *
   *     const traverseArrayF = traverseArray(F)
   */
  readonly hoisted = new Map<string, { name: string; traversal: Doc }>()

  // The fields below are used by `map.ts` only.

  /**
   * For each type parameter that the function is over, the names of the parameters that convert it, by direction. `map`
   * has `{ to: 'f' }`, `contramap` has `{ from: 'f' }`, and `imap` has `{ to: 'to', from: 'from' }`. When a
   * direction is missing, the class has no function that converts in that direction. The named parameter is the
   * converting function itself, or a record that holds it under the name of the type parameter (see
   * {@link Context.functionAt}).
   */
  converters: Array<{ to?: string; from?: string }> = []
  /**
   * The expressions, such as `self.a.b`, that an enclosing test has narrowed. TypeScript does not carry that
   * narrowing into a closure, so a closure that is written inside the test must be given the narrowed value by name.
   */
  readonly tested: Array<Code> = []
  /** The parameter names of the function fields that enclose the code being written, innermost last. */
  readonly scope: Array<string> = []

  constructor(emitter: Emitter, d: Derivation, taken: Array<string>) {
    this.emitter = emitter
    this.d = d
    this.taken = taken
    this.B = this.freshTypeParam('B')
    this.R = this.freshTypeParam('R')
    this.O = this.freshTypeParam('O')
    this.E = this.freshTypeParam('E')
    this.F = this.freshTypeParam('F')
  }

  // Names and types ---------------------------------------------------------------------------------------------------

  /**
   * Returns a type parameter name that is not in use yet, and marks it as used. The name is `base`, or `base` with a
   * number after it when `base` is taken: `B`, then `B1`.
   */
  freshTypeParam(base: string): string {
    const picked = fresh(base, this.taken)
    this.taken.push(picked)
    return picked
  }

  /**
   * Returns a new local variable name: `base` followed by a number that no other local variable of the function has
   * (`x1`, `v2`).
   */
  freshLocal(base: string): string {
    return this.emitter.out.local(`${base}${++this.locals}`)
  }

  /**
   * Writes a type as the user wrote it, before any type parameter is replaced, and imports the names that it mentions.
   */
  inputType = (type: Type): Doc => this.emitter.typeAsWritten(type)

  /**
   * Writes a type as it is after mapping. Each type parameter that the function is over is replaced by its output type
   * parameter, so `Tree<A>` becomes `Tree<B>`.
   */
  outputType(type: Type): Doc {
    this.emitter.importNamesIn(type)
    return typeDoc(type, param => {
      const to = this.outputTypeParams[this.d.over.indexOf(param)]
      return to == null ? undefined : { doc: to, level: 4 }
    })
  }

  /**
   * Writes the type that a value has before it is converted in direction `dir`. A conversion `to` starts from the type
   * as the user wrote it, and a conversion `from` starts from the output type.
   */
  typeBefore(type: Type, dir: Dir): Doc {
    return dir === 'to' ? this.inputType(type) : this.outputType(type)
  }

  /** Writes the type that a value has after it is converted in direction `dir`. */
  typeAfter(type: Type, dir: Dir): Doc {
    return dir === 'to' ? this.outputType(type) : this.inputType(type)
  }

  get origin(): Origin | undefined {
    return this.d.declared.origin
  }

  /** Writes the type of a value of type `target` inside the applicative: `Kind<F, R, O, E, target>`. */
  kindOf(target: Doc): Doc {
    return late([this.emitter.runtimeType('HKT', 'Kind'), list('<', [this.F, this.R, this.O, this.E, target], '>')])
  }

  /** Records that the body uses the parameter `param` of the function, and returns its name. */
  useParam(param: string): string {
    this.used.add(param)
    return param
  }

  /**
   * Returns whether the function for the type parameter at `index` is passed inside a record, under the name of the
   * type parameter (`f.A`), and not as a parameter of its own (`f`).
   */
  keyed(index = 0): boolean {
    return groupAt(this.d, index).kind !== 'one'
  }

  /**
   * Writes the function for the type parameter at `index`, given the parameter `param` that carries it: `f` when
   * `param` is the function itself, or `f.A` when `param` is a record of functions.
   */
  functionAt(param: string, index: number): Code {
    const carrier = variable(this.useParam(param))
    return this.keyed(index) ? member(carrier, this.d.names[index]) : carrier
  }

  /**
   * Writes the function for a type parameter in `reduce` and `traverse`. The parameter that carries it is `f` for the
   * first group of the derivation and `g` for the second: `f`, or `g.Expr` in a record.
   */
  functionFor(typeParam: TypeParam): Code {
    const group = this.d.groups.indexOf(groupAt(this.d, typeParam.index))
    return this.functionAt(this.groupParams[group], typeParam.index)
  }

  // Telling the members of a union apart, and naming what is narrowed -------------------------------------------------

  /**
   * Writes one value of a tag, for a comparison with the tag: `"Lit"`, or `Kind.Leaf` for a member of an enum. The
   * enum is imported as a value, and the member is written after the local name of that import.
   */
  private tagValue(value: Literal): Doc {
    return value.enum == null ? value.text : [this.emitter.importEnum(value.enum), '.', value.text]
  }

  /**
   * Returns the `case` labels for one member of a union with a tag, one label for each value of the tag. A member
   * without values covers every value that the other members do not have, and gets `default:`.
   */
  labels(values: ReadonlyArray<Literal>): Array<Doc> {
    return values.length === 0 ? ['default:'] : values.map(value => ['case ', this.tagValue(value), ':'])
  }

  /**
   * Writes the test for `x` being the member `c` of a union. For a union with a tag, the test compares the tag: `x.type
   * === "Lit"`. For a union without a tag, it tests the property that tells the member apart from the others. `negate`
   * is for a union without a tag only: it inverts the test, which then says that `x` is one of the members after `c`.
   */
  memberTest(x: Code, shape: ShapeF_Union<unknown>, c: ShapeF_Case<unknown>, negate = false): Code {
    if (c.when != null) return this.kindTest(member(x, c.when.prop), c.when.kinds, c.when.present !== negate)
    const tests = c.values.map(value => op`${member(x, shape.tag!)} === ${raw(this.tagValue(value))}`)
    return tests.length === 1 ? tests[0] : code`(${loose(separated(' || ', tests))})`
  }

  /**
   * Writes a runtime test for `x` being one of `kinds` (`typeof x === "string"`, `x === null`, `isArray(x)`). With
   * `negate`, the test is for `x` being none of them.
   */
  kindTest(x: Code, kinds: Array<RuntimeKind>, negate = false): Code {
    const eq = negate ? '!==' : '==='
    const tests = kinds.map(kind => {
      if (kind === 'null' || kind === 'undefined') return op`${x} ${eq} ${kind}`
      if (kind !== 'array') return op`typeof ${x} ${eq} ${JSON.stringify(kind)}`
      // `Array.isArray` does not narrow a readonly array. The `isArray` of the runtime is the same function, with a
      // type that does.
      this.emitter.out.addNamed(this.emitter.runtime('instances/Array'), 'isArray')
      return op`${negate ? '!' : ''}isArray(${loose(x)})`
    })
    if (negate) return separated(' && ', tests)
    return tests.length === 1 ? tests[0] : code`(${loose(separated(' || ', tests))})`
  }

  /**
   * Writes the code for a value that may need a local name: a value that a test has narrowed, or a value that is cast
   * or computed. `write` is given the expression to mention the value by, and returns the code, or `null` when there
   * is none. Returns what `write` returns, with the value named where it needs a name (see `named` in `Code.ts`):
   *
   *     (x1 => F.map(f(x1.a), (v2): Leaf<B> => ({ ...x1, a: v2 })))(self.v as Leaf<A>)
   *
   * A value that is a variable already is passed to `write` as it is.
   */
  named(value: Code, write: (x: Code) => Code | null): Code | null {
    if (value.kind === 'Name') return write(value)
    const name = this.freshLocal('x')
    const body = write(variable(name))
    return body == null ? null : named(name, value, body)
  }

  /**
   * Writes the value to spread when a struct is rebuilt: the `x` of `{ ...x, a: f(x.a) }`.
   *
   * An optional field that is rebuilt is first removed from the type of `x` with `Omit`. Otherwise TypeScript would
   * type the result as possibly still holding the old value of that field. The same is done for the fields of an
   * intersection member that is rebuilt as a whole.
   *
   *     { ...(self as Omit<typeof self, "o">), ...(self.o === undefined ? {} : { o: v6 as B[] }) }
   */
  spread(shape: Layer<'Struct'>, x: Code, type = this.inputType): Code {
    const rebuilt = shape.fields.flatMap((field): Array<Doc> => {
      if (field.name == null) return [['keyof ', type(field.type)]]
      return field.optional && field.shape[0].kind !== 'Const' ? [JSON.stringify(field.name)] : []
    })
    return rebuilt.length === 0 ? x : code`(${x} as Omit<typeof ${x}, ${raw(join(' | ', rebuilt))}>)`
  }

  /**
   * Writes an expression for a `Choice`, a union whose members are told apart by a runtime test such as `typeof`:
   *
   *     typeof x === "string" ? x : f(x)
   *
   * `write` writes the code for one member, or returns `null` when that member holds nothing to work on. Such a member
   * keeps its value, and `otherwise` writes the result for it from that value. Returns `null` when `write` returns
   * `null` for every member.
   *
   * When the last member is a type parameter itself, which only `allowUnlawful` permits, TypeScript also narrows the
   * members that keep their value: a string member becomes `A & string`. A literal type such as `'none'` does not
   * accept that type, so the value is cast to the type that `type` writes.
   */
  choice<R>(
    shape: Layer<'Choice', R>,
    x: Code,
    write: (inner: Part<R>, i: number) => Code | null,
    otherwise: (value: Code) => Code,
    type?: () => Doc
  ): Code | null {
    const [rest, ...branches] = [shape.rest, ...shape.cases.map(c => c.shape)].map(write)
    if (rest == null && branches.every(e => e == null)) return null
    const same = type != null && shape.rest[0].kind === 'TypeParam' ? code`(${x} as ${raw(type())})` : x
    return conditional(
      shape.cases.map(c => this.kindTest(x, c.kinds)),
      shape.cases.map((c, i) => branches[i] ?? otherwise(unchanged(same, c.kinds))),
      rest ?? otherwise(x)
    )
  }

  /**
   * Writes an expression for a `Union`, a union of object types: a conditional expression with a test for every member
   * except the last.
   *
   *     self.v.type === "a" ? { ...self.v, a: f(self.v.a) } : self.v
   *
   * `write` writes the code for one member, given the value, or returns `null` when that member holds nothing to work
   * on. `otherwise` then writes the result for that member. Returns `null` when `write` returns `null` for every
   * member.
   *
   * In a member that TypeScript narrows `x` to, `narrow` decides how the value is passed on. By default that is
   * {@link Context.named}. In a member that TypeScript does not narrow `x` to, the value is cast to the type of the
   * member, which `type` writes: `self.a as Leaf<A>`. The cast value is passed on with {@link Context.named}.
   */
  union<R>(
    shape: Layer<'Union', R>,
    x: Code,
    write: (inner: Part<R>, y: Code) => Code | null,
    otherwise: () => Code,
    narrow = (y: Code, k: (y: Code) => Code | null): Code | null => this.named(y, k),
    type = this.inputType
  ): Code | null {
    const written = shape.cases.map(c => {
      const member = (y: Code): Code | null => write(c.shape, y)
      return c.cast == null ? narrow(x, member) : this.named(op`${x} as ${raw(type(c.cast))}`, member)
    })
    if (written.every(e => e == null)) return null
    const branches = written.map(e => e ?? otherwise())
    const last = branches.pop()!
    // In a union without a tag, a test whose branch is the same as the final branch changes nothing, so the test is
    // dropped.
    const same = shape.tag == null ? sameAs([last]) : () => false
    while (branches.length > 0 && same([branches.at(-1)!])) branches.pop()
    if (branches.length === 0) return last
    return conditional(
      branches.map((_, i) => this.memberTest(x, shape, shape.cases[i])),
      branches,
      last
    )
  }

  /**
   * Writes an expression for each element of a tuple: `x[0]`, `x[1]`, and so on.
   *
   * A rest element is written as a slice, and the elements after it are indexed from the end (`x[x.length - 1]`).
   * TypeScript does not work out the types of those expressions, so each one is cast to the type of its element:
   *
   *     (self.t.slice(2) as A[])
   */
  elems(shape: ShapeF_Tuple<unknown>, x: Code, type = this.inputType): Array<Code> {
    const n = shape.elems.length
    const rest = shape.elems.findIndex(elem => elem.rest)
    return shape.elems.map((elem, i) => {
      if (rest < 0 || i < rest) return member(x, i)
      const as = raw(type(elem.type))
      if (i > rest) return code`(${x}[${x}.length - ${String(n - i)}] as ${as})`
      return code`(${x}.slice(${[rest, ...(i === n - 1 ? [] : [i + 1 - n])].join(', ')}) as ${as})`
    })
  }

  // Calling the function of another type ------------------------------------------------------------------------------

  /**
   * Returns whether `target` is a built-in array for which no `@instance` directive supplies `cls`. The printers then
   * write a `for` loop, or a call of `Array.prototype.map`, instead of calling a function of the runtime.
   */
  isArray(cls: Class, target: Target, type: Type): boolean {
    const resolved = this.emitter.resolve(cls, target, type, this.origin)
    return resolved.kind === 'instance' && resolved.array
  }

  /**
   * Returns the functions of `effect/Option` when `shape` is Effect's `Option` and no `@instance` directive supplies
   * `cls` for it. Returns `undefined` for any other type. `reduce` and `traverse` write the code for an
   * `Option` themselves, and call no function for it:
   *
   *     if (Option.isSome(self.maybe)) b = f(b, self.maybe.value)
   */
  option(cls: Class, shape: ShapeF_App<unknown>): OptionFn | undefined {
    if (shape.args.length !== 1 || shape.together != null) return undefined
    const resolved = this.emitter.resolve(cls, shape.args[0].target, shape.type, this.origin)
    return resolved.kind === 'option' ? resolved.fn : undefined
  }

  /**
   * Writes the function to call for `method` on a value of the referenced type `type`: a generated function such as
   * `mapTree<A, B>`, a function of the runtime such as `mapRecord`, a function of Effect such as `Option.map`, or the
   * method of a supplied instance.
   *
   * A generated function is written with its type arguments (see {@link Context.typeArgs}). `dir` is the direction of
   * the conversion, and `done` lists the indices of the type arguments that earlier calls have converted already.
   *
   * A `traverse` of the runtime or of a supplied instance is applied to the applicative once, in a constant (see
   * {@link Context.hoisted}), and the name of the constant is returned.
   *
   * A supplied instance may be one from `@effect/typeclass`. For such an instance, TypeScript cannot infer the type
   * argument of `traverse` (see `HKT` in the runtime), so the type argument is written out for every supplied instance:
   *
   *     const traverseChunkF = Traversable.traverse<F>(F)
   *
   * Throws when no instance is known for the type.
   */
  callee(method: Method, target: Target, type: Type, dir: Dir = 'to', done: ReadonlyArray<number> = []): Doc {
    const resolved = this.emitter.resolve(classOf[method], target, type, this.origin)
    switch (resolved.kind) {
      case 'instance': {
        const fn = resolved.fn(method)
        if (method !== 'traverse') return fn
        const names = [...this.hoisted.values()].map(({ name }) => name)
        const name =
          this.hoisted.get(resolved.id)?.name ?? this.emitter.out.reserve(`traverse${target.typeName}F`, names)
        this.hoisted.set(resolved.id, {
          name,
          traversal: resolved.supplied ? [fn, `<${this.F}>(F)`] : [fn, '(F)']
        })
        return name
      }
      case 'option':
        // `Option.map` is the only function of an `Option` that is called like the function of any other type. The
        // other printers ask {@link Context.option} first, and write their own code.
        if (method !== 'map') throw new Error(`effect-derive: no function is called for ${method} of an Option`)
        return resolved.fn('map')
      case 'local':
        return this.generatedFunction(method, resolved.d, type, dir, done)
      case 'unknown':
        throw resolved.error
    }
  }

  /**
   * Writes the generated function for `method` of the derivation `d`, with its type arguments (see
   * {@link Context.typeArgs}): `mapTree<A, B>`. The function is generated if it does not exist yet.
   */
  private generatedFunction(
    method: Method,
    d: Derivation,
    type: Type,
    dir: Dir = 'to',
    done: ReadonlyArray<number> = []
  ): Doc {
    // A fold or a traversal over two groups is the `bireduce` or the `bitraverse` of the type.
    const over = method === 'reduce' || method === 'traverse' ? overGroups(method, d.groups.length) : method
    const name = this.emitter.ensureFunction(over, d)
    // `traverse` returns an inner function named `go`, and the function calls itself by that name. The `traverse` of
    // another type is applied to `F` first.
    const fn = method !== 'traverse' ? name : d === this.d ? 'go' : `${name}(F)`
    return [fn, this.typeArgs(method, type, d, dir, done)]
  }

  /**
   * Writes the call of another type's `reduce` or `traverse`. The arguments are `x`, then `acc` (the
   * accumulator, for the methods that have one), then the callback that `fn` writes for a type argument:
   *
   *     reduceList<Expr<A>, B>(self.items, b, (b1, x1) => reduceExpr<A, B>(x1, b1, f))
   *
   * When the other type has a derivation over all of its type arguments at once (see
   * {@link Context.requireJointDerivation}), its function over all of them is called, with one argument for each group
   * of that derivation (see {@link Context.groupArguments}). Otherwise the function over its one type argument is
   * called.
   */
  delegate<R>(
    method: 'reduce' | 'traverse',
    shape: Layer<'App', R>,
    x: Code,
    acc: ReadonlyArray<Code>,
    fn: (arg: ShapeF_Arg<Part<R>>) => Code
  ): Code {
    const all = this.requireJointDerivation(classOf[method], shape)
    const [arg] = shape.args
    if (all == null) return call(raw(this.callee(method, arg.target, shape.type)), [x, ...acc, fn(arg)])
    if (all.groups.length > 2) {
      throw new DeriveError(
        `"${typeText(shape.type)}" mentions the type parameters that this derivation is over in ${all.groups.length} of its type arguments. ${classOf[overGroups(method, 2)]} can be derived through a type with at most two such type arguments, because the function of that type takes one argument for each`,
        shape.type.node,
        this.origin
      )
    }
    const args = [x, ...acc, ...this.groupArguments(shape, all, fn)]
    return call(raw(this.generatedFunction(method, all, shape.type)), args)
  }

  /**
   * Writes the arguments that are passed to another type's function over the groups of the derivation `d`, one
   * argument for each group. `write` writes the function for one type argument.
   *
   * - For one type parameter, the argument is the function that `write` returns.
   * - For several type parameters, the argument is a record of such functions (see {@link Context.recordOfFunctions}).
   * - When the other type is passed a record parameter whole, the argument is the record of functions that this
   *   function received for that record parameter: the `f` of `mapQueriesF_OrderBy<P, R, R2>(x1, f)`.
   */
  groupArguments<R>(shape: Layer<'App', R>, d: Derivation, write: (arg: ShapeF_Arg<Part<R>>) => Code): Array<Code> {
    return d.groups.map(group => {
      const recordParam = shape.recordParams.find(candidate => candidate.paramIndex === group.indices[0])
      if (recordParam != null) {
        return variable(this.useParam(this.groupParams[this.d.groups.indexOf(recordParam.group)]))
      }
      const args = shape.args.filter(arg => group.indices.includes(arg.target.paramIndex))
      return group.kind === 'one' ? write(args[0]) : this.recordOfFunctions(args, group.names, write)
    })
  }

  /**
   * Returns the derivation of a referenced type over all of the type arguments that mention the type parameters of this
   * derivation, taken together. Returns `null` when the type has no such derivation.
   *
   * A type has none when an `@instance` directive supplies an instance for it. The supplied instance is then used, for
   * one type argument at a time. A directive is about one type parameter, so it is ignored for a type that is passed a
   * record parameter whole.
   */
  jointDerivation(shape: ShapeF_App<unknown>): Derivation | null {
    const tagged = shape.recordParams.length === 0 && shape.args.some(arg => this.emitter.supplied(arg.target))
    return shape.together == null || tagged ? null : shape.together()
  }

  /**
   * Does the same as {@link Context.jointDerivation}, for `reduce` and `traverse`, and throws when a
   * type that needs a joint derivation has none.
   *
   * These methods need the joint derivation whenever the type has several type arguments to visit. Only the type's own
   * function visits the values in the order of the type's fields. Functions over one type argument each would visit all
   * the values of one type argument before those of the next.
   *
   * Returns `null` for a type with one type argument to visit and no joint derivation.
   */
  requireJointDerivation(cls: Class, shape: ShapeF_App<unknown>): Derivation | null {
    const all = this.jointDerivation(shape)
    if (all != null || shape.args.length === 1) return all
    const tagged = shape.args.some(arg => this.emitter.supplied(arg.target))
    throw new DeriveError(
      `"${typeText(shape.type)}" mentions the ${this.d.groups[0].kind === 'recordParam' ? 'properties' : 'type parameters'} that this derivation is over in ${shape.args.length} of its type arguments. ${cls} can be derived through such a type only when it is one of your own${tagged ? ' and no @instance directive is about it' : ''}: the instances over one type parameter each would visit the values of one argument before those of the next, whatever the order of the fields`,
      shape.type.node,
      this.origin
    )
  }

  /**
   * Writes the record of functions that is passed to another type's function over several type parameters. `names` are
   * the names of those type parameters, and `write` writes the function for each of `args`:
   *
   *     mapBothOverAB<B, A, B2, A1>(self.swapped, { A: f.B, B: f.A })
   *
   * When `args` are this derivation's own type parameters, under the same names, the record that this function
   * received itself is passed on as it is (`f`).
   */
  recordOfFunctions<R>(
    args: ReadonlyArray<ShapeF_Arg<Part<R>>>,
    names: ReadonlyArray<string>,
    write: (arg: ShapeF_Arg<Part<R>>) => Code
  ): Code {
    const { d } = this
    const [first] = args[0].shape
    const group = first.kind === 'TypeParam' ? groupAt(d, first.index) : undefined
    const same =
      group?.kind === 'several' &&
      args.every(
        ({ shape: [shape] }, i) =>
          shape.kind === 'TypeParam' && groupAt(d, shape.index) === group && d.names[shape.index] === names[i]
      )
    if (same) return variable(this.useParam(this.groupParams[d.groups.indexOf(group)]))
    return objectOf(args.map((arg, i) => entry(names[i], write(arg))))
  }

  /**
   * Writes the type arguments for a call of the generated function for `method` of `d`, on a value of the referenced
   * type `type`. The type arguments of `type` come first. The rest depends on the method:
   *
   *     mapTree<A, B>(...)            the output type for each type parameter that `d` is over
   *     reduceTree<A, B>(...)         the type of the accumulator
   *     go<A, B, R, O, E>(...)        in `traverse`, the output types and then the applicative's type parameters
   *
   * `dir` is the direction of the conversion. The type arguments of `type` are written as they are before the
   * conversion, except those at the indices in `done`, which earlier calls have converted already.
   *
   * The type arguments are written so that TypeScript does not have to infer them. Inference is cheap for most types.
   * It gets expensive when the types of a group are applied to one another, as in `nest: T5<T1<A>> | null`, and from
   * some size on it fails. These are the check times that `tsc --extendedDiagnostics` reports with TypeScript 7.1.2,
   * for types that derive Covariant, Foldable and Traversable and refer to one another:
   *
   *     153 types, none applied to another       0.11 s with the type arguments, 0.13 s without
   *     10 types, each with a field like `nest`  0.02 s with the type arguments, 1.4 s without
   *     20 types, each with a field like `nest`  0.03 s with the type arguments; without them, the file does not
   *                                              compile: TS2589, "Type instantiation is excessively deep"
   */
  typeArgs(method: Method, type: Type, d: Derivation, dir: Dir = 'to', done: ReadonlyArray<number> = []): Doc {
    type = withoutParens(type)
    const args = type.kind === 'Ref' ? type.args : []
    // When the reference leaves a type argument to its default, there is no written type argument to convert. The call
    // is then written without type arguments, and TypeScript infers them.
    if (args.length !== d.params.length) return ''
    const before = args.map((arg, i) => (done.includes(i) ? this.typeAfter(arg, dir) : this.typeBefore(arg, dir)))
    const after = d.indices.map(index => this.typeAfter(args[index], dir))
    const rest = method === 'reduce' ? [this.B] : method === 'traverse' ? [...after, this.R, this.O, this.E] : after
    return late(list('<', [...before, ...rest], '>'))
  }

  /**
   * Returns the error for a function field that takes parameters. `reduce` and `traverse` call a function field to
   * reach the values behind it, which they can only do when the function field takes no arguments.
   */
  needsArguments(cls: Class, shape: Layer<'Fn'>): DeriveError {
    const name = overNames(this.origin, ...this.d.over)
    const where = shape.params?.some(param => param.shape[0].kind !== 'Const')
      ? 'a function parameter (a contravariant position)'
      : 'the result of a function that takes parameters'
    return new DeriveError(`${name} occurs in ${where}; ${cls} cannot be derived`, shape.type.node, this.origin)
  }
}
