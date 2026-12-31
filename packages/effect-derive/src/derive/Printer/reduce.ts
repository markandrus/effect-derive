/**
 * Writes the body of `reduce`: statements that fold every value of a type parameter into the accumulator `b`, left
 * to right. An array is looped over, the value of an Effect `Option` is read after a test, and another type is folded by
 * its own `reduce`.
 *
 *     b = f(b, self.ann)
 *     for (const x1 of self.args) b = reduceExpr<Ann, B>(x1, b, f)
 *     if (Option.isSome(self.note)) b = f(b, self.note.value)
 *     return b
 *
 * This is the one printer that writes statements. The others write one expression.
 */

import { block, breaks, cond, type Doc, isArray } from '../Doc.ts'
import type { ShapeF_Case } from '../Shape.derived.ts'
import type { Shape } from '../Shape.ts'
import type { Context } from './Context.ts'
import { access, foldShape, ifStatement, isPath, nothingToVisit, type Part, shapeOf, switchOn } from './common.ts'

/**
 * The result of folding a shape for `reduce`: a function that writes the statements which fold a value into the
 * accumulator. It takes the expression for the value (`x`) and the name of the accumulator variable (`b`). It returns
 * no statements when the value holds nothing to fold.
 */
type Reduce = (x: Doc, b: string) => Array<Doc>

/**
 * Splits the statements of a `reduce` into the statements before the `return` and the value to return. The value is
 * the accumulator `b`. When the last statement assigns to `b`, the assigned value is returned directly instead:
 *
 *     b = f(b, self.x)             b = f(b, self.x)
 *     b = f(b, self.y)      =>     return f(b, self.y)
 *     return b
 */
export function splitReturn(lines: Array<Doc>, b: Doc): { before: Array<Doc>; value: Doc } {
  const last = lines.at(-1)
  // An assignment is written as `[b, ' = ', value]` (see `reduce` below).
  const assigns = last != null && isArray(last) && last.length === 3 && last[0] === b && last[1] === ' = '
  return assigns ? { before: lines.slice(0, -1), value: last[2] } : { before: lines, value: b }
}

/**
 * Returns the algebra for `reduce`. Folding a shape with it gives a {@link Reduce}, which writes the statements that
 * fold every value of a type parameter in `x` into the accumulator variable `b`, left to right.
 */
export function reduce(ctx: Context): (shape: Shape) => Reduce {
  return foldShape<Reduce>(layer => (x, b) => {
    switch (layer.kind) {
      case 'Const':
        return []

      case 'TypeParam': {
        const f = ctx.functionFor(layer)
        const set = [b, ' = ', [f, '(', b, ', ', x, ')']]
        // In a record of functions, every function is optional. A value whose function is missing is skipped.
        return [ctx.keyed(layer.index) ? ['if (', f, ' !== undefined) ', set] : set]
      }

      case 'Struct':
        return layer.fields.flatMap(({ name, optional, shape: [, reduce] }) => {
          const fx = name == null ? x : access(x, name)
          const lines = reduce(fx, b)
          return optional && lines.length > 0 ? [ifStatement([fx, ' !== undefined'], lines)] : lines
        })

      case 'Tuple': {
        const xs = ctx.elems(layer, x)
        return layer.elems.flatMap(({ shape: [, reduce] }, i) => reduce(xs[i], b))
      }

      case 'Choice': {
        let lines = layer.rest[1](x, b)
        for (const {
          kinds,
          shape: [, reduce]
        } of layer.cases.toReversed()) {
          const inner = reduce(x, b)
          if (inner.length > 0) {
            lines = [ifStatement(ctx.kindTest(x, kinds), inner, lines.length === 0 ? '}' : block('} else {', lines))]
          } else if (lines.length > 0) {
            lines = [ifStatement(ctx.kindTest(x, kinds, true), lines)]
          }
        }
        return lines
      }

      case 'Union': {
        const member = (c: ShapeF_Case<Part<Reduce>>): Array<Doc> =>
          c.shape[1](c.cast == null ? x : ['(', x, ' as ', ctx.inputType(c.cast), ')'], b)
        if (layer.tag == null) {
          // The chain of `if` statements is built from the last member backwards. The `else` branch of each test holds
          // the statements of the members after it.
          let lines: Array<Doc> = []
          for (const c of layer.cases.toReversed()) {
            const inner = member(c)
            if (c.when == null) lines = inner
            else if (inner.length === 0) {
              if (lines.length > 0) lines = [ifStatement(ctx.memberTest(x, layer, c, true), lines)]
            } else {
              const chained = lines.length > 0 && c !== layer.cases.at(-2)
              const otherwise = lines.length === 0 ? '}' : chained ? ['} else ', lines] : block('} else {', lines)
              lines = [ifStatement(ctx.memberTest(x, layer, c), inner, otherwise)]
            }
          }
          return lines
        }
        const members = layer.cases.flatMap(c => {
          const lines = member(c)
          return lines.length === 0 ? [] : [{ labels: ctx.labels(layer, c.values), lines: [...lines, 'break'] }]
        })
        return members.length === 0 ? [] : [switchOn(access(x, layer.tag), members)]
      }

      case 'App': {
        if (nothingToVisit(shapeOf(layer))) return []
        const only = ctx.requireJointDerivation('Foldable', layer) == null ? layer.args[0] : undefined
        if (only != null && ctx.isArray('Foldable', only.target, layer.type)) {
          const [elem, reduce] = only.shape
          const v = elem.kind === 'TypeParam' ? 'a' : ctx.freshLocal('x')
          const lines = reduce(v, b)
          const head = ['for (const ', v, ' of ', x, ')']
          if (lines.length === 1 && !breaks(lines[0])) return [[head, ' ', lines[0]]]
          return lines.length === 0 ? [] : [block([head, ' {'], lines)]
        }
        const option = ctx.option('Foldable', layer)
        if (option != null) {
          // TypeScript narrows `x` after the test only when `x` is a variable or a property path. Any other expression
          // is stored in a constant first.
          const y = isPath(x) ? x : ctx.freshLocal('x')
          const lines = layer.args[0].shape[1](access(y, 'value'), b)
          if (lines.length === 0) return []
          const test = [option('isSome'), '(', y, ')']
          const guarded =
            lines.length === 1 && !breaks(lines[0]) ? [['if (', test, ') ', lines[0]]] : [ifStatement(test, lines)]
          return y === x ? guarded : [block('{', [['const ', y, ' = ', x], ...guarded])]
        }
        return [[b, ' = ', ctx.delegate('reduce', layer, x, [b], arg => reduceCallback(ctx, arg.shape))]]
      }

      case 'Fn': {
        if (layer.params?.length !== 0) throw ctx.needsArguments('Foldable', layer)
        const r = ctx.freshLocal('r')
        const lines = layer.ret[1](r, b)
        return lines.length === 0 ? [] : [block('{', [['const ', r, ' = ', x, '()'], ...lines])]
      }
    }
  })
}

/**
 * The callback that is passed to another type's `reduce`. When the other type is applied to a type parameter, the
 * callback is `f` itself. Otherwise it is a new function that folds one value of the type argument:
 *
 *     reduceList(self.items, b, (b1, x1) => reduceExpr(x1, b1, f))
 */
function reduceCallback(ctx: Context, [arg, reduce]: Part<Reduce>): Doc {
  if (arg.kind === 'TypeParam' && !ctx.keyed(arg.index)) return ctx.functionFor(arg)
  const b1 = ctx.freshLocal('b')
  const x1 = ctx.freshLocal('x')
  const head = `(${b1}, ${x1}) => `
  if (arg.kind === 'TypeParam') {
    const f = ctx.functionFor(arg)
    return [head, cond([[f, ' === undefined']], [b1], [f, `(${b1}, ${x1})`])]
  }
  const { before, value } = splitReturn(reduce(x1, b1), b1)
  if (before.length === 0 && !breaks(value)) return [head, value]
  return block([head, '{'], [...before, ['return ', value]])
}
