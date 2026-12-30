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

import { call, cond, type Doc, list, text } from '../Doc.ts'
import type { ShapeF_Arg } from '../Shape.derived.ts'
import type { Shape } from '../Shape.ts'
import type { Context } from './Context.ts'
import {
  access,
  arrowBody,
  bind,
  foldShape,
  key,
  type Layer,
  nothingToVisit,
  objectLiteral,
  type Part,
  shapeOf
} from './common.ts'

/**
 * The result of folding a shape for `traverse`: a function that writes the expression which traverses a value. It takes
 * the expression for the value (`x`), and returns `null` when the value holds nothing to traverse.
 *
 * `type` is the type that the result of the expression must have inside the applicative. It is `null` when that type is
 * the output type of the shape itself, which is the usual case. The caller passes a type when it needs a wider one. For
 * example, an optional field `x?: A[]` is traversed at the type `B[] | undefined`, so that both branches of the
 * conditional have the same type:
 *
 *     self.x === undefined
 *       ? F.of<B[] | undefined>(undefined)
 *       : (traverseArrayF(self.x, f) as Kind<F, R, O, E, B[] | undefined>)
 */
type Traverse = (x: Doc, type: Doc | null) => Doc | null

/**
 * Writes the union of `type` with `undefined`. A function type or a conditional type is put in parentheses first.
 * Without them, `() => A | undefined` would be read as a function that returns `A | undefined`.
 */
function orUndefined(type: Doc): Doc {
  return /=>|\?/.test(text(type)) ? ['(', type, ') | undefined'] : [type, ' | undefined']
}

/**
 * Writes a call of the applicative's `of`, which lifts `x` into `F` as a value of `type`: `F.of<Expr<B>>(x)`. The
 * type argument is written out, because the type of `x` alone is often narrower than the type that the traversal
 * returns.
 */
export function applicativeOf(type: Doc, x: Doc): Doc {
  return call(['F.of', list('<', [type], '>')], [x])
}

/**
 * Returns the algebra for `traverse`. Folding a shape with it gives a {@link Traverse}, which writes an expression that
 * runs `f` at every value of a type parameter in `x` and rebuilds `x` inside the applicative, or returns `null` when
 * `x` holds none.
 *
 * The type of every expression must be exact. `Kind<F, ...>` is invariant in its last type argument while `F` is
 * abstract, so TypeScript does not accept a `Kind` of a narrower type where a `Kind` of a wider type is expected. The
 * expected type is `type` when the caller passes one, and otherwise the output type of the shape. An expression of a
 * narrower type, such as the expression for one member of a union, is cast to the expected type. The cast is sound
 * because every applicative is covariant.
 */
export function traverse(ctx: Context): (shape: Shape) => Traverse {
  return foldShape<Traverse>(layer => (x, type) => {
    const exact = (e: Doc): Doc => (type == null ? e : ['(', e, ' as ', ctx.kindOf(type), ')'])
    switch (layer.kind) {
      case 'Const':
        return null

      case 'TypeParam':
        return exact([ctx.functionFor(layer), '(', x, ')'])

      case 'Struct': {
        const effects = collectEffects(ctx, layer, type)
        const parts: Array<Doc> = []
        for (const field of layer.fields) {
          const [, traverse] = field.shape
          if (field.name == null) {
            const e = traverse(x, null) ?? applicativeOf(ctx.outputType(field.type), x)
            parts.push(`...${effects.add(e)}`)
            continue
          }
          const fx = access(x, field.name)
          if (!field.optional) {
            const e = traverse(fx, null)
            if (e != null) parts.push(`${key(field.name)}: ${effects.add(e)}`)
            continue
          }
          const present = ctx.outputType(field.type)
          const optional = orUndefined(present)
          const e = ctx.narrowed(fx, y => traverse(y, optional))
          if (e == null) continue
          const absent = [fx, ' === undefined']
          const v = effects.add(cond([absent], [applicativeOf(optional, 'undefined')], e))
          // The result has the property exactly when the input has it, as in `map`. What `f` returned does not decide
          // it. So in the branch where the property is present, the value is cast to the type without `undefined`,
          // which `exactOptionalPropertyTypes` requires.
          parts.push(['...', cond([absent], ['{}'], objectLiteral([[`${key(field.name)}: ${v} as `, present]]))])
        }
        return effects.rebuild(() => objectLiteral([['...', ctx.spread(layer, x)], ...parts]))
      }

      case 'Tuple': {
        const effects = collectEffects(ctx, layer, type)
        const xs = ctx.elems(layer, x)
        const elems = layer.elems.map(({ rest, shape: [, traverse] }, i) => {
          const e = traverse(xs[i], null)
          return [rest ? '...' : '', e == null ? xs[i] : effects.add(e)]
        })
        return effects.rebuild(() => list('[', elems, ']'))
      }

      case 'Choice': {
        const wide = type ?? ctx.outputType(layer.type)
        return ctx.choice(
          layer,
          x,
          ([inner, traverse], i) => (i > 0 && inner.kind === 'Const' ? null : ctx.narrowed(x, y => traverse(y, wide))),
          value => applicativeOf(wide, value),
          () => wide
        )
      }

      case 'Union': {
        const wide = type ?? ctx.outputType(layer.type)
        return ctx.union(
          layer,
          x,
          ([, traverse], y) => traverse(y, wide),
          () => applicativeOf(wide, x)
        )
      }

      case 'App': {
        if (nothingToVisit(shapeOf(layer))) return null
        const option = ctx.option('Traversable', layer)
        if (option != null) {
          // An `Option` is traversed without a call. The value of a `Some` is traversed and wrapped in a `Some` again,
          // and a `None` is lifted into the applicative as it is:
          //
          //     Option.isSome(x) ? F.map(f(x.value), Option.some) : F.of<Option<B>>(Option.none())
          const [{ type: inner, shape: [, traverse] }] = layer.args // biome-ignore format: short
          const e = ctx.narrowedOption(x, y => {
            const value = access(y, 'value')
            const some = traverse(value, null) ?? applicativeOf(ctx.outputType(inner), value)
            const none = applicativeOf(ctx.outputType(layer.type), [option('none'), '()'])
            return cond([[option('isSome'), '(', y, ')']], [call('F.map', [some, option('some')])], none)
          })
          return e == null ? null : exact(e)
        }
        return exact(ctx.delegate('traverse', layer, x, [], arg => traverseCallback(ctx, arg)))
      }

      case 'Fn': {
        if (layer.params?.length !== 0) throw ctx.needsArguments('Traversable', layer)
        const r = ctx.freshLocal('r')
        const e = layer.ret[1](r, null)
        if (e == null) return null
        // The function field is called now and its result is traversed. The new function field returns the traversed
        // result.
        const v = ctx.freshLocal('v')
        const result = type ?? ['(', ctx.outputType(layer.type), ')']
        return bind(r, call('F.map', [e, [`(${v}): `, result, ` => () => ${v}`]]), [x, '()'])
      }
    }
  })
}

/**
 * Collects the effects of a struct or a tuple, and combines them left to right with `F.product`.
 *
 * `add` records one effect and returns the name of the variable that will hold its result. `rebuild` writes the
 * `F.map` call that builds the new value from those variables, or returns `null` when no effect was added. The type
 * of the new value is `type`, or the mapped type of the shape when `type` is `null`.
 */
function collectEffects(ctx: Context, shape: Layer<'Struct' | 'Tuple'>, type: Doc | null) {
  const effects: Array<Doc> = []
  const vars: Array<string> = []
  return {
    add: (e: Doc): string => {
      effects.push(e)
      return vars[vars.push(ctx.freshLocal('v')) - 1]
    },
    rebuild: (build: () => Doc): Doc | null => {
      if (effects.length === 0) return null
      const all = effects.reduce((acc, e) => call('F.product', [acc, e]))
      const pattern = vars.reduce((acc, v) => `[${acc}, ${v}]`)
      return call('F.map', [all, [`(${pattern}): `, type ?? ctx.outputType(shape.type), ' => ', arrowBody(build())]])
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
function traverseCallback(ctx: Context, { type, shape: [arg, traverse] }: ShapeF_Arg<Part<Traverse>>): Doc {
  if (arg.kind === 'TypeParam') return ctx.functionFor(arg)
  const v = ctx.freshLocal('x')
  return [v, ' => ', traverse(v, null) ?? applicativeOf(ctx.outputType(type), v)]
}
