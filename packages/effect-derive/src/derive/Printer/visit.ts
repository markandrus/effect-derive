/**
 * The algebra that `map`, `reduce` and `traverse` share. All three methods visit the same values in the same order:
 * the fields of a struct, the elements of a tuple, and one member of a union. {@link visit} decides which values are
 * visited, and a {@link Visitor} says how one method writes each step.
 *
 * `traverse` is the general method. It runs an effect at every value of a type parameter and rebuilds the value from
 * the results. `map` is the traversal whose effect is the converted value itself (the identity applicative), and
 * `reduce` is the traversal that keeps the effects and rebuilds nothing (a constant applicative). So the same field is
 * written in three ways:
 *
 *     { ...self, head: f(self.head) }                                  map
 *     b = f(b, self.head)                                              reduce
 *     F.map(f(self.head), (v1): List<B> => ({ ...self, head: v1 }))    traverse
 */

import { arrayOf, type Code, code, copyOf, entry, isPath, lambda, member, op, raw, spread, variable } from '../Code.ts'
import type { Doc } from '../Doc.ts'
import type { RuntimeKind, Shape, TypeParam } from '../Shape.ts'
import type { Type } from '../Type.ts'
import type { Context } from './Context.ts'
import { foldShape, type Layer, nothingToVisit, type Part, shapeOf } from './common.ts'
import type { Class } from './vocabulary.ts'

/** A value that is computed only when it is needed. Writing a type imports the names in it, so types are lazy. */
export type Lazy<T> = () => T

/** Writes a test, or with `negate` the test that holds exactly when the first one fails. */
export type Test = (negate?: boolean) => Code

/**
 * The result of folding a shape with {@link visit}: a function that writes the code which visits every value of a type
 * parameter in `x`. It returns `null` when `x` holds no such value.
 *
 * `env` is passed down to every part of the shape. Each method has its own: the direction of the conversion in `map`,
 * and the name of the accumulator in `reduce`.
 *
 * `wide` is passed when `x` is one member of a union. It writes the type of the union after the method has run. Only
 * `traverse` reads it (see `traverse.ts`).
 *
 * `at` writes the type that `x` has after the method has run, as a path from the result type of the function. A
 * struct that is rebuilt as statements is cast to that type (see `sequenced` in `Code.ts`). A path mentions no type
 * but the result type, so it needs no import:
 *
 *     Token<B>["at"]                            the property `at`
 *     NonNullable<Token<B>["note"]>             an optional property, or a property that may be `null`
 *     Token<B>["pair"][0]                       an element of a tuple
 *     Token<B>["items"][number]                 an element of an array
 *     Extract<Expr<B>, { type: "Neg" }>         a member of a union with a tag
 *
 * `at` is left out where the value has no such path, as in the callback for another generic type. The type of a
 * struct is then written out, as `traverse` writes it for the function that rebuilds the struct.
 */
export type Visit<R, E> = (x: Code, env: E, wide?: Lazy<Doc>, at?: Lazy<Doc>) => R | null

/**
 * The steps of a visit, as one method writes them. `R` is what the method writes for one value: an expression in
 * `map`, a list of statements in `reduce`, and in `traverse` the effects with the function that rebuilds the value
 * from their results (see `Pending` in `traverse.ts`). In the terms of an applicative, `R` is an effect.
 */
export interface Visitor<R, E> {
  /** Writes the type that a value has before the method runs: `List<A>`. */
  before(type: Type, env: E): Doc
  /** Writes the type that a value has after the method has run: `List<B>`. */
  after(type: Type, env: E): Doc
  /**
   * Writes the effect that does nothing and results in `x`. {@link visit} asks for it where a value with nothing to
   * visit stands next to a value that is visited, as in one branch of a test. `type` is the type of the result.
   *
   *     self.next                          map
   *     F.of<List<B> | null>(self.next)    traverse
   *
   * In `reduce` it is no statement at all.
   */
  pure(x: Code, type: Lazy<Doc>): R
  /**
   * Writes the call of the user's function on `x`, a value of a type parameter: `f(self.head)`. This is the only step
   * that runs an effect of the user's.
   */
  apply(param: TypeParam, x: Code, env: E, wide?: Lazy<Doc>): R
  /**
   * Combines the effects of the parts of a struct or a tuple, in order. `rebuild` writes the new struct or tuple, given
   * an expression for the result of each part. `type` is the type of what `rebuild` writes, and `tuple` says whether
   * it is a tuple.
   *
   *     { ...self, a: f(self.a), b: f(self.b) }                                                    map
   *     b = f(b, self.a); b = f(b, self.b)                                                         reduce
   *     F.map(F.product(f(self.a), f(self.b)), ([v1, v2]): T<B> => ({ ...self, a: v1, b: v2 }))    traverse
   */
  product(parts: ReadonlyArray<R>, rebuild: (values: ReadonlyArray<Code>) => Code, type: Lazy<Doc>, tuple: boolean): R
  /**
   * Chooses between effects: `thens[i]` when `tests[i]` is the first test that holds, and `otherwise` when none does.
   *
   *     self.next === null ? null : mapList<A, B>(self.next, f)              map
   *     if (self.next !== null) { b = reduceList<A, B>(self.next, b, f) }    reduce
   */
  choose(tests: ReadonlyArray<Test>, thens: ReadonlyArray<R>, otherwise: R): R
  /**
   * Chooses between the members of a union with a tag, with a test for every member that is visited. No member is the
   * fallback: `check` is written for a value that passes none of the tests.
   *
   * A method has this step when it writes statements. `reduce` has it. A method that writes one expression, as `map`
   * and `traverse` do, writes such a union with `choose`, where the last member is the fallback of the expression.
   */
  chooseByTag?(members: ReadonlyArray<Tagged<R>>, check: Lazy<Code | null>): R | null
  /**
   * Writes the part of a struct for the optional field `name`. The new struct has the field exactly when the old one
   * has it. `absent` tests that the old struct lacks the field, and `value` is the effect of visiting the field.
   *
   *     if (self.o !== undefined) out1.o = f(self.o)             map
   *     if (self.o !== undefined) b = f(b, self.o)               reduce
   *     self.o === undefined ? F.of(undefined) : f(self.o)       traverse, with `if (self.o !== undefined) out1.o = v1`
   */
  optional(name: string, absent: Test, value: R): Visited<R>
  /**
   * Puts `value` where `body` mentions the placeholder `mark`. The value is written in place of the placeholder where
   * that is enough. Otherwise it is given a local name, which `fresh` chooses (see `named` in `Code.ts`).
   */
  bind(mark: string, value: Code, body: R, fresh: Lazy<string>): R
  /**
   * Visits the values inside `x`, whose type is another generic type, with the function of that type. The parts of
   * the layer visit one value of each type argument.
   *
   *     mapTree<A, B>(self.left, f)                     map
   *     b = reduceTree<A, B>(self.left, b, f)           reduce
   *     traverseTree(F)<A, B, R, O, E>(self.left, f)    traverse
   */
  through(layer: Layer<'App', Visit<R, E>>, x: Code, env: E, wide?: Lazy<Doc>, at?: Lazy<Doc>): R | null
  /**
   * Visits the values that the function field `x` returns. `map` writes a new function that converts the result when
   * it is called, and converts the arguments in the opposite direction. `reduce` and `traverse` call the function
   * (see {@link callNow}).
   */
  call(layer: Layer<'Fn', Visit<R, E>>, x: Code, env: E, wide?: Lazy<Doc>): R | null
}

/** One member of a union with a tag, for {@link Visitor.chooseByTag}. */
export interface Tagged<R> {
  /**
   * Writes the test for the tag of the member. It is `null` for the member that has every value of the tag that no
   * other member has, which is the `default` of a `switch`.
   */
  test: Test | null
  /** The effect of visiting the member, or `null` when the member holds nothing to visit. */
  effect: R | null
}

/** A part of a struct or a tuple whose value is visited. */
export interface Visited<R> {
  /** The effect of the visit. */
  part: R
  /** Writes the entry of the new struct, or the element of the new tuple, from an expression for the result. */
  place: (value: Code) => Code
  /** Writes the keys that the entry replaces, when `Omit` has to remove them from the struct that is spread. */
  omit?: Lazy<Doc>
}

/** One place in the tuple that is rebuilt: an element that is visited, or an element (`item`) that is written as it was. */
type Slot<R> = Visited<R> | { item: Code }

/** One member of a union. */
interface Branch<R> {
  /** The effect of visiting the member, or `null` when the member holds nothing to visit. */
  effect: R | null
  /** Writes the expression for the member when it is not visited. */
  kept: Lazy<Code>
}

/**
 * Writes a value that is known to be one of `kinds` at runtime. When the only kind is `null` or `undefined`, the
 * literal is written. Otherwise the expression `x` is written.
 */
function unchanged(x: Code, kinds: ReadonlyArray<RuntimeKind>): Code {
  return kinds.length === 1 && (kinds[0] === 'null' || kinds[0] === 'undefined') ? variable(kinds[0]) : x
}

/**
 * Returns the algebra that writes one method. Folding a shape with it gives a {@link Visit}.
 *
 * The algebra itself never calls the user's function on a value and never calls a function of another type. It leaves
 * both to the {@link Visitor}, so it is the same for a method that converts in one direction only, such as `reduce`,
 * and for `map`, which converts the parameters of a function field in the opposite direction.
 */
export function visit<R, E>(ctx: Context, method: Visitor<R, E>): (shape: Shape) => Visit<R, E> {
  const rebuilt = (
    slots: ReadonlyArray<Slot<R>>,
    literal: (items: Array<Code>) => Code,
    type: Lazy<Doc>,
    tuple: boolean
  ): R | null => {
    const parts = slots.flatMap(slot => ('part' in slot ? [slot.part] : []))
    if (parts.length === 0) return null
    const rebuild = (values: ReadonlyArray<Code>): Code => {
      let next = 0
      return literal(slots.map(slot => ('part' in slot ? slot.place(values[next++]) : slot.item)))
    }
    return method.product(parts, rebuild, type, tuple)
  }

  // Writes the choice between the members of a union. `tests[i]` recognises `branches[i]`, and the last branch is the
  // member that is left when every test fails.
  //
  // When the last member is not visited, a test for another member that is not visited is left out: the value is then
  // one of the members that are kept as they are, whichever it is. With `exclusive`, no value passes two of the tests,
  // so every such test is left out. Otherwise a test also decides which values reach the tests after it, so only the
  // tests after the last member that is visited are left out.
  //
  // Two members that are visited keep their tests even when their code is the same text. TypeScript checks the code of
  // a branch against the one member that the test narrows the value to, and the same code may not compile for the
  // union of the two. An example is `Omit<typeof self.v, "o">`, which keeps only the properties that every member of
  // a union has.
  const chosen = (
    tests: ReadonlyArray<Test>,
    branches: ReadonlyArray<Branch<R>>,
    union: Lazy<Doc>,
    exclusive: boolean
  ): R | null => {
    const visited = branches.findLastIndex(branch => branch.effect != null)
    if (visited < 0) return null
    const rest = branches.length - 1
    const needed = (i: number): boolean => visited === rest || (exclusive ? branches[i].effect != null : i <= visited)
    const kept = [...branches.keys()].filter(i => i < rest && needed(i))
    const orKept = ({ effect, kept }: Branch<R>): R => effect ?? method.pure(kept(), union)
    return method.choose(
      kept.map(i => tests[i]),
      kept.map(i => orKept(branches[i])),
      orKept(branches[rest])
    )
  }

  return foldShape<Visit<R, E>>(layer => (x, env, wide, at) => {
    const before = (type: Type): Doc => method.before(type, env)
    const own = (type: Type): Lazy<Doc> => wide ?? (() => method.after(type, env))
    // Writes a path from `at`, when there is one: `wrap` writes the type of a part of the value from the type of the
    // value.
    const path = (wrap: (whole: Doc) => Doc): Lazy<Doc> | undefined => at && (() => wrap(at()))
    // A test narrows the type of `value`. TypeScript does not carry the narrowing into a function. So the member is
    // visited under a placeholder, and `bind` gives the value a local name when a function mentions it.
    const branch = (
      value: Code,
      [, visit]: Part<Visit<R, E>>,
      kept: Lazy<Code>,
      union: Lazy<Doc>,
      member?: Lazy<Doc>
    ): Branch<R> => ({ effect: ctx.named(value, y => visit(y, env, union, member), method.bind), kept })

    switch (layer.kind) {
      case 'Const':
        return null

      case 'TypeParam':
        return method.apply(layer, x, env, wide)

      case 'Struct': {
        const slots = layer.fields.flatMap(({ name, optional, type, shape }): Array<Visited<R>> => {
          if (name == null) {
            const part = shape[1](x, env)
            return part == null ? [] : [{ part, place: spread, omit: () => ['keyof ', before(type)] }]
          }
          const fx = member(x, name)
          const inside = path(whole => [whole, '[', JSON.stringify(name), ']'])
          if (!optional) {
            const part = shape[1](fx, env, undefined, inside)
            return part == null ? [] : [{ part, place: value => entry(name, value) }]
          }
          const present = inside && ((): Doc => ['NonNullable<', inside(), '>'])
          const value = ctx.named(fx, y => shape[1](y, env, undefined, present), method.bind)
          if (value == null) return []
          return [method.optional(name, negate => ctx.kindTest(fx, ['undefined'], negate), value)]
        })
        // The properties of a member that is spread are first removed from the type of `x` with `Omit` (see `Copy` in
        // `Code.ts`).
        const omit = (): Array<Doc> => slots.flatMap(slot => (slot.omit == null ? [] : [slot.omit()]))
        const type = at ?? (() => method.after(layer.type, env))
        const struct = (items: Array<Code>): Code => copyOf(x, omit(), items, () => ctx.mutable(type()))
        return rebuilt(slots, struct, own(layer.type), false)
      }

      case 'Tuple': {
        const xs = ctx.elems(layer, x, before)
        const variadic = layer.elems.findIndex(elem => elem.rest)
        const slots = layer.elems.map(({ rest, shape }, i): Slot<R> => {
          // An element before the rest element has a path. The index of any other element depends on the length.
          const inside = variadic < 0 || i < variadic ? path(whole => [whole, `[${i}]`]) : undefined
          // An element that is written as a cast is not narrowed by a test, so `bind` gives it a local name when its
          // code mentions it more than once:
          //
          //     (x1 => (x1 === null ? null : f(x1)))(self.t[self.t.length - 1] as A | null)
          const visit = (y: Code): R | null => shape[1](y, env, undefined, inside)
          const part = isPath(xs[i]) ? visit(xs[i]) : ctx.named(xs[i], visit, method.bind)
          const place = (value: Code): Code => (rest ? spread(value) : value)
          return part == null ? { item: place(xs[i]) } : { part, place }
        })
        return rebuilt(slots, arrayOf, own(layer.type), true)
      }

      case 'Choice': {
        const union = own(layer.type)
        // When the last member is a type parameter itself, which only `allowUnlawful` permits, TypeScript also narrows
        // the members that are kept: a string member becomes `A & string`. A literal type such as `'none'` does not
        // accept that type, so the value is cast to the type of the union.
        const same = (): Code => (layer.rest[0].kind === 'TypeParam' ? code`(${x} as ${raw(union())})` : x)
        const cases = layer.cases.map(c => branch(x, c.shape, () => unchanged(same(), c.kinds), union))
        // The last member has a path when the others are `null` and `undefined` only.
        const nullable = layer.cases.every(c => c.kinds.every(kind => kind === 'null' || kind === 'undefined'))
        const rest = nullable ? path(whole => ['NonNullable<', whole, '>']) : undefined
        return chosen(
          layer.cases.map(c => negate => ctx.kindTest(x, c.kinds, negate)),
          [...cases, branch(x, layer.rest, () => x, union, rest)],
          union,
          true
        )
      }

      case 'Union': {
        const union = own(layer.type)
        // In a member that TypeScript does not narrow `x` to, the value is cast to the type of the member:
        // `self.v as Leaf<A>`.
        const value = (cast?: Type): Code => (cast == null ? x : op`${x} as ${raw(before(cast))}`)
        // A member has a path when the tag tells it apart and TypeScript narrows `x` to it.
        const { tag } = layer
        const memberAt = (c: (typeof layer.cases)[number]): Lazy<Doc> | undefined =>
          tag == null || c.cast != null || c.values.length === 0
            ? undefined
            : path(whole => ctx.memberOf(whole, tag, c.values))
        if (layer.tag != null && method.chooseByTag != null) {
          const members = layer.cases.map(c => ({
            c,
            test: c.values.length === 0 ? null : (negate?: boolean) => ctx.memberTest(x, layer, c, negate),
            effect: branch(value(c.cast), c.shape, () => value(c.cast), union).effect
          }))
          const skipped = members.flatMap(({ c, effect }) => (effect == null ? [c] : []))
          return method.chooseByTag(members, () => ctx.tagCheck(x, layer, skipped))
        }
        return chosen(
          layer.cases.map(c => negate => ctx.memberTest(x, layer, c, negate)),
          layer.cases.map(c => branch(value(c.cast), c.shape, () => value(c.cast), union, memberAt(c))),
          union,
          tag != null
        )
      }

      case 'App':
        return nothingToVisit(shapeOf(layer)) ? null : method.through(layer, x, env, wide, at)

      case 'Fn':
        return method.call(layer, x, env, wide)
    }
  })
}

/**
 * Writes the visit of a function field for a method that calls the field while it runs, as `reduce` and `traverse`
 * do. The field is called once, and its result is visited. The new field is a function that returns the new result.
 *
 *     b = f(b, self.get())                                 reduce
 *     F.map(f(self.get()), (v1): (() => B) => () => v1)    traverse
 *
 * Throws when the field takes parameters, because the method has no arguments to call it with.
 */
export function callNow<R, E>(
  ctx: Context,
  cls: Class,
  method: Visitor<R, E>,
  layer: Layer<'Fn', Visit<R, E>>,
  x: Code,
  env: E,
  wide?: Lazy<Doc>
): R | null {
  if (layer.params?.length !== 0) throw ctx.needsArguments(cls, layer)
  const type = wide ?? (() => ['(', method.after(layer.type, env), ')'])
  const called = (r: Code): R | null => {
    const result = layer.ret[1](r, env)
    return result && method.product([result], ([value]) => lambda('()', value), type, false)
  }
  return ctx.named(code`${x}()`, called, method.bind, 'r')
}
