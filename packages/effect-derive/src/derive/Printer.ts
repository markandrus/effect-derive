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
 * The modules in `Printer/` write what each member returns. `visit.ts` has the one algebra over `ShapeF` that every
 * method uses, and `paraShape` folds the shape with it. The algebra decides which values a method visits, and in which
 * order. Three modules say how a method writes each step, and each is named for the method it writes: `map.ts` (which
 * also writes `contramap`, `imap`, `bimap` and `dimap`), `reduce.ts` and `traverse.ts`.
 *
 * The modules do not write text. They build the body as a `Code` (see `Code.ts`), a tree of expressions and
 * statements, and this file converts the finished tree to a `Doc`.
 *
 * See `Printer/Context.ts` for the state of the function being written, and `Printer/common.ts` for the helpers that
 * the modules share. `Printer/vocabulary.ts` has the types and constants that the rest of the generator also
 * uses, such as `Method` and `Mismatch`. This file exports them again.
 */

import {
  type Code,
  declared,
  ifElse,
  key,
  member,
  op,
  raw,
  returning,
  returns,
  sequenced,
  statements,
  switchOn,
  variable
} from './Code.ts'
import { block, braces, type Doc, list, signature } from './Doc.ts'
import type { Emitter } from './Emitter.ts'
import { Context } from './Printer/Context.ts'
import { nothingToVisit } from './Printer/common.ts'
import { convert } from './Printer/map.ts'
import { reduce } from './Printer/reduce.ts'
import { applicativeOf, traverse } from './Printer/traverse.ts'
import type { Method } from './Printer/vocabulary.ts'
import { type Case, type Derivation, type Group, groupAt, type Shape } from './Shape.ts'

export {
  type Class,
  classOf,
  composeVariance,
  consumed,
  flip,
  fresh,
  type Method,
  Mismatch,
  methodOf,
  overGroups,
  produced,
  type Resolved,
  type Variance
} from './Printer/vocabulary.ts'

/** The parts of the signature of a generated function, as the function declares them. */
interface Signature {
  typeParams: ReadonlyArray<Doc>
  params: ReadonlyArray<[name: string, type: Doc]>
  result: Doc
  /** For `traverse`, the type of the new structure, which the result has inside the applicative. */
  output?: Doc
}

/**
 * Writes one generated function of one type, as a fold over the {@link Shape} of the type. The body of `reduce` is a
 * list of statements that update an accumulator. The body of every other method (`map`, `contramap`, `imap`, `bimap`,
 * `dimap` and `traverse`) is one expression.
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
   * Chooses the output type parameters of `method`: the type parameters that replace, in the result type, the ones that
   * the function is over (the `B` of `mapList<A, B>`). Stores their names in `ctx.outputTypeParams`, and returns them
   * as the signature declares them. An output type parameter that replaces a record parameter is declared with the same
   * constraint: `R2 extends SyntaxSorts`.
   */
  private declareOutputTypeParams(method: Method): Array<Doc> {
    const { ctx } = this
    const { d } = ctx
    const folds = method === 'reduce' || method === 'bireduce'
    // A derivation over two type parameters with a function each names its outputs `C` and `D`, as Bicovariant and
    // Profunctor do.
    if (d.groups.length === 2 && d.groups.every(group => group.kind === 'one')) {
      ctx.outputTypeParams = [ctx.freshTypeParam('C'), ctx.freshTypeParam('D')]
    } else if (!ctx.keyed() || !folds) {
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
   * Returns the type of the argument that a method takes for a group. For one type parameter it is the function type
   * that `fn` writes, given the type parameter and its output type parameter: `(a: A) => B`. For several type
   * parameters, or for a record parameter, it is the type of a record of such functions (see
   * {@link Printer.recordType}). With `optional`, every function of a record may be left out.
   */
  private argumentType(group: Group, fn: (a: string, out: string) => Doc, optional = false): Doc {
    const { ctx } = this
    if (group.kind !== 'one') return this.recordType(group, fn, optional)
    return fn(group.names[0], ctx.outputTypeParams[ctx.d.over.indexOf(group.over[0])])
  }

  /**
   * Returns the parts of the signature of the function for `method`. `at` writes the type of `self` and the type of
   * the result from their type arguments. Unless {@link Printer.functionType} passes another, it writes the type of the
   * derivation: `List<A>` and `List<B>`.
   *
   * For `traverse`, the signature is that of the inner function `go`, which the outer function returns:
   *
   *     <A, B, R, O, E>(self: List<A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, List<B>>
   */
  private signatureOf(
    method: Method,
    at: (typeArgs: ReadonlyArray<string>) => Doc = typeArgs => `${this.ctx.d.typeName}<${typeArgs.join(', ')}>`
  ): Signature {
    const { ctx } = this
    const { d, B } = ctx
    const declared = ctx.emitter.declared(d.declared.params)
    // The type parameters of the type, and those of the output type.
    const typeParams = [...declared, ...this.declareOutputTypeParams(method)]
    const [A, A2] = d.indices.map(i => d.params[i])
    const [C, D] = ctx.outputTypeParams
    const input = at(d.params)
    const output = at(d.params.map((param, i) => ctx.outputTypeParams[d.indices.indexOf(i)] ?? param))
    /** One parameter for each group, named `f` and `g`. `fn` writes the type of the function for one type parameter. */
    const functions = (fn: (a: string, out: string, i: number) => Doc, optional = false): Array<[string, Doc]> =>
      d.groups.map((group, i) => [ctx.groupParams[i], this.argumentType(group, (a, out) => fn(a, out, i), optional)])
    const self: [string, Doc] = ['self', input]

    switch (method) {
      case 'map':
        return { typeParams, params: [self, ...functions((a, out) => `(a: ${a}) => ${out}`)], result: output }
      case 'bimap': {
        // With a function for each of the two type parameters, the parameters of the functions are named `a` and `b`.
        const letters = d.groups.every(group => group.kind === 'one') ? ['a', 'b'] : ['a', 'a']
        const params = functions((a, out, i) => `(${letters[i]}: ${a}) => ${out}`)
        return { typeParams, params: [self, ...params], result: output }
      }
      case 'contramap':
        return { typeParams, params: [self, ['f', `(b: ${B}) => ${A}`]], result: output }
      case 'imap': {
        const params: Array<[string, Doc]> = [
          ['to', `(a: ${A}) => ${B}`],
          ['from', `(b: ${B}) => ${A}`]
        ]
        return { typeParams, params: [self, ...params], result: output }
      }
      case 'dimap': {
        const params: Array<[string, Doc]> = [
          ['f', `(c: ${C}) => ${A}`],
          ['g', `(b: ${A2}) => ${D}`]
        ]
        return { typeParams, params: [self, ...params], result: output }
      }
      case 'reduce':
      case 'bireduce': {
        const params = functions(a => `(b: ${B}, a: ${a}) => ${B}`, true)
        return { typeParams: [...declared, B], params: [self, ['b', B], ...params], result: B }
      }
      case 'traverse':
      case 'bitraverse': {
        const params = functions((a, out) => [`(a: ${a}) => `, ctx.kindOf(out)])
        return {
          typeParams: [...typeParams, ctx.R, ctx.O, ctx.E],
          params: [self, ...params],
          result: ctx.kindOf(output),
          output
        }
      }
    }
  }

  /**
   * Returns the text that opens the outer function of `traverse`, which takes the applicative: `<F extends
   * TypeLambda>(F: Applicative<F>)`. `name` is the name that the parameter is declared with.
   */
  private applicativeParam(name = 'F'): Doc {
    const { ctx } = this
    const applicative = ctx.emitter.runtimeType('typeclass/Applicative', 'Applicative')
    return [
      `<${ctx.F} extends `,
      ctx.emitter.runtimeType('HKT', 'TypeLambda'),
      `>(${name}: `,
      applicative,
      `<${ctx.F}>)`
    ]
  }

  /**
   * Writes the type of the function for `method`, with the type of `self` and of the result as `at` writes them from
   * their type arguments. A family uses it for the type of a record that has the function of every sort (see
   * `Emitter/family.ts`). There, the derivation is that of the record of base functors, and `at` writes the base
   * functor of one sort:
   *
   *     <R extends SyntaxSorts, B>(
   *       self: SyntaxLayer<R, Sort>,
   *       b: B,
   *       f: { [K in keyof SyntaxSorts]?: (b: B, a: R[K]) => B }
   *     ) => B
   */
  functionType(method: Method, at: (typeArgs: ReadonlyArray<string>) => Doc): Doc {
    const { typeParams, params, result } = this.signatureOf(method, at)
    const inner = [
      list('<', typeParams, '>'),
      list(
        '(',
        params.map(([name, type]) => [`${name}: `, type]),
        ')'
      ),
      ' => ',
      result
    ]
    return method === 'traverse' || method === 'bitraverse' ? [this.applicativeParam(), ' => ', inner] : inner
  }

  /** Returns the name that a parameter is declared with: `_f` when the body never uses the parameter `f`. */
  private declaredName(param: string): string {
    return this.ctx.used.has(param) ? param : `_${param}`
  }

  /**
   * Writes a function declaration. A parameter that the body never uses is declared with a leading underscore, so that
   * a project that compiles with `noUnusedParameters` accepts the file. For example, `map` over a type parameter that
   * no field of the type mentions declares `_f`.
   *
   * A struct with an optional property that `body` rebuilds is written as statements here (see `sequenced` in
   * `Code.ts`).
   */
  private declaration(head: Doc, { typeParams, params, result }: Signature, body: Array<Code>): Doc {
    const declared = params.map(([name, type]) => [`${this.declaredName(name)}: `, type])
    const lines = sequenced(body, () => this.ctx.freshLocal('out'))
    return block([head, signature(typeParams, declared, result)], statements(lines))
  }

  print(method: Method): Doc {
    const { ctx } = this
    const { d } = ctx
    const header = this.signatureOf(method)
    const head = `function ${this.name}`

    const converted = (fns: Context['converters']): Doc => {
      ctx.converters = fns
      const lines = this.functionBody(d.shape, (shape, x, member) => [
        returns(convert(ctx)(shape)(x, 'to', undefined, member && (() => member(header.result))) ?? x)
      ])
      ctx.useParam('self')
      return this.declaration(head, header, lines)
    }

    switch (method) {
      case 'map':
        return converted(d.names.map(() => ({ to: 'f' })))
      case 'contramap':
        return converted([{ from: 'f' }])
      case 'imap':
        return converted([{ to: 'to', from: 'from' }])
      case 'bimap':
        return converted(d.names.map((_, index) => ({ to: ctx.groupParams[d.groups.indexOf(groupAt(d, index))] })))
      case 'dimap':
        return converted([{ from: 'f' }, { to: 'g' }])
      case 'reduce':
      case 'bireduce': {
        const lines = this.functionBody(d.shape, (shape, x) => {
          const lines = reduce(ctx)(shape)(x, 'b') ?? []
          // `self` is read only when there is something to fold.
          if (lines.length > 0) ctx.useParam('self')
          return returning(lines, 'b')
        })
        ctx.used.add('b')
        return this.declaration(head, header, lines)
      }
      case 'traverse':
      case 'bitraverse': {
        const { output } = header
        const lines = this.functionBody(d.shape, (shape, x, member) => [
          returns(
            traverse(ctx)(shape)(x, undefined, () => output!, member && (() => member(output!))) ??
              applicativeOf(ctx, output!, x)
          )
        ])
        ctx.useParam('self')
        const go = this.declaration('return function go', header, lines)
        return block(
          [head, this.applicativeParam(this.declaredName('F')), ' {'],
          [...[...ctx.hoisted.values()].map(({ name, traversal }) => ['const ', name, ' = ', traversal]), go]
        )
      }
    }
  }

  /**
   * Writes the body of the function. `write` writes the statements for one shape, given the expression for the value.
   *
   * `write` is also given a function that writes the type of the member in the result, from the type of the result.
   * For a type that is not a union, that is the type of the result itself. For a member of a union with a tag, it is
   * the member with that tag: `Extract<ExprF<Ann, B>, { type: "Neg" }>`. The function is undefined for any other
   * member, which has no such name: a member of a union without a tag, a member that `self` is cast to, and the member
   * with every other value of the tag. `map` and `traverse` pass the type on as the path of the value (see `Visit` in
   * `Printer/visit.ts`).
   *
   * For a type that is not a union, the body is the statements for the type. For a union with a tag, the body is a
   * `switch` on the tag with a clause for each member. For a union without a tag, a member gets an `if` test whose
   * statements return, and the statements of the last member follow without a test.
   *
   * The value is named `self`, except in a member that TypeScript does not narrow `self` to. There, `self` is cast to
   * the type of the member: `self as Leaf<A>`. When the statements of the member mention the value more than once, the
   * cast value is given a name first: `const self1 = self as Leaf<A>`.
   */
  private functionBody(
    shape: Shape,
    write: (shape: Shape, x: Code, member?: (result: Doc) => Doc) => Array<Code>
  ): Array<Code> {
    const { ctx } = this
    const self = variable('self')
    if (shape.kind !== 'Union') return write(shape, self, result => result)
    const statementsOf = (c: Case): Array<Code> => {
      if (c.cast == null) {
        const { tag } = shape
        if (tag == null || c.values.length === 0) return write(c.shape, self)
        return write(c.shape, self, result => ctx.memberOf(result, tag, c.values))
      }
      const cast = op`${self} as ${raw(ctx.inputType(c.cast))}`
      return ctx.named(cast, x => write(c.shape, x), declared, 'self') ?? []
    }
    if (shape.tag == null) {
      // When the last member holds nothing to visit, the members just before it that hold nothing either need no test:
      // the value is then one of the members that are kept as they are, whichever it is. This is the rule of `chosen`
      // in `Printer/visit.ts` for a union inside a type.
      const rest = shape.cases.length - 1
      const visited = shape.cases.findLastIndex(c => !nothingToVisit(c.shape))
      const tested = shape.cases.slice(0, visited === rest ? rest : visited + 1)
      if (tested.length > 0) ctx.useParam('self')
      return [
        ...tested.map(c => ifElse(ctx.memberTest(self, shape, c), statementsOf(c))),
        ...statementsOf(shape.cases[rest])
      ]
    }
    ctx.useParam('self')
    const clauses = shape.cases.map(c => ({ body: statementsOf(c), labels: ctx.labels(c.values) }))
    return [switchOn(member(self, shape.tag), clauses)]
  }
}
