/**
 * Writes one function of one type from its {@link Shape}. This file writes what is around the body: the header, and
 * for a union at the top the `switch` or the tests that tell its members apart.
 *
 *     export function mapExpr<Ann, B>(self: Expr<Ann>, f: (a: Ann) => B): Expr<B> {
 *       switch (self.type) {
 *         case "Lit":
 *           return ...
 *
 * One of four modules in `Printer/` writes what each member returns. Each module is an algebra over `ShapeF` that
 * `paraShape` folds, and is named for the method it writes: `map.ts` (which also writes `contramap`, `imap`, `bimap`
 * and `dimap`), `reduce.ts`, `reduceRightLazy.ts` and `traverse.ts`. They share `Context.ts`, which holds the state
 * of the function being written, and `common.ts`.
 */

import { block, braces, type Doc, hard, join, signature, text } from './Doc.ts'
import type { Emitter } from './Emitter.ts'
import { Context } from './Printer/Context.ts'
import { access, ifStatement, key, switchOn } from './Printer/common.ts'
import { convert } from './Printer/map.ts'
import { reduce, splitReturn } from './Printer/reduce.ts'
import { reduceRightLazyBody } from './Printer/reduceRightLazy.ts'
import { applicativeOf, traverse } from './Printer/traverse.ts'
import type { Method } from './Printer/vocabulary.ts'
import { type Case, type Derivation, type Group, groupAt, type Shape } from './Shape.ts'

export {
  type Class,
  classOf,
  consumed,
  flip,
  fresh,
  type Method,
  Mismatch,
  methodsOf,
  produced,
  type Resolved,
  through,
  type Variance
} from './Printer/vocabulary.ts'

/**
 * Writes one function of one type, as a fold over its {@link Shape}: `map`, `contramap`, `imap`, `bimap`, `dimap`,
 * `reduceRightLazy` and `traverse` as one expression, `reduce` as statements that update an accumulator.
 */
export class Printer {
  /** The name of the function, for example `mapList`. */
  private readonly name: string
  private readonly ctx: Context
  /** The type parameter of the mapped type that a record for a record parameter is, once one is written. */
  private K: string | undefined

  constructor(emitter: Emitter, name: string, d: Derivation, taken: Array<string>) {
    this.name = name
    this.ctx = new Context(emitter, d, taken)
  }

  /**
   * The type of the record for a group: under the name of each type parameter, the function type that `fn` gives for
   * it and for what the output type has in its place.
   */
  private recordType(group: Group, fn: (a: string, out: string) => Doc, optional = false): Doc {
    const { ctx } = this
    const out = (i: number): string => ctx.outputTypeParams[ctx.d.over.indexOf(group.over[i])]
    if (group.kind !== 'recordParam') {
      return braces(group.names.map((name, i) => [`${key(name)}${optional ? '?' : ''}: `, fn(name, out(i))]))
    }
    const param = group.over[0].name
    const constraint = group.over[0].constraint!
    const written = ctx.inputType(constraint)
    const keys = ['keyof ', constraint.kind === 'Ref' || constraint.kind === 'Object' ? written : ['(', written, ')']]
    this.K ??= ctx.freshTypeParam('K')
    if (optional) return [`{ [${this.K} in `, keys, ']?: ', fn(`${param}[${this.K}]`, ''), ' }']
    // Mapped over the keys of the new record, TypeScript infers that record from what the functions return.
    const mapped = fn(`${param}[${this.K}]`, `${out(0)}[${this.K}]`)
    return [`{ [${this.K} in keyof ${out(0)} & `, keys, ']: ', mapped, ' }']
  }

  /**
   * Settle what `method` puts in place of each type parameter that it is over. Returns those type parameters as the
   * function declares them: a record parameter has the constraint of the one it replaces.
   */
  private declareOutputTypeParams(method: Method): Array<Doc> {
    const { ctx } = this
    const { d } = ctx
    // Two type parameters with a function each are named as Bicovariant and Profunctor name them.
    if (d.groups.length === 2 && d.groups.every(group => group.kind === 'one')) {
      ctx.outputTypeParams = [ctx.freshTypeParam('C'), ctx.freshTypeParam('D')]
    } else if (!ctx.keyed() || method === 'map' || method === 'traverse' || method === 'bimap') {
      ctx.outputTypeParams = d.groups.flatMap(group =>
        group.kind === 'one' ? [ctx.B] : group.over.map(typeParam => ctx.freshTypeParam(typeParam.name))
      )
    }
    return ctx.outputTypeParams.map((out, i) => {
      const recordParam = d.groups.some(group => group.kind === 'recordParam' && group.over[0] === d.over[i])
      return recordParam ? [out, ' extends ', ctx.outputType(d.over[i].constraint!)] : out
    })
  }

  /** The type of the argument for a group in `map` and `bimap`: a function, whose parameter is `a`, or a record of them. */
  private mapArgumentType(group: Group, a = 'a'): Doc {
    const { ctx } = this
    if (group.kind !== 'one') return this.recordType(group, (from, out) => `(a: ${from}) => ${out}`)
    return `(${a}: ${group.names[0]}) => ${ctx.outputTypeParams[ctx.d.over.indexOf(group.over[0])]}`
  }

  /**
   * A function declaration. A parameter that the body does not use gets an underscore, for projects that compile with
   * `noUnusedParameters`: the `f` of a `map` over a type parameter that the type does not hold a value of.
   */
  private declaration(
    head: Doc,
    typeParams: ReadonlyArray<Doc>,
    params: ReadonlyArray<[name: string, type: Doc]>,
    result: Doc,
    lines: Array<Doc>
  ): Doc {
    const declared = params.map(([name, type]) => [`${this.ctx.used.has(name) ? '' : '_'}${name}: `, type])
    return block([head, signature(typeParams, declared, result)], lines)
  }

  print(method: Method): Doc {
    const { ctx } = this
    const { d, B } = ctx
    const input = `${d.typeName}<${d.params.join(', ')}>`
    const [A, A2] = d.indices.map(i => d.params[i])
    const declared = ctx.emitter.declared(d.declared.params)
    // The type parameters of the type, and those of the output type.
    const params = [...declared, ...this.declareOutputTypeParams(method)]
    const [C, D] = ctx.outputTypeParams
    const output = `${d.typeName}<${d.params.map((param, i) => ctx.outputTypeParams[d.indices.indexOf(i)] ?? param).join(', ')}>`
    const [first, second] = d.groups
    const head = `function ${this.name}`

    const converted = (args: Array<[name: string, type: Doc]>, fns: Context['converters']): Doc => {
      ctx.converters = fns
      const lines = this.functionBody(d.shape, (shape, x) => [['return ', convert(ctx)(shape)(x, 'to') ?? x]])
      ctx.useParam('self')
      return this.declaration(head, params, [['self', input], ...args], output, lines)
    }
    const fold = (b: string, lines: Array<Doc>): Doc => {
      const fn = (a: string): string => `(b: ${b}, a: ${a}) => ${B}`
      const f = ctx.keyed() ? this.recordType(first, fn, true) : fn(A)
      ctx.used.add('b')
      const args: Array<[string, Doc]> = [
        ['self', input],
        ['b', b],
        ['f', f]
      ]
      return this.declaration(head, [...declared, B], args, B, lines)
    }

    switch (method) {
      case 'map':
        return converted(
          [['f', this.mapArgumentType(first)]],
          d.names.map(() => ({ to: 'f' }))
        )
      case 'contramap':
        return converted([['f', `(b: ${B}) => ${A}`]], [{ from: 'f' }])
      case 'imap':
        return converted(
          [
            ['to', `(a: ${A}) => ${B}`],
            ['from', `(b: ${B}) => ${A}`]
          ],
          [{ to: 'to', from: 'from' }]
        )
      case 'bimap':
        return converted(
          [
            ['f', this.mapArgumentType(first)],
            ['g', this.mapArgumentType(second, first.kind === 'one' && second.kind === 'one' ? 'b' : 'a')]
          ],
          d.names.map((_, index) => ({ to: ctx.groupParams[d.groups.indexOf(groupAt(d, index))] }))
        )
      case 'dimap':
        return converted(
          [
            ['f', `(c: ${C}) => ${A}`],
            ['g', `(b: ${A2}) => ${D}`]
          ],
          [{ from: 'f' }, { to: 'g' }]
        )
      case 'reduce':
        return fold(
          B,
          this.functionBody(d.shape, (shape, x) => {
            const lines = reduce(ctx)(shape)(x, 'b')
            // With anything to fold, `self` is used.
            if (lines.length > 0) ctx.useParam('self')
            const { before, value } = splitReturn(lines, 'b')
            return [...before, ['return ', value]]
          })
        )
      case 'reduceRightLazy':
        return fold(
          `() => ${B}`,
          this.functionBody(d.shape, (shape, x) => reduceRightLazyBody(ctx, shape, x))
        )
      case 'traverse': {
        const applicative = ctx.emitter.runtimeType('typeclass/Applicative', 'Applicative')
        const typeLambda = ctx.emitter.runtimeType('HKT', 'TypeLambda')
        const lines = this.functionBody(d.shape, (shape, x) => [
          ['return ', traverse(ctx)(shape)(x, output) ?? applicativeOf(ctx, output, x)]
        ])
        ctx.useParam('self')
        const fn = (a: string, out: string): Doc => [`(a: ${a}) => `, ctx.kindOf(out)]
        const f = ctx.keyed() ? this.recordType(first, fn) : fn(A, B)
        const go = this.declaration(
          'return function go',
          [...params, ctx.R, ctx.O, ctx.E],
          [
            ['self', input],
            ['f', f]
          ],
          ctx.kindOf(output),
          lines
        )
        return block(
          [head, `<${ctx.F} extends `, typeLambda, '>(F: ', applicative, `<${ctx.F}>) {`],
          [...[...ctx.hoisted.values()].map(({ name, traversal }) => ['const ', name, ' = ', traversal]), go]
        )
      }
    }
  }

  /**
   * A function body: for a type that is a union at the top, a `switch` on its tag, or without one a test for each
   * member but the last, which returns; and otherwise the statements for the type. They are given the name of the
   * value, which is `self` except in a member that it has to be cast to.
   */
  private functionBody(shape: Shape, statements: (shape: Shape, x: string) => Array<Doc>): Array<Doc> {
    const { ctx } = this
    if (shape.kind !== 'Union') return statements(shape, 'self')
    const member = (c: Case): Array<Doc> => {
      // A name for it, since the statements mention it more than once.
      if (c.cast == null) return statements(c.shape, 'self')
      const x = ctx.freshLocal('self')
      return [['const ', x, ' = ', ctx.useParam('self'), ' as ', ctx.inputType(c.cast)], ...statements(c.shape, x)]
    }
    if (shape.tag == null) {
      const members = shape.cases.map(member)
      const last = members.at(-1)!
      // A test that comes to the same either way is left out, with those before it that are only there for it.
      const tested = members.slice(0, -1)
      while (tested.length > 0 && text(join(hard, tested.at(-1)!)) === text(join(hard, last))) tested.pop()
      return [
        ...tested.map((lines, i) => ifStatement(ctx.memberTest(ctx.useParam('self'), shape, shape.cases[i]), lines)),
        ...last
      ]
    }
    const members = shape.cases.map(c => ({ lines: member(c), labels: ctx.labels(shape, c.values) }))
    return [switchOn(access(ctx.useParam('self'), shape.tag), members)]
  }
}
