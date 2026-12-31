/**
 * Writes the body of `reduce`: statements that fold every value of a type parameter into the accumulator `b`, left to
 * right. An array is looped over, the value of an Effect `Option` is read after a test, and another type is folded by
 * its own `reduce`.
 *
 *     b = f(b, self.ann)
 *     for (const x1 of self.args) b = reduceExpr<Ann, B>(x1, b, f)
 *     if (Option.isSome(self.note)) b = f(b, self.note.value)
 *     return b
 *
 * This is the one printer that writes statements. The others write one expression.
 */

import {
  assign,
  block,
  type Code,
  code,
  conditional,
  declare,
  guarded,
  ifElse,
  isPath,
  lambda,
  loose,
  member,
  op,
  raw,
  returning,
  switchOn,
  variable
} from '../Code.ts'
import type { ShapeF_Case } from '../Shape.derived.ts'
import type { Shape } from '../Shape.ts'
import type { Context } from './Context.ts'
import { foldShape, nothingToVisit, type Part, shapeOf } from './common.ts'

/**
 * The result of folding a shape for `reduce`: a function that writes the statements which fold a value into the
 * accumulator. It takes the expression for the value (`x`) and the name of the accumulator variable (`b`). It returns
 * no statements when the value holds nothing to fold.
 */
type Reduce = (x: Code, b: string) => Array<Code>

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
        const set = assign(b, code`${f}(${b}, ${loose(x)})`)
        // In a record of functions, every function is optional. A value whose function is missing is skipped.
        return [ctx.keyed(layer.index) ? guarded(code`if (${f} !== undefined)`, [set]) : set]
      }

      case 'Struct':
        return layer.fields.flatMap(({ name, optional, shape: [, reduce] }) => {
          const fx = name == null ? x : member(x, name)
          const lines = reduce(fx, b)
          return optional && lines.length > 0 ? [ifElse(op`${fx} !== undefined`, lines)] : lines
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
          if (inner.length > 0) lines = [ifElse(ctx.kindTest(x, kinds), inner, lines)]
          else if (lines.length > 0) lines = [ifElse(ctx.kindTest(x, kinds, true), lines)]
        }
        return lines
      }

      case 'Union': {
        const fold = (c: ShapeF_Case<Part<Reduce>>): Array<Code> =>
          c.shape[1](c.cast == null ? x : op`${x} as ${raw(ctx.inputType(c.cast))}`, b)
        if (layer.tag == null) {
          // The chain of `if` statements is built from the last member backwards. The `else` branch of each test holds
          // the statements of the members after it, and is written as `else if` when it is the next test of the chain.
          let lines: Array<Code> = []
          for (const c of layer.cases.toReversed()) {
            const inner = fold(c)
            if (c.when == null) lines = inner
            else if (inner.length === 0) {
              if (lines.length > 0) lines = [ifElse(ctx.memberTest(x, layer, c, true), lines)]
            } else {
              lines = [ifElse(ctx.memberTest(x, layer, c), inner, lines, lines.length > 0 && c !== layer.cases.at(-2))]
            }
          }
          return lines
        }
        const clauses = layer.cases.flatMap(c => {
          const lines = fold(c)
          return lines.length === 0 ? [] : [{ labels: ctx.labels(c.values), body: [...lines, raw('break')] }]
        })
        return clauses.length === 0 ? [] : [switchOn(member(x, layer.tag), clauses)]
      }

      case 'App': {
        if (nothingToVisit(shapeOf(layer))) return []
        const only = ctx.requireJointDerivation('Foldable', layer) == null ? layer.args[0] : undefined
        if (only != null && ctx.isArray('Foldable', only.target, layer.type)) {
          const [elem, reduce] = only.shape
          const v = elem.kind === 'TypeParam' ? 'a' : ctx.freshLocal('x')
          const lines = reduce(variable(v), b)
          return lines.length === 0 ? [] : [guarded(code`for (const ${v} of ${loose(x)})`, lines)]
        }
        const option = ctx.option('Foldable', layer)
        if (option != null) {
          // TypeScript narrows `x` after the test only when `x` is a variable or a property path. Any other expression
          // is stored in a constant first.
          const constant = isPath(x) ? undefined : ctx.freshLocal('x')
          const y = constant == null ? x : variable(constant)
          const lines = layer.args[0].shape[1](member(y, 'value'), b)
          if (lines.length === 0) return []
          const test = guarded(code`if (${raw(option('isSome'))}(${loose(y)}))`, lines)
          return constant == null ? [test] : [block([declare(constant, x), test])]
        }
        return [
          assign(
            b,
            ctx.delegate('reduce', layer, x, [variable(b)], arg => reduceCallback(ctx, arg.shape))
          )
        ]
      }

      case 'Fn': {
        if (layer.params?.length !== 0) throw ctx.needsArguments('Foldable', layer)
        const r = ctx.freshLocal('r')
        const lines = layer.ret[1](variable(r), b)
        return lines.length === 0 ? [] : [block([declare(r, code`${x}()`), ...lines])]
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
function reduceCallback(ctx: Context, [arg, reduce]: Part<Reduce>): Code {
  if (arg.kind === 'TypeParam' && !ctx.keyed(arg.index)) return ctx.functionFor(arg)
  const b1 = ctx.freshLocal('b')
  const x1 = ctx.freshLocal('x')
  const head = `(${b1}, ${x1})`
  if (arg.kind === 'TypeParam') {
    const f = ctx.functionFor(arg)
    return lambda(head, conditional([op`${f} === undefined`], [variable(b1)], code`${f}(${b1}, ${x1})`))
  }
  return lambda(head, block(returning(reduce(variable(x1), b1), b1)))
}
