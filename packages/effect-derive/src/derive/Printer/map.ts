/**
 * Writes the body of `map`, and of the four functions that work the same way: `contramap`, `imap`, `bimap` and `dimap`.
 * Each body is one expression that rebuilds the value with every type parameter converted. The five functions differ
 * only in the converting functions that they are given (see {@link Context.converters}), so one algebra,
 * {@link convert}, writes all of them. It is the algebra of `visit.ts`, which `reduce` and `traverse` use as well.
 *
 *     return { ...self, ann: f(self.ann), args: self.args.map(x1 => mapExpr<Ann, B>(x1, f)) }
 *
 * A function field is replaced by a new function that calls it. The parameters of the new function are converted in the
 * opposite direction:
 *
 *     return { ...self, test: (a: B) => self.test(f(a)) }
 *
 * `Printer.ts` writes the `return`. A struct with an optional field is then written as statements that assign to a
 * copy of the struct, wherever the struct is in the expression (see `sequenced` in `Code.ts`).
 */

import { SyntaxKind } from 'ts-morph'
import { overNames } from '../Analyzer.ts'
import {
  block,
  type Code,
  call,
  code,
  conditional,
  declare,
  lambda,
  loose,
  named,
  optionalEntry,
  raw,
  returns,
  spread,
  variable
} from '../Code.ts'
import { type Cell, type Doc, list } from '../Doc.ts'
import { typeText } from '../lower.ts'
import type { ShapeF_Arg } from '../Shape.derived.ts'
import { type Group, groupAt, nameIndex, type Shape, type TypeParam } from '../Shape.ts'
import type { Type } from '../Type.ts'
import type { Context } from './Context.ts'
import { type Dir, type Layer, mentionsValueOnce, opposite, type Part } from './common.ts'
import { type Lazy, type Visit, type Visitor, visit } from './visit.ts'
import { consumed, flip, Mismatch, parameterNames, produced } from './vocabulary.ts'

/**
 * The result of folding a shape for `map`: a function that writes the expression for a value with every type parameter
 * converted. It takes the expression for the value and the direction of the conversion, and returns `null` when the
 * value needs no conversion.
 *
 * In direction `to`, the value has the type as the user wrote it, and the result has the output type. In direction
 * `from`, it is the other way around.
 */
type Convert = Visit<Code, Dir>

/**
 * Returns the algebra for `map` and the four functions like it: {@link visit}, with the steps written as expressions
 * that are put where the old value was.
 *
 * Function types are the part that only `map` has. The parameters of a function field are converted in the opposite
 * direction to the function field itself, and a referenced type is converted with its `map`, its `contramap` or its
 * `imap` (see {@link convertArg}).
 */
export function convert(ctx: Context): (shape: Shape) => Convert {
  const method: Visitor<Code, Dir> = {
    before: (type, dir) => ctx.typeBefore(type, dir),
    after: (type, dir) => ctx.typeAfter(type, dir),
    pure: x => x,
    apply: (param, x, dir) => code`${converter(ctx, dir, param)}(${loose(x)})`,
    // An array literal on its own is typed as an array, so a tuple is checked against its type with `satisfies`.
    product: (parts, rebuild, type, tuple) =>
      tuple ? code`(${rebuild(parts)} satisfies ${raw(type())})` : rebuild(parts),
    choose: (tests, thens, otherwise) =>
      conditional(
        tests.map(test => test()),
        thens,
        otherwise
      ),
    // The part of an optional field is its new value. The copy that holds it writes the test (see `Copy` in `Code.ts`).
    optional: (name, absent, value) => ({ part: value, place: result => optionalEntry(name, result, absent(true)) }),
    bind: named,
    // When the type has no single function over all of its type arguments, they are converted one at a time. Each call
    // converts the result of the call before it.
    through: (layer, x, dir, _, at) =>
      convertAllArgs(ctx, layer, x, dir) ??
      layer.args.reduce((e, arg, i) => {
        const done = layer.args.slice(0, i).map(earlier => earlier.target.paramIndex)
        return convertArg(ctx, layer.type, arg, e, dir, done, at)
      }, x),
    call: (layer, x, dir) => {
      const { params } = layer
      if (params == null) {
        const rest = ['...args: Parameters<', ctx.inputType(layer.type), '>']
        return wrappedFunction(ctx, layer.ret, code`${x}(...args)`, dir, [rest])
      }
      const names = params.map(({ param }) => parameter(ctx, param.name))
      ctx.scope.push(...names.map(({ name }) => name))
      const declared = params.map(({ param }, i) => [
        param.rest ? '...' : '',
        names[i].late,
        `${param.optional ? '?' : ''}: `,
        ctx.typeAfter(param.type, dir)
      ])
      const args = params.map(({ param, shape: [, convert] }, i) => {
        const own = variable(names[i].name, names[i].late)
        const arg = convert(own, opposite(dir)) ?? own
        return param.rest ? spread(arg) : arg
      })
      const arrow = wrappedFunction(ctx, layer.ret, call(x, args), dir, declared)
      ctx.scope.length -= names.length
      return arrow
    }
  }
  return visit(ctx, method)
}

/**
 * Writes the function that converts one type parameter in direction `dir`. In `map` this is `f`, and in `imap` it is
 * `to` or `from`. When the functions are passed in a record, it is a property of the record, such as `f.A`.
 *
 * Throws a {@link Mismatch} when the class being derived has no function for that direction. For example, `map` only
 * has a function for the direction `to`. A type parameter in a function parameter needs the direction `from`, so `map`
 * cannot convert it.
 *
 * `at` says which type parameter is meant, by its `index`, and which type the error points to. It is usually the
 * `TypeParam` shape itself. The exception is a type that is passed the record parameter whole, such as `Stmt<P>`. Such
 * a type has no shape for each property of `P`, so the caller passes the type `Stmt<P>` together with the index of one
 * property.
 */
function converter(ctx: Context, dir: Dir, at: Pick<TypeParam, 'type' | 'index'>): Code {
  const param = ctx.converters[at.index][dir]
  if (param != null) return ctx.functionAt(param, at.index)
  const { d, origin } = ctx
  const [position, missing, other] =
    dir === 'to'
      ? ['a covariant position', 'Contravariant', 'Covariant']
      : ['a contravariant position (a function parameter, or a type that consumes it)', 'Covariant', 'Contravariant']
  const { node } = at.type
  const where = `${overNames(origin, at.type)} occurs in ${position}`
  // This type parameter stands for the children of a base functor. A child in a position that cannot be converted means
  // that the type has no base functor at all, and the message says so. Any other type parameter of a base functor gets
  // the same message as in any type, below.
  if (origin != null && d.declared.params[at.index] === origin.param) {
    throw new Mismatch(`${where}; ${origin.lacks}`, node, origin)
  }
  // The message of an error inside a base functor already begins with the property, so the property is not named again
  // here.
  const field = origin != null ? undefined : node.getFirstAncestorByKind(SyntaxKind.PropertySignature)
  const instead = ctx.emitter.variance(d.shape, at.index) === (produced | consumed) ? 'Invariant' : other
  const reason = ctx.keyed(at.index)
    ? `. A derivation over ${groupAt(d, at.index).kind === 'several' ? `several type parameters at once needs ${d.typeName} to be Covariant in each of them` : `a record parameter needs ${d.typeName} to be Covariant in each of its properties`}`
    : `, so ${d.typeName} has no ${missing} instance over it; derive ${instead} instead`
  throw new Mismatch(`${field == null ? '' : `Property "${field.getName()}": `}${where}${reason}`, node, origin)
}

/**
 * Returns whether the class being derived has the functions to convert every type parameter of `shape` in direction
 * `dir`.
 */
function canConvert(ctx: Context, shape: Shape, dir: Dir): boolean {
  return ctx.converters.every((fns, index) => {
    const v = ctx.emitter.variance(shape, index)
    const needs = dir === 'to' ? v : flip(v)
    return ((needs & produced) === 0 || fns.to != null) && ((needs & consumed) === 0 || fns.from != null)
  })
}

/**
 * Returns the variable for a parameter of the new function that replaces a function field. The parameter asks for the
 * name that the user gave it, as `x` usually is.
 *
 * The parameter asks for another name when the generated function uses the user's name itself (see `parameterNames`),
 * when an enclosing function field has a parameter of that name, or when the name ends in a digit, as the generated
 * local variables do. The other name is the user's name without the digits at the end, followed by the next unused
 * number.
 *
 *     on: (f: number, self: string, b1: A, b: boolean) => void                                the field
 *     on: (f1: number, self2: string, b3: B, b4: boolean) => self.on(f1, self2, f(b3), b4)    in `contramap`
 *
 * The finished file can declare or import a value with the name that the parameter asks for. The parameter then gets
 * a `_` added to its name (see `Out.parameter`).
 */
function parameter(ctx: Context, name: string): { name: string; late: Cell } {
  const free = !parameterNames.includes(name) && !ctx.scope.includes(name) && !/\d$/.test(name)
  const asked = free ? name : ctx.freshName(name.replace(/\d+$/, '') || 'x')
  return { name: asked, late: ctx.emitter.out.parameter(asked) }
}

/**
 * Writes the new function that replaces a function field. `params` are its parameters, and `called` is the call of the
 * original function with the converted arguments. The first argument is the shape of the result, with the function that
 * converts it.
 *
 *     (a: B) => self.test(f(a))
 *
 * When the code that converts the result mentions the result more than once, the result is stored in a constant first:
 *
 *     (x: B) => { const r5 = self.two(f(x)); return (x6: B) => r5(f(x6)) }
 */
function wrappedFunction(
  ctx: Context,
  [ret, convert]: Part<Convert>,
  called: Code,
  dir: Dir,
  params: Array<Doc>
): Code {
  const head = list('(', params, ')')
  if (mentionsValueOnce(ret)) return lambda(head, convert(called, dir) ?? called)
  const r = ctx.freshLocal('r')
  return lambda(head, block([declare(r, called), returns(convert(variable(r), dir) ?? variable(r))], false))
}

/**
 * Writes `x` with one type argument of its type converted, as a call of the other type's function for that type
 * argument. The function depends on how the other type uses the type argument:
 *
 *     mapTree<A, B>(self.left, f)                       `map`, when the type only produces values of it
 *     contramapPredicate<A, B>(self.when, f)            `contramap`, when the type only consumes values of it
 *     imapCodec<A, B>(self.codec, to, from)             `imap`, when the type does both
 *
 * The variance is unknown when the type uses the type argument in neither way, or when nothing is known about the type.
 * The function is then the first of `map`, `contramap` and `imap` that the class being derived has the converting
 * functions for.
 *
 * `done` lists the indices of the type arguments that earlier calls have converted already. `at` writes the type of the
 * converted `x` as a path (see `Visit` in `visit.ts`). An element of an array then has a path too.
 */
function convertArg(
  ctx: Context,
  type: Type,
  arg: ShapeF_Arg<Part<Convert>>,
  x: Code,
  dir: Dir,
  done: Array<number>,
  at?: Lazy<Doc>
): Code {
  const { target, shape: part } = arg
  let v = ctx.emitter.varianceIn(target)
  if (v === 0)
    v = canConvert(ctx, part[0], dir)
      ? produced
      : canConvert(ctx, part[0], opposite(dir))
        ? consumed
        : produced | consumed
  switch (v) {
    case produced:
      // The callback is always a new function (`a => f(a)`), never `f` itself: `Array.prototype.map` would pass `f` the
      // index and the array as well.
      if (ctx.isArray('Covariant', target, type)) {
        return call(code`${x}.map`, [mapCallback(ctx, part, dir, true, at && (() => [at(), '[number]']))])
      }
      return call(raw(ctx.callee('map', target, type, dir, done)), [x, mapCallback(ctx, part, dir)])
    case consumed:
      return call(raw(ctx.callee('contramap', target, type, dir, done)), [x, mapCallback(ctx, part, opposite(dir))])
    default:
      return call(raw(ctx.callee('imap', target, type, dir, done)), [
        x,
        mapCallback(ctx, part, dir),
        mapCallback(ctx, part, opposite(dir))
      ])
  }
}

/**
 * Writes `x` converted by one call of the other type's function over all of its type arguments at once. Returns `null`
 * when the other type has no such function that fits. The caller then converts one type argument at a time (see
 * {@link convertArg}).
 *
 * The function takes one argument for each group of the other type's derivation (see `Context.groupArguments`):
 *
 *     mapBothOverAB<B, A, B2, A1>(self.swapped, { A: f.B, B: f.A })
 *
 * When the other type's derivation is over two type parameters with a function each, the call is the type's `bimap`, or
 * its `dimap` when the type consumes the first of the two:
 *
 *     bimapEither<A, X, A1, B1>(self.e, f.A, g)
 *     dimapFn<A, B, C, D>(self.inner, f, g)
 */
function convertAllArgs(ctx: Context, shape: Layer<'App', Convert>, x: Code, dir: Dir): Code | null {
  const d = ctx.jointDerivation(shape)
  if (d == null || d.groups.length > 2) return null
  const vs = ctx.emitter.varianceOf(d)
  const at = (arg: ShapeF_Arg<unknown>): number => nameIndex(d, arg.target.paramIndex)
  for (const { group, paramIndex } of shape.recordParams) {
    // This is the only place that converts a record parameter, so it is also the place to check that the other type is
    // Covariant in every property of the record parameter. Asking for the function in the direction `from` throws the
    // `Mismatch` when the type is not.
    const start = nameIndex(d, paramIndex)
    const index = dir === 'to' ? group.names.findIndex((_, i) => (vs[start + i] & consumed) !== 0) : 0
    if (index >= 0) converter(ctx, 'from', { type: shape.type, index: group.start + index })
  }
  const typeArgs = ctx.typeArgs('map', shape.type, d, dir)
  const argsOf = (group: Group) => shape.args.filter(arg => group.indices.includes(arg.target.paramIndex))

  if (d.groups.length === 2 && d.groups.every(group => group.kind === 'one')) {
    if ((vs[1] & consumed) !== 0 || vs[0] === (produced | consumed)) return null
    const [first, second] = d.groups.map(group => argsOf(group)[0].shape)
    const method = (vs[0] & consumed) === 0 ? 'bimap' : 'dimap'
    return call(raw([ctx.emitter.ensureFunction(method, d), typeArgs]), [
      x,
      mapCallback(ctx, first, method === 'bimap' ? dir : opposite(dir)),
      mapCallback(ctx, second, dir)
    ])
  }

  const consuming = shape.args.find(arg => (vs[at(arg)] & consumed) !== 0)
  if (consuming != null) {
    if (shape.recordParams.length === 0) return null
    // A type that is passed a record parameter cannot be converted one type argument at a time, so a type argument that
    // the type consumes is an error. Asking for the function into the type parameter throws the usual error when the
    // class has no such function. Otherwise the error below is thrown.
    mapCallback(ctx, consuming.shape, opposite(dir))
    throw new Mismatch(
      `"${typeText(consuming.type)}" is in a contravariant position of ${d.typeName}, which is given a record parameter next to it`,
      consuming.type.node,
      ctx.origin
    )
  }
  const fns = ctx.groupArguments(shape, d, arg => mapCallback(ctx, arg.shape, dir))
  return call(raw([ctx.emitter.ensureFunction(d.groups.length === 1 ? 'map' : 'bimap', d), typeArgs]), [x, ...fns])
}

/**
 * Writes the callback that is passed to another type's `map`, `contramap` or `imap`. The callback converts one value of
 * the type argument.
 *
 * When the type argument is a type parameter itself, the callback is the function for that type parameter:
 *
 *     mapList<A, B>(self.items, f)
 *
 * With `wrapped`, that function is written as `a => f(a)`, which is what `Array.prototype.map` needs. For any other
 * type argument, the callback is a new function:
 *
 *     mapList<Expr<A>, Expr<B>>(self.items, x1 => mapExpr<A, B>(x1, f))
 */
function mapCallback(ctx: Context, [arg, convert]: Part<Convert>, dir: Dir, wrapped = false, at?: Lazy<Doc>): Code {
  if (arg.kind === 'TypeParam') {
    const f = converter(ctx, dir, arg)
    return wrapped ? lambda('a', code`${f}(a)`) : f
  }
  const v = ctx.freshLocal('x')
  return lambda(v, convert(variable(v), dir, undefined, at) ?? variable(v))
}
