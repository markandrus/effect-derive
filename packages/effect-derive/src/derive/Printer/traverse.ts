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

/** `(x, type)`: the value, and the type that the expression must have exactly, when it is not that of the shape. */
type Traverse = (x: Doc, type: Doc | null) => Doc | null

/** A union with `undefined`, parenthesising types that would otherwise swallow it. */
function orUndefined(type: Doc): Doc {
  return /=>|\?/.test(text(type)) ? ['(', type, ') | undefined'] : [type, ' | undefined']
}

/** A call of the applicative's `of`, which lifts `x` into `F` as a value of `type`: `F.of<Expr<B>, R, O, E>(x)`. */
export function applicativeOf(ctx: Context, type: Doc, x: Doc): Doc {
  return call(['F.of', list('<', [type, ctx.R, ctx.O, ctx.E], '>')], [x])
}

/**
 * An expression that runs `f` at every type parameter in `x` and rebuilds it inside the applicative, or `null`
 * when `x` has none.
 *
 * `Kind<F, ...>` is invariant in its last argument for an abstract `F`, so the expression's type must be exact:
 * `type` when given, otherwise the mapped type of the shape's own syntax node. Where an expression is of a
 * narrower type than asked for, such as one member of a union, it is cast: every applicative is covariant.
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
            const e = traverse(x, null) ?? applicativeOf(ctx, ctx.outputType(field.type), x)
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
          const v = effects.add(cond([absent], [applicativeOf(ctx, optional, 'undefined')], e))
          // Whether the property is there is decided on the input, as in `map`, not on what `f` returned; so the
          // result is said to be what it is when the property is there, which exactOptionalPropertyTypes asks for.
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
          value => applicativeOf(ctx, wide, value),
          () => wide
        )
      }

      case 'Union': {
        const wide = type ?? ctx.outputType(layer.type)
        return ctx.union(
          layer,
          x,
          ([, traverse], y) => traverse(y, wide),
          () => applicativeOf(ctx, wide, x)
        )
      }

      case 'App':
        if (nothingToVisit(shapeOf(layer))) return null
        return exact(ctx.delegate('traverse', layer, x, [], arg => traverseCallback(ctx, arg)))

      case 'Fn': {
        if (layer.params?.length !== 0) throw ctx.needsArguments('Traversable', layer)
        const r = ctx.freshLocal('r')
        const e = layer.ret[1](r, null)
        if (e == null) return null
        // Run the function now, and hand back one that returns the traversed result.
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
  return [v, ' => ', traverse(v, null) ?? applicativeOf(ctx, ctx.outputType(type), v)]
}
