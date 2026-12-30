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
import type { Context } from './Context.ts'
import {
  access,
  arrowBody,
  bind,
  foldShape,
  isName,
  type Layer,
  mentionsValueOnce,
  nothingToVisit,
  type Part,
  shapeOf
} from './common.ts'

/**
 * What folds the rest of a value in `reduceRightLazy`: a function without parameters, and its value. They are kept
 * together so that the value of `() => e` is written `e`.
 */
interface Rest {
  fn: Doc
  value: Doc
}

const namedRest = (name: string): Rest => ({ fn: name, value: `${name}()` })
const lazyRest = (value: Doc): Rest => ({ fn: ['() => ', arrowBody(value)], value: arrowBody(value) })

/** `(x, rest)`: the value, and what folds the values after it. */
type ReduceRightLazy = (x: Doc, rest: Rest) => Doc | null

/**
 * An expression for the lazy right fold of the type parameters in `x`, or `null` when it has none. `rest` is
 * an expression for the function that folds what comes after `x`; nothing after one is looked at until `f` calls it.
 */
function reduceRightLazy(ctx: Context): (shape: Shape) => ReduceRightLazy {
  return foldShape<ReduceRightLazy>(layer => (x, rest) => {
    switch (layer.kind) {
      case 'Const':
        return null

      case 'TypeParam': {
        const f = ctx.functionFor(layer)
        if (!ctx.keyed(layer.index)) return call(f, [rest.fn, x])
        // One that the record has no function for is passed over.
        return shareRest(ctx, rest, k => cond([[f, ' === undefined']], [k.value], call(f, [k.fn, x])))
      }

      case 'Struct':
      case 'Tuple':
        return sequence(foldsOfParts(ctx, layer, x), rest)

      case 'Choice':
        return shareRest(ctx, rest, k =>
          ctx.choice(
            layer,
            x,
            ([, reduceRightLazy]) => ctx.narrowed(x, y => reduceRightLazy(y, k)),
            () => k.value
          )
        )

      case 'Union':
        return shareRest(ctx, rest, k =>
          ctx.union(
            layer,
            x,
            ([, reduceRightLazy], y) => reduceRightLazy(y, k),
            () => k.value
          )
        )

      case 'App':
        if (nothingToVisit(shapeOf(layer))) return null
        return ctx.delegate('reduceRightLazy', layer, x, [rest.fn], arg => reduceRightLazyCallback(ctx, arg.shape))

      case 'Fn': {
        if (layer.params?.length !== 0) throw ctx.needsArguments('Foldable', layer)
        const [ret, reduceRightLazy] = layer.ret
        if (mentionsValueOnce(ret)) return reduceRightLazy([x, '()'], rest)
        const r = ctx.freshLocal('r')
        const e = reduceRightLazy(r, rest)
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
export function reduceRightLazyBody(ctx: Context, shape: Shape, x: Doc): Array<Doc> {
  // An expression that folds anything reads `self`, so `self` is marked as used. Without one, `fallback` is returned.
  const orElse = (e: Doc | null, fallback: Doc): Doc => {
    if (e != null) ctx.useParam('self')
    return e ?? fallback
  }
  const fold = reduceRightLazy(ctx)
  // The top of the shape is written here; the parts under it are folded as anywhere else.
  const layer = mapShapeF<Shape, Part<ReduceRightLazy>>(shape, part => [part, fold(part)])
  if (layer.kind !== 'Struct' && layer.kind !== 'Tuple')
    return [['return ', orElse(fold(shape)(x, namedRest('b')), 'b()')]]
  const inner = layer.kind === 'Struct' ? layer.fields : layer.elems.filter(elem => elem.shape[0].kind !== 'Const')
  // The last one is followed by `b`, which has a name already.
  const needsRestTwice = inner.slice(0, -1).some(part => {
    const [partShape] = part.shape
    return (
      ('optional' in part && part.optional) ||
      partShape.kind === 'Choice' ||
      partShape.kind === 'Union' ||
      (partShape.kind === 'TypeParam' && ctx.keyed(partShape.index))
    )
  })
  if (inner.length <= 3 && !needsRestTwice)
    return [['return ', orElse(sequence(foldsOfParts(ctx, layer, x), namedRest('b')), 'b()')]]

  const lines: Array<Doc> = []
  let rest = 'b'
  let e: Doc | null = null
  for (const part of foldsOfParts(ctx, layer, x).toReversed()) {
    if (e != null) {
      rest = ctx.freshLocal('rest')
      lines.push(['const ', rest, ' = () => ', arrowBody(e)])
    }
    e = part(namedRest(rest))
  }
  return [...lines, ['return ', orElse(e, `${rest}()`)]]
}

/**
 * `rest` is written out where it is used. One that is not a name, and is used more than once, is given a name
 * first, so that the generated code does not double with every optional field.
 */
function shareRest(ctx: Context, rest: Rest, write: (rest: Rest) => Doc | null): Doc | null {
  if (isName(rest.fn)) return write(rest)
  const name = ctx.freshLocal('rest')
  const at = { fn: cell(name), value: cell(`${name}()`) }
  const doc = write(at)
  if (doc == null) return null
  if (count(doc, at.fn) + count(doc, at.value) > 1) return bind(name, doc, rest.fn)
  at.fn.doc = rest.fn
  at.value.doc = rest.value
  return doc
}

/** The fields of an object, or the elements of a tuple, each as a fold that is given what folds those after it. */
function foldsOfParts(
  ctx: Context,
  shape: Layer<'Struct' | 'Tuple', ReduceRightLazy>,
  x: Doc
): Array<(rest: Rest) => Doc | null> {
  if (shape.kind === 'Tuple') {
    const xs = ctx.elems(shape, x)
    return shape.elems.map(
      ({ shape: [, reduceRightLazy] }, i) =>
        (rest: Rest) =>
          reduceRightLazy(xs[i], rest)
    )
  }
  return shape.fields.map(({ name, optional, shape: [, reduceRightLazy] }) => (rest: Rest) => {
    const fx = name == null ? x : access(x, name)
    if (!optional) return reduceRightLazy(fx, rest)
    return shareRest(ctx, rest, k => {
      const e = ctx.narrowed(fx, y => reduceRightLazy(y, k))
      return e == null ? null : cond([[fx, ' === undefined']], [k.value], e)
    })
  })
}

/** Fold one part after the other, each with the fold of those after it as its `rest`. */
function sequence(parts: Array<(rest: Rest) => Doc | null>, rest: Rest): Doc | null {
  let e: Doc | null = null
  for (const part of parts.toReversed()) e = part(e == null ? rest : lazyRest(e)) ?? e
  return e
}

/**
 * The callback that is passed to another type's `reduceRightLazy`. When the other type is applied to a type parameter,
 * the callback is `f` itself. Otherwise it is a new function that folds one value of the type argument:
 *
 *     reduceRightLazyList(self.items, b, (rest1, x1) => reduceRightLazyExpr(x1, rest1, f))
 */
function reduceRightLazyCallback(ctx: Context, [arg, reduceRightLazy]: Part<ReduceRightLazy>): Doc {
  if (arg.kind === 'TypeParam' && !ctx.keyed(arg.index)) return ctx.useParam('f')
  const k = ctx.freshLocal('rest')
  const v = ctx.freshLocal('x')
  return [`(${k}, ${v}) => `, reduceRightLazy(v, namedRest(k)) ?? `${k}()`]
}
