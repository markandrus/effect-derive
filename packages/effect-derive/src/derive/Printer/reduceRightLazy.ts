/**
 * Writes the body of `reduceRightLazy`: one expression that passes `f` each value of a type parameter, together with a
 * function that folds the values after it. Nothing after a value is looked at until `f` calls that function.
 *
 * `reduceRightLazy` is not a method of Foldable. It is generated because `toIterable` is written with it (see
 * `Printer.ts`), and the `toIterable` of a type calls the `reduceRightLazy` of the types in its fields.
 *
 *     return f(() => reduceRightLazyExpr<Ann, B>(self.arg, b, f), self.ann)
 *
 * A nested expression like this one is hard to read for a type with many fields. It can also become very large. A field
 * that may be absent, or whose function may be missing from a record of functions, is written as a conditional, and
 * both branches of the conditional need the fold of the fields after it. In both situations, the fold of the remaining
 * fields gets a name at each step, starting from the last field:
 *
 *     const rest1 = () => (f.Z === undefined ? b() : f.Z(b, self.z))
 *     const rest2 = () => (f.Y === undefined ? rest1() : f.Y(rest1, self.y))
 *     return (f.X === undefined ? rest2() : f.X(rest2, self.x))
 */

import { call, cell, cond, count, type Doc, list } from '../Doc.ts'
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
 * The fold of the values that come after the current one, in two forms. `fn` is an expression for a function without
 * parameters, such as `rest1` or `() => f(b, self.z)`. This is the form that `f` is given. `value` is an expression for
 * the result of calling that function, such as `rest1()` or `f(b, self.z)`. Both forms are kept so that a call of `()
 * => e` is written as `e`, and not as `(() => e)()`.
 */
interface Rest {
  fn: Doc
  value: Doc
}

/** The rest as a function that has a name: `rest1`, which is called as `rest1()`. */
const namedRest = (name: string): Rest => ({ fn: name, value: `${name}()` })
/** The rest as a new function around an expression: `() => value`. */
const lazyRest = (value: Doc): Rest => ({ fn: ['() => ', arrowBody(value)], value: arrowBody(value) })

/**
 * The result of folding a shape for `reduceRightLazy`: a function that writes the expression which folds a value. It
 * takes the expression for the value (`x`) and the fold of the values after it (`rest`). It returns `null` when the
 * value holds nothing to fold.
 */
type ReduceRightLazy = (x: Doc, rest: Rest) => Doc | null

/**
 * Returns the algebra for `reduceRightLazy`. Folding a shape with it gives a {@link ReduceRightLazy}, which writes an
 * expression for the lazy right fold of the values of type parameters in `x`, or returns `null` when `x` holds none.
 * `rest` folds the values that come after `x`. The generated code does not look at those values until `f` calls `rest`.
 */
function reduceRightLazy(ctx: Context): (shape: Shape) => ReduceRightLazy {
  return foldShape<ReduceRightLazy>(layer => (x, rest) => {
    switch (layer.kind) {
      case 'Const':
        return null

      case 'TypeParam': {
        const f = ctx.functionFor(layer)
        if (!ctx.keyed(layer.index)) return call(f, [rest.fn, x])
        // In a record of functions, every function is optional. When the function for this type parameter is missing,
        // the value is skipped and the result is the fold of the rest.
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

      case 'App': {
        if (nothingToVisit(shapeOf(layer))) return null
        const option = ctx.option('Foldable', layer)
        if (option != null) {
          // An `Option` is folded without a call: `Option.isSome(x) ? f(rest, x.value) : rest()`.
          const [, reduceRightLazy] = layer.args[0].shape
          return shareRest(ctx, rest, k =>
            ctx.narrowedOption(x, y => {
              const e = reduceRightLazy(access(y, 'value'), k)
              return e == null ? null : cond([[option('isSome'), '(', y, ')']], [e], k.value)
            })
          )
        }
        return (
          suppliedFold(ctx, layer, x, rest) ??
          ctx.delegate('reduceRightLazy', layer, x, [rest.fn], arg => reduceRightLazyCallback(ctx, arg.shape))
        )
      }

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
 * Writes the lazy fold of a value whose Foldable instance comes from an `@instance` directive. Returns `null` for any
 * other type.
 *
 * A Foldable instance has `reduce` and no lazy fold. The type checker decides, when the code is generated, which of two
 * functions of the runtime is called. When the value is an iterable of its elements, the iterable is folded, and
 * the fold stays lazy:
 *
 *     reduceRightLazyIterable<A, B>(self.items, b, f)
 *
 * Otherwise the elements are first collected into an array with the `reduce` of the instance, and the array is folded.
 * The fold then visits every element of this one value as soon as it reaches the value:
 *
 *     reduceRightLazyFromReduce<A, B>((b1, f2) => BoxFoldable.reduce(self.box, b1, f2), b, f)
 */
function suppliedFold(ctx: Context, layer: Layer<'App', ReduceRightLazy>, x: Doc, rest: Rest): Doc | null {
  if (ctx.requireJointDerivation('Foldable', layer) != null) return null
  const [arg] = layer.args
  const resolved = ctx.emitter.resolve('Foldable', arg.target, layer.type, ctx.origin)
  if (resolved.kind !== 'instance' || !resolved.supplied) return null
  const runtime = (name: string): Doc =>
    ctx.emitter.out.addRuntime(ctx.emitter.runtime('typeclass/Foldable'), name, false)
  const callback = reduceRightLazyCallback(ctx, arg.shape)
  const typeArgs = list('<', [ctx.inputType(arg.type), ctx.B], '>')
  if (ctx.emitter.iterates(layer.type, arg.target.paramIndex)) {
    return call([runtime('reduceRightLazyIterable'), typeArgs], [x, rest.fn, callback])
  }
  const [acc, push] = [ctx.freshLocal('b'), ctx.freshLocal('f')]
  const collect = [`(${acc}, ${push}) => `, call(resolved.fn('reduce'), [x, acc, push])]
  return call([runtime('reduceRightLazyFromReduce'), typeArgs], [collect, rest.fn, callback])
}

/**
 * Writes the statements of the body of `reduceRightLazy`, for the whole type or for one member of its union.
 *
 * An object or a tuple with at most three fields is written as one nested expression: `return f(() => f(b, self.y),
 * self.x)`.
 *
 * The fold of the remaining fields gets a name (`rest1`, `rest2`, ...) in two cases. The first is an object or a tuple
 * with more than three fields. The second is a field, other than the last, that needs the fold of the remaining fields
 * twice. A field needs it twice when the field is optional, when it is a union or an Effect `Option`, or when its
 * function may be missing from a record of functions: the conditional that is written for the field mentions the rest
 * in both branches. The
 * named folds are declared from the last field backwards, as in the example at the top of this file.
 */
export function reduceRightLazyBody(ctx: Context, shape: Shape, x: Doc): Array<Doc> {
  // An expression that folds anything reads `self`, so `self` is marked as used. Without one, `fallback` is returned.
  const orElse = (e: Doc | null, fallback: Doc): Doc => {
    if (e != null) ctx.useParam('self')
    return e ?? fallback
  }
  const fold = reduceRightLazy(ctx)
  // This function writes the top layer of the shape itself. The children of the top layer are folded by the algebra, as
  // anywhere else.
  const layer = mapShapeF<Shape, Part<ReduceRightLazy>>(shape, part => [part, fold(part)])
  if (layer.kind !== 'Struct' && layer.kind !== 'Tuple')
    return [['return ', orElse(fold(shape)(x, namedRest('b')), 'b()')]]
  const inner = layer.kind === 'Struct' ? layer.fields : layer.elems.filter(elem => elem.shape[0].kind !== 'Const')
  // The last field does not count: the fold after it is `b`, which has a name already.
  const needsRestTwice = inner.slice(0, -1).some(part => {
    const [partShape] = part.shape
    return (
      ('optional' in part && part.optional) ||
      partShape.kind === 'Choice' ||
      partShape.kind === 'Union' ||
      (partShape.kind === 'App' && ctx.option('Foldable', partShape) != null) ||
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
 * Writes code that may mention `rest` more than once, without writing `rest` out more than once.
 *
 * `write` is called with a placeholder for `rest`. When `rest` is a name already, or the code that `write` returns
 * mentions it only once, `rest` is written in its place. When `rest` is a larger expression and the code mentions it
 * more than once, `rest` is given a name first:
 *
 *     (rest1 => (self.inner.x === undefined ? rest1() : reduceRightLazyArray(self.inner.x, rest1, f)))(
 *       () => f(b, self.z)
 *     )
 *
 * Without the name, `() => f(b, self.z)` would be written in both branches of the conditional. Every optional field
 * would then double the code for the fields after it.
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

/**
 * Returns one fold for each field of an object, or for each element of a tuple. Each fold is a function that takes the
 * fold of the fields after it (`rest`) and writes the expression for its own field. The fold of an optional field tests
 * for the field first: `self.x === undefined ? rest() : ...`.
 */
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

/**
 * Combines the folds from {@link foldsOfParts} into one nested expression. It starts from the last field, and gives
 * each field the expression for the fields after it as its `rest`: `f(() => f(b, self.y), self.x)`.
 */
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
