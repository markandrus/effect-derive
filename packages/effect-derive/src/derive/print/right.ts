/**
 * Writes the body of `reduceRightLazy`: one expression that hands `f` each value of a type parameter together with
 * a function that folds the values after it. Nothing after a value is looked at until `f` calls that function.
 *
 *     return f(() => reduceRightLazyExpr<Ann, B>(self.arg, b, f), self.ann)
 *
 * Where there are many fields, or what follows one is needed twice because the field or its function may be absent,
 * each of those functions gets a name instead:
 *
 *     const rest1 = () => (f.Z === undefined ? b() : f.Z(b, self.z))
 *     const rest2 = () => (f.Y === undefined ? rest1() : f.Y(rest1, self.y))
 *     return (f.X === undefined ? rest2() : f.X(rest2, self.x))
 */

import { call, cell, cond, count, type Doc } from '../Doc.ts'
import { mapShapeF } from '../Shape.derived.ts'
import type { Shape } from '../Shape.ts'
import { access, bind, body, folded, inert, isName, type Layer, once, type Part, shapeOf } from './common.ts'
import type { Context } from './context.ts'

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

/** `(x, rest)`: the value, and what folds the values after it. */
type Right = (x: Doc, rest: Rest) => Doc | null

/**
 * An expression for the lazy right fold of the type parameters in `x`, or `null` when it has none. `rest` is
 * an expression for the function that folds what comes after `x`; nothing after one is looked at until `f` calls it.
 */
function right(ctx: Context): (shape: Shape) => Right {
  return folded<Right>(layer => (x, rest) => {
    switch (layer.kind) {
      case 'Const':
        return null

      case 'TypeParam': {
        const f = ctx.f(layer)
        if (!ctx.keyed(layer.index)) return call(f, [rest.fn, x])
        // One that the record has no function for is passed over.
        return shared(ctx, rest, k => cond([[f, ' === undefined']], [k.value], call(f, [k.fn, x])))
      }

      case 'Struct':
      case 'Tuple':
        return sequence(parts(ctx, layer, x), rest)

      case 'Choice':
        return shared(ctx, rest, k =>
          ctx.choice(
            layer,
            x,
            ([, right]) => ctx.narrowed(x, y => right(y, k)),
            () => k.value
          )
        )

      case 'Union':
        return shared(ctx, rest, k =>
          ctx.union(
            layer,
            x,
            ([, right], y) => right(y, k),
            () => k.value
          )
        )

      case 'App':
        if (inert(shapeOf(layer))) return null
        return ctx.delegate('reduceRightLazy', layer, x, [rest.fn], arg => righter(ctx, arg.shape))

      case 'Fn': {
        if (layer.params?.length !== 0) throw ctx.needsArguments('Foldable', layer)
        const [ret, right] = layer.ret
        if (once(ret)) return right([x, '()'], rest)
        const r = ctx.local('r')
        const e = right(r, rest)
        return e == null ? null : bind(r, e, [x, '()'])
      }
    }
  })
}

/**
 * The body of `reduceRightLazy`, for the type or for one member of its union. An object with a few fields is one
 * nested expression, `f(() => f(b, y), x)`. With more of them, or where one may be absent, or its function may
 * be, and so needs what follows it twice, the folds get names instead, last field first.
 */
export function steps(ctx: Context, shape: Shape, x: Doc): Array<Doc> {
  // With anything to fold, `self` is used.
  const or = (e: Doc | null, otherwise: Doc): Doc => {
    if (e != null) ctx.uses('self')
    return e ?? otherwise
  }
  const fold = right(ctx)
  // The top of the shape is written here; the parts under it are folded as anywhere else.
  const layer = mapShapeF<Shape, Part<Right>>(shape, part => [part, fold(part)])
  if (layer.kind !== 'Struct' && layer.kind !== 'Tuple') return [['return ', or(fold(shape)(x, named('b')), 'b()')]]
  const inner = layer.kind === 'Struct' ? layer.fields : layer.elems.filter(elem => elem.shape[0].kind !== 'Const')
  // The last one is followed by `b`, which has a name already.
  const twice = inner.slice(0, -1).some(part => {
    const [of] = part.shape
    return (
      ('optional' in part && part.optional) ||
      of.kind === 'Choice' ||
      of.kind === 'Union' ||
      (of.kind === 'TypeParam' && ctx.keyed(of.index))
    )
  })
  if (inner.length <= 3 && !twice) return [['return ', or(sequence(parts(ctx, layer, x), named('b')), 'b()')]]

  const lines: Array<Doc> = []
  let rest = 'b'
  let e: Doc | null = null
  for (const part of parts(ctx, layer, x).toReversed()) {
    if (e != null) {
      rest = ctx.local('rest')
      lines.push(['const ', rest, ' = () => ', body(e)])
    }
    e = part(named(rest))
  }
  return [...lines, ['return ', or(e, `${rest}()`)]]
}

/**
 * `rest` is written out where it is used. One that is not a name, and is used more than once, is given a name
 * first, so that the generated code does not double with every optional field.
 */
function shared(ctx: Context, rest: Rest, write: (rest: Rest) => Doc | null): Doc | null {
  if (isName(rest.fn)) return write(rest)
  const name = ctx.local('rest')
  const at = { fn: cell(name), value: cell(`${name}()`) }
  const doc = write(at)
  if (doc == null) return null
  if (count(doc, at.fn) + count(doc, at.value) > 1) return bind(name, doc, rest.fn)
  at.fn.doc = rest.fn
  at.value.doc = rest.value
  return doc
}

/** The fields of an object, or the elements of a tuple, each as a fold that is given what folds those after it. */
function parts(ctx: Context, shape: Layer<'Struct' | 'Tuple', Right>, x: Doc): Array<(rest: Rest) => Doc | null> {
  if (shape.kind === 'Tuple') {
    const xs = ctx.elems(shape, x)
    return shape.elems.map(
      ({ shape: [, right] }, i) =>
        (rest: Rest) =>
          right(xs[i], rest)
    )
  }
  return shape.fields.map(({ name, optional, shape: [, right] }) => (rest: Rest) => {
    const fx = name == null ? x : access(x, name)
    if (!optional) return right(fx, rest)
    return shared(ctx, rest, k => {
      const e = ctx.narrowed(fx, y => right(y, k))
      return e == null ? null : cond([[fx, ' === undefined']], [k.value], e)
    })
  })
}

/** Fold one part after the other, each with the fold of those after it as its `rest`. */
function sequence(parts: Array<(rest: Rest) => Doc | null>, rest: Rest): Doc | null {
  let e: Doc | null = null
  for (const part of parts.toReversed()) e = part(e == null ? rest : lazy(e)) ?? e
  return e
}

/** The function to hand to another type's `reduceRightLazy`: `f` itself, or one that folds what it is applied to. */
function righter(ctx: Context, [arg, right]: Part<Right>): Doc {
  if (arg.kind === 'TypeParam' && !ctx.keyed(arg.index)) return ctx.uses('f')
  const k = ctx.local('rest')
  const v = ctx.local('x')
  return [`(${k}, ${v}) => `, right(v, named(k)) ?? `${k}()`]
}
