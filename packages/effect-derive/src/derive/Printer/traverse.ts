/**
 * Writes the body of the function `go` that `traverse` returns: one expression that runs `f` at every value of a
 * type parameter and rebuilds the value inside the applicative `F`. The effects are combined left to right with
 * `F.product`, and a value without any is lifted with `F.of`.
 *
 *     return F.map(
 *       F.product(f(self.ann), go<Ann, B, R, O, E>(self.arg, f)),
 *       ([v1, v2]): Expr<B> => ({ ...self, ann: v1, arg: v2 })
 *     )
 *
 * A value is rebuilt by one function, whatever the depth of the structs and tuples in it. The printer does not write
 * `F.map` for each of them. It keeps the effects and the function that rebuilds from their results apart (see
 * {@link Pending}), and writes `F.map` once, where the expression is needed. For `{ at: { line: A; file: string } }`:
 *
 *     F.map(F.map(f(self.at.line), v1 => ({ ...self.at, line: v1 })), v2 => ({ ...self, at: v2 }))    not written
 *     F.map(f(self.at.line), (v1): Token<B> => ({ ...self, at: { ...self.at, line: v1 } }))           written
 *
 * The two are the same by the law that `F.map(F.map(x, g), h)` is `F.map(x, v => h(g(v)))`. With 100,000 values of a
 * type that has three such structs, the second form took between 16% and 33% less time, in the applicatives of
 * `Identity`, `Option` and `Array` on Node.js 23.6.
 */

import {
  type Code,
  call,
  code,
  conditional,
  isPath,
  lambda,
  loose,
  member,
  named,
  op,
  optionalEntry,
  raw,
  replaced,
  variable
} from '../Code.ts'
import { type Doc, list } from '../Doc.ts'
import type { ShapeF_Arg } from '../Shape.derived.ts'
import type { Shape } from '../Shape.ts'
import type { Context } from './Context.ts'
import type { Part } from './common.ts'
import { callNow, type Lazy, type Visit, type Visitor, visit } from './visit.ts'

/**
 * The result of folding a shape for `traverse`: a function that writes the expression which traverses a value. It takes
 * the expression for the value, and returns `null` when the value holds nothing to traverse. `traverse` passes nothing
 * down to the parts of a shape, so the second argument is left out.
 *
 * The third argument, `wide`, writes the type that the result of the expression must have inside the applicative. It
 * is left out when that type is the output type of the shape itself, which is the usual case. It is passed for a
 * member of a union, whose result must have the type of the whole union, so that all the branches of the conditional
 * have the same type:
 *
 *     self.next === null
 *       ? F.of<List<B> | null>(null)
 *       : (go<A, B, R, O, E>(self.next, f) as Kind<F, R, O, E, List<B> | null>)
 */
type Traverse = Visit<Code, void>

/**
 * A traversal that is not written yet: the effects to run, and the function that makes the value from their results.
 * {@link traverse} writes it as one expression when the expression is needed (see `written` there).
 *
 *     effects   f(self.a), f(self.b)
 *     finish    ([v1, v2]) => ({ ...self, a: v1, b: v2 })
 *     written   F.map(F.product(f(self.a), f(self.b)), ([v1, v2]): T<B> => ({ ...self, a: v1, b: v2 }))
 */
interface Pending {
  /** The effects, in the order in which they run. */
  effects: ReadonlyArray<Effect>
  /** Writes the value, given an expression for the result of each effect. */
  finish: (results: ReadonlyArray<Code>) => Code
  /** Whether the value is the result of the one effect, as it is. Such a traversal is written without `F.map`. */
  plain: boolean
  /** Writes the type of the value. */
  type: Lazy<Doc>
  /** Whether the one effect of a `plain` traversal has a narrower type than `type`, and is cast to it. */
  cast: boolean
  /** Whether the value is a tuple. */
  tuple: boolean
  /**
   * The placeholders that the effects and the value mention, each with the expression that it stands for (see
   * `Context.named`). Every expression is a variable or a property path.
   */
  narrowed: ReadonlyArray<{ mark: string; value: Code; fresh: Lazy<string> }>
}

/** One effect of a {@link Pending} traversal. */
interface Effect {
  effect: Code
  /** Writes the type of the result of the effect. */
  type: Lazy<Doc>
  /** Whether `type` has `undefined` as a member already, because the effect is a choice that `fused` wrote. */
  idles: boolean
}

/**
 * Writes a call of the applicative's `of`, which lifts `x` into `F` as a value of `type`: `F.of<Expr<B>>(x)`. The
 * type argument is written out, because the type of `x` alone is often narrower than the type that the traversal
 * returns.
 */
export function applicativeOf(ctx: Context, type: Doc, x: Code): Code {
  return call(raw([applicative(ctx, 'of'), list('<', [type], '>')]), [x])
}

/**
 * Writes a function of the applicative, such as `F.map`, and records that the body uses the parameter `F`. The
 * traversal of a type that is one of its own type parameters calls none of them, and `Printer` then declares the
 * parameter as `_F`:
 *
 *     export type Id<T> = T
 *
 *     function traverseId<F extends TypeLambda>(_F: Applicative<F>) {
 *       return function go<T, B, R, O, E>(self: Id<T>, f: ...): Kind<F, R, O, E, Id<B>> {
 *         return f(self)
 */
function applicative(ctx: Context, fn: 'map' | 'product' | 'of'): string {
  return `${ctx.useParam('F')}.${fn}`
}

/**
 * Returns the algebra for `traverse`: {@link visit}, with each step as a {@link Pending} traversal. The result of the
 * fold is written as calls of the applicative `F`.
 *
 * The type of every expression must be exact. `Kind<F, ...>` is invariant in its last type argument while `F` is
 * abstract, so TypeScript does not accept a `Kind` of a narrower type where a `Kind` of a wider type is expected. The
 * expected type is `wide` when the caller passes one, and otherwise the output type of the shape. A struct or a tuple
 * is rebuilt by a function whose result type is written out. Any other expression of a narrower type is cast to the
 * expected type. The cast is sound because every applicative is covariant.
 */
export function traverse(ctx: Context): (shape: Shape) => Traverse {
  const kind = (e: Code, type: Doc): Code => code`(${loose(e)} as ${raw(ctx.kindOf(type))})`
  // Makes the traversal that runs the one effect `effect`, and results in what the effect results in. `own` is the
  // type of that result, and `wide` is the type that the traversal must have when that is a wider type.
  const one = (effect: Code, own: Lazy<Doc>, wide?: Lazy<Doc>, idles = false): Pending => ({
    effects: [{ effect, type: own, idles }],
    finish: ([result]) => result,
    plain: true,
    type: wide ?? own,
    cast: wide != null,
    tuple: false,
    narrowed: []
  })
  // Makes the traversal that runs no effect, and results in `x`.
  const pure = (x: Code, type: Lazy<Doc>): Pending => ({ ...one(x, type), effects: [], finish: () => x, plain: false })

  // Writes the value of a traversal as a part of another value. An array literal on its own is typed as an array, so a
  // tuple is checked against its type with `satisfies`.
  const asPart = (p: Pending, results: ReadonlyArray<Code>): Code =>
    p.tuple ? code`(${p.finish(results)} satisfies ${raw(p.type())})` : p.finish(results)

  // Writes a traversal as one expression. The effects are combined left to right with `F.product`, which nests the
  // results in pairs: `[[v1, v2], v3]`. A value that a test has narrowed gets a local name where it needs one.
  const written = (p: Pending): Code => {
    const expression = (): Code => {
      if (p.effects.length === 0) return applicativeOf(ctx, p.type(), p.finish([]))
      if (p.plain) return p.cast ? kind(p.effects[0].effect, p.type()) : p.effects[0].effect
      const vars = p.effects.map(() => variable(ctx.freshLocal('v')))
      const all = p.effects
        .map(({ effect }) => effect)
        .reduce((acc, e) => call(raw(applicative(ctx, 'product')), [acc, e]))
      const pattern = vars.map(v => v.name).reduce((acc, v) => `[${acc}, ${v}]`)
      return call(raw(applicative(ctx, 'map')), [all, lambda([`(${pattern}): `, p.type()], p.finish(vars))])
    }
    return p.narrowed.reduce((body, { mark, value, fresh }) => named(mark, value, body, fresh), expression())
  }

  // A traversal with one effect, in one branch of a choice, is written without an `F.map` in that branch. The effect
  // results in `undefined` in the other branches, and the function that rebuilds the value makes the choice again. For
  // an optional field `o`:
  //
  //     (self.o === undefined ? F.of<B | undefined>(undefined) : (f(self.o) as Kind<F, R, O, E, B | undefined>))
  //     ... v1 => { ...; if (self.o !== undefined) out2.o = v1 as B; ... }
  //
  // The tests are then inside the function that mentions the narrowed value, so the value needs no local name. In the
  // benchmark that the top of this file describes, a type with three optional fields took between 7% and 40% more
  // time with an `F.map` in each.
  //
  // `only` is the traversal of that branch. Returns the effect for the branch (`run`) and for the other branches
  // (`idle`), the type of their result (`own`), and a function that writes the value of the branch from the result.
  const idling = (only: Pending) => {
    const inPlace = (e: Code): Code => only.narrowed.reduce((body, { mark, value }) => replaced(mark, value, body), e)
    const [{ effect, type, idles }] = only.effects
    const own = (): Doc => (idles ? type() : [type(), ' | undefined'])
    return {
      own,
      idle: applicativeOf(ctx, own(), variable('undefined')),
      run: idles ? inPlace(effect) : kind(inPlace(effect), own()),
      value: (result: Code): Code => inPlace(asPart(only, [op`${result} as ${raw(type())}`]))
    }
  }

  // Writes a choice as {@link idling} does, when one branch has one effect, that traversal is not `plain`, and the
  // other branches have no effect. Returns `undefined` for any other choice.
  const fused = (tests: ReadonlyArray<Code>, branches: ReadonlyArray<Pending>): Pending | undefined => {
    const [only, ...others] = branches.filter(branch => branch.effects.length > 0)
    if (only == null || others.length > 0 || only.effects.length > 1 || only.plain) return undefined
    const { own, idle, run, value } = idling(only)
    const effects = branches.map(branch => (branch === only ? run : idle))
    const values = (result: Code): Array<Code> =>
      branches.map(branch => (branch === only ? value(result) : asPart(branch, [])))
    return {
      ...one(conditional(tests, effects.slice(0, -1), effects.at(-1)!), own, only.type, true),
      finish: ([result]) => conditional(tests, values(result).slice(0, -1), values(result).at(-1)!),
      plain: false
    }
  }

  const method: Visitor<Pending, void> = {
    before: ctx.inputType,
    after: type => ctx.outputType(type),
    pure,
    apply: (param, x, _, wide) =>
      one(code`${ctx.functionFor(param)}(${loose(x)})`, () => ctx.outputType(param.type), wide),
    product: (parts, rebuild, type, tuple) => ({
      effects: parts.flatMap(part => part.effects),
      finish: results => {
        const starts = parts.map((_, i) => parts.slice(0, i).reduce((n, earlier) => n + earlier.effects.length, 0))
        return rebuild(parts.map((part, i) => asPart(part, results.slice(starts[i], starts[i] + part.effects.length))))
      },
      plain: false,
      type,
      cast: false,
      tuple,
      narrowed: parts.flatMap(part => part.narrowed)
    }),
    // An optional field is one effect that idles when the field is absent (see `idling`). A field with several effects
    // gets an `F.map` of its own first. The copy that holds the new value writes the test (see `Copy` in `Code.ts`).
    optional: (name, absent, value) => {
      const {
        own,
        idle,
        run,
        value: placed
      } = idling(value.effects.length === 1 ? value : one(written(value), value.type))
      return {
        part: {
          ...one(conditional([absent()], [idle], run), own, value.type, true),
          finish: ([result]) => placed(result),
          plain: false
        },
        place: result => optionalEntry(name, result, absent(true))
      }
    },
    choose: (tests, thens, otherwise) => {
      const conditions = tests.map(test => test())
      const branches = [...thens, otherwise]
      return (
        fused(conditions, branches) ??
        one(conditional(conditions, thens.map(written), written(otherwise)), otherwise.type)
      )
    },
    // A variable or a property path is put in place of the placeholder when the traversal is written, or when it
    // becomes part of a choice. Any other value is computed once, so the traversal is written here.
    bind: (mark, value, body, fresh) =>
      isPath(value)
        ? { ...body, narrowed: [...body.narrowed, { mark, value, fresh }] }
        : one(named(mark, value, written(body), fresh), body.type),
    through: (layer, x, _, wide) => {
      const own = (): Doc => ctx.outputType(layer.type)
      const option = ctx.option('Traversable', layer)
      if (option == null) {
        return one(
          ctx.delegate('traverse', layer, x, [], arg => traverseCallback(ctx, arg, written, pure)),
          own,
          wide
        )
      }
      // An `Option` is traversed without a call. It is a choice between a `Some`, whose value is traversed and wrapped
      // in a `Some` again, and a `None`. The choice is written as `fused` writes it:
      //
      //     (Option.isSome(self.note)
      //       ? (f(self.note.value) as Kind<F, R, O, E, B | undefined>)
      //       : F.of<B | undefined>(undefined))
      //     ... v1 => ({ ...self, note: (Option.isSome(self.note) ? Option.some(v1 as B) : Option.none()) })
      const [{ type: inner, shape: [, traverse] }] = layer.args // biome-ignore format: short
      // The test narrows `y`, which is `x` when `x` is a variable or a property path, and a name for `x` otherwise.
      const tested = (y: Code): Pending => {
        const value = member(y, 'value')
        const some = traverse(value) ?? pure(value, () => ctx.outputType(inner))
        const wrapped = method.product([some], ([result]) => call(raw(option('some')), [result]), wide ?? own, false)
        const none = pure(code`${raw(option('none'))}()`, wide ?? own)
        return method.choose([() => code`${raw(option('isSome'))}(${loose(y)})`], [wrapped], none)
      }
      return isPath(x) ? tested(x) : ctx.named(x, tested, method.bind)
    },
    call: (...args) => callNow(ctx, 'Traversable', method, ...args)
  }
  const pending = visit(ctx, method)
  return shape => {
    const traversal = pending(shape)
    return (x, _, wide, at) => {
      const p = traversal(x, undefined, wide, at)
      return p && written(p)
    }
  }
}

/**
 * The callback that is passed to another type's `traverse`. When the other type is applied to a type parameter, the
 * callback is the function for that type parameter. Otherwise it is a new function that traverses one value of the
 * type argument:
 *
 *     traverseList(F)(self.items, x1 => go(x1, f))
 */
function traverseCallback(
  ctx: Context,
  { type, shape: [arg, traverse] }: ShapeF_Arg<Part<Visit<Pending, void>>>,
  written: (p: Pending) => Code,
  pure: (x: Code, type: Lazy<Doc>) => Pending
): Code {
  if (arg.kind === 'TypeParam') return ctx.functionFor(arg)
  const v = variable(ctx.freshLocal('x'))
  return lambda(v.name, written(traverse(v) ?? pure(v, () => ctx.outputType(type))))
}
