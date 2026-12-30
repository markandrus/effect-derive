/**
 * Writes one generated function, such as `mapExpr`, from the {@link Shape} of its type.
 *
 * This file writes the parts around the body: the signature and, when the type is a union, the `switch` or the `if`
 * tests that tell the members of the union apart.
 *
 *     export function mapExpr<Ann, B>(self: Expr<Ann>, f: (a: Ann) => B): Expr<B> {
 *       switch (self.type) {
 *         case "Lit":
 *           return ...
 *
 * The four modules in `Printer/` write what each member returns. Each module is named for the method it writes:
 * `map.ts` (which also writes `contramap`, `imap`, `bimap` and `dimap`), `reduce.ts`, `reduceRightLazy.ts` and
 * `traverse.ts`. Each one is an algebra over `ShapeF`, and `paraShape` folds the shape with it.
 *
 * `toIterable` needs no module. Its body is one call of the type's `reduceRightLazy`, and this file writes it (see
 * {@link Printer.toIterable}).
 *
 * See `Printer/Context.ts` for the state of the function being written, and `Printer/common.ts` for the helpers that
 * the four modules share.
 */

import { block, braces, call, type Doc, hard, join, list, signature, text } from './Doc.ts'
import type { Emitter } from './Emitter.ts'
import { Context } from './Printer/Context.ts'
import { access, ifStatement, key, objectLiteral, switchOn } from './Printer/common.ts'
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
  instanceMethodsOf,
  type Method,
  Mismatch,
  methodsOf,
  produced,
  type Resolved,
  through,
  type Variance
} from './Printer/vocabulary.ts'

/**
 * Writes one generated function of one type, as a fold over the {@link Shape} of the type. The body of `reduce` is a
 * list of statements that update an accumulator. The body of every other method (`map`, `contramap`, `imap`, `bimap`,
 * `dimap`, `reduceRightLazy` and `traverse`) is one expression. `toIterable` is not a fold over the shape: it calls
 * `reduceRightLazy`.
 */
export class Printer {
  /** The name of the function: `mapList`. */
  private readonly name: string
  private readonly ctx: Context
  /**
   * The name of the key in the mapped type of a record of functions for a record parameter: the `K` in `{ [K in keyof
   * R2 & keyof SyntaxSorts]: (a: R[K]) => R2[K] }`. It is chosen the first time such a type is written.
   */
  private K: string | undefined

  constructor(emitter: Emitter, name: string, d: Derivation, taken: Array<string>) {
    this.name = name
    this.ctx = new Context(emitter, d, taken)
  }

  /**
   * Returns the type of the record of functions that the generated function takes for a group of several type
   * parameters, or for a record parameter. `fn` writes the type of one function. It is given the type that the function
   * converts, and the type that replaces it in the output:
   *
   *     { A: (a: A) => A1; B: (a: B) => B2 }                              several type parameters
   *     { [K in keyof R2 & keyof SyntaxSorts]: (a: R[K]) => R2[K] }       a record parameter
   *
   * With `optional`, every function of the record may be left out (`{ A?: ...; B?: ... }`), as in `reduce`.
   */
  private recordType(group: Group, fn: (a: string, out: string) => Doc, optional = false): Doc {
    const { ctx } = this
    const out = (i: number): string => ctx.outputTypeParams[ctx.d.over.indexOf(group.over[i])]
    if (group.kind !== 'recordParam') {
      return braces(group.names.map((name, i) => [`${key(name)}${optional ? '?' : ''}: `, fn(name, out(i))]))
    }
    const param = group.over[0].name
    const keys = this.keysOf(group)
    this.K ??= ctx.freshTypeParam('K')
    if (optional) return [`{ [${this.K} in `, keys, ']?: ', fn(`${param}[${this.K}]`, ''), ' }']
    // The mapped type ranges over the keys of the output record (`R2` above), so TypeScript can infer the output record
    // from what the functions return.
    const mapped = fn(`${param}[${this.K}]`, `${out(0)}[${this.K}]`)
    return [`{ [${this.K} in keyof ${out(0)} & `, keys, ']: ', mapped, ' }']
  }

  /** Writes the type of the keys of a record parameter, from its constraint: `keyof SyntaxSorts`. */
  private keysOf(group: Group): Doc {
    const constraint = group.over[0].constraint!
    const written = this.ctx.inputType(constraint)
    return ['keyof ', constraint.kind === 'Ref' || constraint.kind === 'Object' ? written : ['(', written, ')']]
  }

  /**
   * Writes `toIterable`, which returns the values of a type parameter as a lazy iterable. The body gives the type's
   * `reduceRightLazy` to `lazyIterable` of the runtime, which turns the lazy fold into an iterable:
   *
   *     export function toIterableExpr<Ann>(self: Expr<Ann>): Iterable<Ann> {
   *       return lazyIterable<Ann>((b, f) => reduceRightLazyExpr<Ann, LazyList<Ann>>(self, b, f))
   *     }
   *
   * A derivation over several type parameters, or over a record parameter, has values of several types. Its iterable
   * yields each value in a pair with the name of its type parameter or property, so that the caller can tell the
   * values apart:
   *
   *     export function toIterableBothOverAB<A, B>(self: Both<A, B>): Iterable<readonly ["A", A] | readonly ["B", B]> {
   *       return lazyIterable<readonly ["A", A] | readonly ["B", B]>(
   *         (b, f) =>
   *           reduceRightLazyBothOverAB<A, B, LazyList<readonly ["A", A] | readonly ["B", B]>>(
   *             self, b, { A: (rest, a) => f(rest, ["A", a]), B: (rest, a) => f(rest, ["B", a]) }
   *           )
   *       )
   *     }
   *
   * For a record parameter, the type of the pairs is written from the constraint:
   * `{ [K in keyof SyntaxSorts]: readonly [K, R[K]] }[keyof SyntaxSorts]`.
   */
  private toIterable(head: string, input: string, declared: ReadonlyArray<string>): Doc {
    const { ctx } = this
    const { d } = ctx
    const [group] = d.groups
    const foldable = ctx.emitter.runtime('typeclass/Foldable')
    const lazyList = ctx.emitter.out.addRuntime(foldable, 'LazyList')
    const lazyIterable = ctx.emitter.out.addRuntime(foldable, 'lazyIterable', false)
    const fold = ctx.emitter.ensureFunction('reduceRightLazy', d)
    const pair = (name: string, value: string): string => `readonly [${name}, ${value}]`
    let element: Doc = group.names[0]
    if (group.kind === 'several')
      element = join(
        ' | ',
        group.names.map(name => pair(JSON.stringify(name), name))
      )
    if (group.kind === 'recordParam') {
      const keys = this.keysOf(group)
      this.K ??= ctx.freshTypeParam('K')
      element = [`{ [${this.K} in `, keys, `]: ${pair(this.K, `${group.over[0].name}[${this.K}]`)} }[`, keys, ']']
    }
    const fns =
      group.kind === 'one'
        ? 'f'
        : objectLiteral(group.names.map(name => `${key(name)}: (rest, a) => f(rest, [${JSON.stringify(name)}, a])`))
    const folded = call(
      [fold, list('<', [...d.params, [lazyList, list('<', [element], '>')]], '>')],
      [ctx.useParam('self'), 'b', fns]
    )
    const body = ['return ', call([lazyIterable, list('<', [element], '>')], [['(b, f) => ', folded]])]
    return this.declaration(head, declared, [['self', input]], ['Iterable<', element, '>'], [body])
  }

  /**
   * Chooses the output type parameters of `method`: the type parameters that replace, in the result type, the ones that
   * the function is over (the `B` of `mapList<A, B>`). Stores their names in `ctx.outputTypeParams`, and returns them
   * as the signature declares them. An output type parameter that replaces a record parameter is declared with the same
   * constraint: `R2 extends SyntaxSorts`.
   */
  private declareOutputTypeParams(method: Method): Array<Doc> {
    const { ctx } = this
    const { d } = ctx
    // A derivation over two type parameters with a function each names its outputs `C` and `D`, as Bicovariant and
    // Profunctor do.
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

  /**
   * Returns the type of the argument that `map` or `bimap` takes for a group. For one type parameter it is a function
   * type, `(a: A) => B`, whose parameter is named `a`. For several type parameters, or for a record parameter, it is
   * the type of a record of such functions (see {@link Printer.recordType}).
   */
  private mapArgumentType(group: Group, a = 'a'): Doc {
    const { ctx } = this
    if (group.kind !== 'one') return this.recordType(group, (from, out) => `(a: ${from}) => ${out}`)
    return `(${a}: ${group.names[0]}) => ${ctx.outputTypeParams[ctx.d.over.indexOf(group.over[0])]}`
  }

  /**
   * Writes a function declaration. A parameter that the body never uses is declared with a leading underscore, so that
   * a project that compiles with `noUnusedParameters` accepts the file. For example, `map` over a type parameter that
   * no field of the type mentions declares `_f`.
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
    if (method === 'toIterable') return this.toIterable(head, input, declared)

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
            // `self` is read only when there is something to fold.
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
   * Writes the body of the function. `statements` writes the statements for one shape, given the name of the value.
   *
   * For a type that is not a union, the body is the statements for the type. For a union with a tag, the body is a
   * `switch` on the tag with a clause for each member. For a union without a tag, every member except the last gets an
   * `if` test whose statements return, and the statements of the last member follow without a test.
   *
   * The value is named `self`, except in a member that TypeScript does not narrow `self` to. There, `self` is cast to
   * the type of the member and given a new name first: `const self1 = self as Leaf<A>`.
   */
  private functionBody(shape: Shape, statements: (shape: Shape, x: string) => Array<Doc>): Array<Doc> {
    const { ctx } = this
    if (shape.kind !== 'Union') return statements(shape, 'self')
    const member = (c: Case): Array<Doc> => {
      if (c.cast == null) return statements(c.shape, 'self')
      // The cast value gets a name, because the statements mention it more than once.
      const x = ctx.freshLocal('self')
      return [['const ', x, ' = ', ctx.useParam('self'), ' as ', ctx.inputType(c.cast)], ...statements(c.shape, x)]
    }
    if (shape.tag == null) {
      const members = shape.cases.map(member)
      const last = members.at(-1)!
      // When the last tested member has the same statements as the final member, its test changes nothing, so the test
      // is dropped. The same check is then repeated for the test before it.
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
