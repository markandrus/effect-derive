/**
 * Writes the body of the function `go` that `traverse` returns: one expression that runs `f` at every value of a
 * type parameter and rebuilds the value inside the applicative `F`. The effects of the fields are combined left to
 * right with `F.product`, and a value without any is lifted with `F.of`.
 *
 *     return F.map(
 *       F.product(f(self.ann), go<Ann, B, R, O, E>(self.arg, f)),
 *       ([v3, v4]): Expr<B> => ({ ...self, ann: v3, arg: v4 })
 *     )
 */

import { type Code, call, code, conditional, lambda, loose, member, named, raw, variable } from '../Code.ts'
import { type Doc, list } from '../Doc.ts'
import type { ShapeF_Arg } from '../Shape.derived.ts'
import type { Shape } from '../Shape.ts'
import type { Context } from './Context.ts'
import type { Part } from './common.ts'
import { callNow, expression, type Lazy, type Visit, type Visitor, visit } from './visit.ts'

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
 * Returns the algebra for `traverse`: {@link visit}, with the steps written as calls of the applicative `F`.
 *
 * The type of every expression must be exact. `Kind<F, ...>` is invariant in its last type argument while `F` is
 * abstract, so TypeScript does not accept a `Kind` of a narrower type where a `Kind` of a wider type is expected. The
 * expected type is `wide` when the caller passes one, and otherwise the output type of the shape. A struct or a tuple
 * is rebuilt by a function whose result type is written out. Any other expression of a narrower type is cast to the
 * expected type. The cast is sound because every applicative is covariant.
 */
export function traverse(ctx: Context): (shape: Shape) => Traverse {
  const exact = (e: Code, wide?: Lazy<Doc>): Code =>
    wide == null ? e : code`(${loose(e)} as ${raw(ctx.kindOf(wide()))})`
  const method: Visitor<Code, void> = {
    before: ctx.inputType,
    after: type => ctx.outputType(type),
    pure: (x, type) => applicativeOf(ctx, type(), x),
    apply: (param, x, _, wide) => exact(code`${ctx.functionFor(param)}(${loose(x)})`, wide),
    // The effects are combined left to right with `F.product`, which nests the results in pairs: `[[v1, v2], v3]`.
    product: (effects, rebuild, type) => {
      const vars = effects.map(() => variable(ctx.freshLocal('v')))
      const all = effects.reduce((acc, e) => call(raw(applicative(ctx, 'product')), [acc, e]))
      const pattern = vars.map(v => v.name).reduce((acc, v) => `[${acc}, ${v}]`)
      return call(raw(applicative(ctx, 'map')), [all, lambda([`(${pattern}): `, type()], rebuild(vars))])
    },
    ...expression,
    through: (layer, x, _, wide) => {
      const option = ctx.option('Traversable', layer)
      if (option == null)
        return exact(
          ctx.delegate('traverse', layer, x, [], arg => traverseCallback(ctx, arg)),
          wide
        )
      // An `Option` is traversed without a call. The value of a `Some` is traversed and wrapped in a `Some` again,
      // and a `None` is lifted into the applicative as it is:
      //
      //     Option.isSome(x) ? F.map(f(x.value), Option.some) : F.of<Option<B>>(Option.none())
      const [{ type: inner, shape: [, traverse] }] = layer.args // biome-ignore format: short
      // The test narrows `y`, which is `x` when `x` is a variable or a property path, and a name for `x` otherwise.
      const tested = (y: Code): Code => {
        const value = member(y, 'value')
        const some = traverse(value) ?? applicativeOf(ctx, ctx.outputType(inner), value)
        const none = applicativeOf(ctx, ctx.outputType(layer.type), code`${raw(option('none'))}()`)
        const isSome = code`${raw(option('isSome'))}(${loose(y)})`
        return exact(
          conditional([isSome], [call(raw(applicative(ctx, 'map')), [some, raw(option('some'))])], none),
          wide
        )
      }
      return ctx.named(x, tested, named)
    },
    call: (...args) => callNow(ctx, 'Traversable', method, ...args)
  }
  return visit(ctx, method)
}

/**
 * The callback that is passed to another type's `traverse`. When the other type is applied to a type parameter, the
 * callback is the function for that type parameter. Otherwise it is a new function that traverses one value of the
 * type argument:
 *
 *     traverseList(F)(self.items, x1 => go(x1, f))
 */
function traverseCallback(ctx: Context, { type, shape: [arg, traverse] }: ShapeF_Arg<Part<Traverse>>): Code {
  if (arg.kind === 'TypeParam') return ctx.functionFor(arg)
  const v = variable(ctx.freshLocal('x'))
  return lambda(v.name, traverse(v) ?? applicativeOf(ctx, ctx.outputType(type), v))
}
