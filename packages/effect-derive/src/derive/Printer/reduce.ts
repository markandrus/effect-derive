/**
 * Writes the body of `reduce`: statements that fold every value of a type parameter into the accumulator `b`, left to
 * right. An array is looped over, the value of an Effect `Option` is read after a test, and another type is folded by
 * its own `reduce`. The algebra of `visit.ts` decides which values are folded, and in which order.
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
  declared,
  guarded,
  ifElse,
  lambda,
  loose,
  member,
  op,
  raw,
  returning,
  separated,
  variable
} from '../Code.ts'
import type { Shape } from '../Shape.ts'
import type { Context } from './Context.ts'
import type { Part } from './common.ts'
import { callNow, type Visit, type Visitor, visit } from './visit.ts'

/**
 * The result of folding a shape for `reduce`: a function that writes the statements which fold a value into the
 * accumulator. It takes the expression for the value and the name of the accumulator variable. It returns `null` when
 * the value holds nothing to fold.
 */
type Reduce = Visit<Array<Code>, string>

/**
 * Returns the algebra for `reduce`: {@link visit}, with the steps written as statements. The statements of the parts
 * of a struct follow one another, and a choice between the members of a union is a chain of `if` statements.
 */
export function reduce(ctx: Context): (shape: Shape) => Reduce {
  const method: Visitor<Array<Code>, string> = {
    before: ctx.inputType,
    // A fold results in the accumulator, whatever the type of the value is.
    after: () => ctx.B,
    pure: () => [],
    apply: (param, x, b) => {
      const f = ctx.functionFor(param)
      const set = assign(b, code`${f}(${b}, ${loose(x)})`)
      // In a record of functions, every function is optional. A value whose function is missing is skipped.
      return [ctx.keyed(param.index) ? guarded(code`if (${f} !== undefined)`, [set]) : set]
    },
    product: parts => parts.flat(),
    // The fold of an optional field has nothing to place in a struct.
    optional: (_, absent, value) => ({ part: method.choose([absent], [[]], value), place: x => x }),
    // The chain is built from the last test backwards. A member with no statements gets no branch of its own: its test
    // is negated, and guards the statements of the members after it.
    //
    //     if (self.a !== undefined) { ... } else if (self.b === undefined) { ... }
    choose: (tests, thens, otherwise) =>
      tests.reduceRight((rest, test, i) => {
        if (thens[i].length > 0) return [ifElse(test(), thens[i], rest, i < tests.length - 1)]
        return rest.length === 0 ? rest : [ifElse(test(true), rest)]
      }, otherwise),
    // The chain has a branch for each member that is folded, in the order of the union. Its last `else` holds the
    // check for a value that is none of those members (see `tagCheck` in `Context.ts`):
    //
    //     if (self.w.t === "a") { ... } else if (self.w.t === "b") { ... } else { self.w.t satisfies "c" | "d" }
    //
    // A member without a test is the one that is left when every test fails. When it is folded, its statements are
    // the last branch, after a test that the value is none of the members that are not folded:
    //
    //     if (self.w.e === null) { ... } else if (self.w.e !== undefined) { ... }
    chooseByTag: (members, check) => {
      const folds = members.map(({ test, effect }) => ({ test, lines: effect ?? [] }))
      if (folds.every(m => m.lines.length === 0)) return null
      const rest = folds.find(m => m.test == null)
      let last: Array<Code>
      if (rest == null) {
        const left = check()
        last = left == null ? [] : [left]
      } else if (rest.lines.length === 0) {
        last = []
      } else {
        const others = folds.flatMap(m => (m.test == null || m.lines.length > 0 ? [] : [m.test(true)]))
        last = others.length === 0 ? rest.lines : [ifElse(separated(' && ', others), rest.lines)]
      }
      return folds.reduceRight((after, { test, lines }) => {
        if (test == null || lines.length === 0) return after
        return [ifElse(test(), lines, after, after.length === 1 && after[0].kind === 'If')]
      }, last)
    },
    bind: declared,
    through: (layer, x, b) => {
      const [only] = layer.args
      if (ctx.requireJointDerivation('Foldable', layer) == null && ctx.isArray('Foldable', only.target, layer.type)) {
        const [elem, reduce] = only.shape
        const v = elem.kind === 'TypeParam' ? 'a' : ctx.freshLocal('x')
        const lines = reduce(variable(v), b)
        return lines && [guarded(code`for (const ${v} of ${loose(x)})`, lines)]
      }
      const option = ctx.option('Foldable', layer)
      if (option == null) {
        return [
          assign(
            b,
            ctx.delegate('reduce', layer, x, [variable(b)], arg => reduceCallback(ctx, arg.shape))
          )
        ]
      }
      // TypeScript narrows `y` after the test only when `y` is a variable or a property path. `bind` stores any other
      // expression in a constant first, because the statements mention it twice.
      const some = (y: Code): Array<Code> | null => {
        const lines = only.shape[1](member(y, 'value'), b)
        return lines && [guarded(code`if (${raw(option('isSome'))}(${loose(y)}))`, lines)]
      }
      return ctx.named(x, some, method.bind)
    },
    call: (...args) => callNow(ctx, 'Foldable', method, ...args)
  }
  return visit(ctx, method)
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
  return lambda(head, block(returning(reduce(variable(x1), b1) ?? [], b1)))
}
