/**
 * Writes the body of `map`, and of the four functions that work the same way: `contramap`, `imap`, `bimap` and `dimap`.
 * Each body is one expression that rebuilds the value with every type parameter converted. The five functions differ
 * only in the converting functions that they are given (see {@link Context.converters}), so one algebra,
 * {@link convert}, writes all of them.
 *
 *     return { ...self, ann: f(self.ann), args: self.args.map(x1 => mapExpr<Ann, B>(x1, f)) }
 *
 * A function field is replaced by a new function that calls it. The parameters of the new function are converted in the
 * opposite direction:
 *
 *     return { ...self, test: (a: B) => self.test(f(a)) }
 */

import { SyntaxKind } from 'ts-morph'
import { overNames } from '../Analyzer.ts'
import {
  arrayOf,
  block,
  type Code,
  call,
  code,
  conditional,
  contains,
  declare,
  entry,
  lambda,
  loose,
  member,
  objectOf,
  op,
  raw,
  returns,
  spread,
  variable
} from '../Code.ts'
import { type Doc, list } from '../Doc.ts'
import { typeText } from '../lower.ts'
import type { ShapeF_Arg } from '../Shape.derived.ts'
import { type Group, groupAt, nameIndex, type Shape, type TypeParam } from '../Shape.ts'
import type { Type } from '../Type.ts'
import type { Context } from './Context.ts'
import {
  type Dir,
  foldShape,
  type Layer,
  mentionsValueOnce,
  nothingToVisit,
  opposite,
  type Part,
  shapeOf
} from './common.ts'
import { consumed, flip, Mismatch, parameterNames, produced } from './vocabulary.ts'

/**
 * The result of folding a shape for `map`: a function that writes the code to convert a value. It takes the expression
 * for the value (`x`) and the direction of the conversion (`dir`). It returns the converted expression, or `null` when
 * the value needs no conversion.
 */
type Convert = (x: Code, dir: Dir) => Code | null

/**
 * Returns the algebra for `map` and the four functions like it. Folding a shape with it gives a {@link Convert}: a
 * function that writes an expression for `x` with every type parameter converted, or returns `null` when `x` would be
 * returned unchanged.
 *
 * In direction `to`, `x` has the type as the user wrote it, and the result has the output type. In direction `from`, it
 * is the other way around. The parameters of a function field are converted in the opposite direction to the
 * function field itself.
 */
export function convert(ctx: Context): (shape: Shape) => Convert {
  return foldShape<Convert>(layer => (x, dir) => {
    const from = (type: Type): Doc => ctx.typeBefore(type, dir)
    switch (layer.kind) {
      case 'Const':
        return null

      case 'TypeParam':
        return code`${converter(ctx, dir, layer)}(${loose(x)})`

      case 'Struct': {
        const parts: Array<Code> = []
        for (const {
          name,
          optional,
          shape: [, convert]
        } of layer.fields) {
          if (name == null) {
            parts.push(spread(convert(x, dir) ?? x))
            continue
          }
          const fx = member(x, name)
          const e = optional ? whileNarrowed(ctx, fx, () => convert(fx, dir)) : convert(fx, dir)
          if (e == null) continue
          const rebuilt = entry(name, e)
          const absent = op`${fx} === undefined`
          parts.push(optional ? spread(conditional([absent], [raw('{}')], objectOf([rebuilt]))) : rebuilt)
        }
        if (parts.length === 0) return null
        return objectOf([spread(ctx.spread(layer, x, from)), ...parts])
      }

      case 'Tuple': {
        const xs = ctx.elems(layer, x, from)
        const elems = layer.elems.map(({ shape: [, convert] }, i) => convert(xs[i], dir))
        if (elems.every(e => e == null)) return null
        const items = elems.map((e, i) => (layer.elems[i].rest ? spread(e ?? xs[i]) : (e ?? xs[i])))
        return code`(${arrayOf(items)} satisfies ${raw(ctx.typeAfter(layer.type, dir))})`
      }

      case 'Choice':
        return whileNarrowed(ctx, x, () =>
          ctx.choice(
            layer,
            x,
            ([, convert]) => convert(x, dir),
            value => value,
            () => ctx.typeAfter(layer.type, dir)
          )
        )

      case 'Union':
        return whileNarrowed(ctx, x, () =>
          ctx.union(
            layer,
            x,
            ([, convert], y) => convert(y, dir),
            () => x,
            (y, k) => k(y),
            from
          )
        )

      case 'App':
        if (nothingToVisit(shapeOf(layer))) return null
        // When the type has no single function over all of its type arguments, they are converted one at a time. Each
        // call converts the result of the call before it.
        return (
          convertAllArgs(ctx, layer, x, dir) ??
          layer.args.reduce(
            (e, arg, i) =>
              convertArg(
                ctx,
                layer.type,
                arg,
                e,
                dir,
                layer.args.slice(0, i).map(earlier => earlier.target.paramIndex)
              ),
            x
          )
        )

      case 'Fn': {
        // When an enclosing test has narrowed `x`, the new function would not see the narrowing. So `x` is passed to a
        // parameter first: `(x1 => (a: B) => x1(f(a)))(self.test)`.
        const { params } = layer
        const wrap = (y: Code): Code => {
          if (params == null) {
            const rest = ['...args: Parameters<', ctx.inputType(layer.type), '>']
            return wrappedFunction(ctx, layer.ret, code`${y}(...args)`, dir, [rest])
          }
          const names = params.map(({ param }) => paramName(ctx, param.name))
          ctx.scope.push(...names)
          const declared = params.map(({ param }, i) => [
            `${param.rest ? '...' : ''}${names[i]}${param.optional ? '?' : ''}: `,
            ctx.typeAfter(param.type, dir)
          ])
          const args = params.map(({ param, shape: [, convert] }, i) => {
            const arg = convert(variable(names[i]), opposite(dir)) ?? variable(names[i])
            return param.rest ? spread(arg) : arg
          })
          const arrow = wrappedFunction(ctx, layer.ret, call(y, args), dir, declared)
          ctx.scope.length -= names.length
          return arrow
        }
        return ctx.tested.some(tested => contains(x, tested)) ? ctx.named(x, wrap) : wrap(x)
      }
    }
  })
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
 * Runs `guarded`, which writes the code that a test on `x` guards. While `guarded` runs, `x` is recorded as narrowed. A
 * closure that is written inside is then given the value by name, and does not rely on the narrowing.
 */
function whileNarrowed<T>(ctx: Context, x: Code, guarded: () => T): T {
  if (x.kind === 'Name') return guarded()
  ctx.tested.push(x)
  try {
    return guarded()
  } finally {
    ctx.tested.pop()
  }
}

/**
 * Chooses the name of a parameter of the new function that replaces a function field. The parameter keeps the name that
 * the user gave it when that name is free, as `x` usually is.
 *
 * A name is not free when the generated function uses it itself (see `parameterNames`), when an enclosing function
 * field has a parameter of that name, when the generated file declares or imports that name, or when the name ends in a
 * digit, as the generated local variables do. The parameter then gets a new local name: its name without the digits at
 * the end, followed by the next unused number.
 *
 *     on: (f: number, self: string, b1: A, b: boolean) => void                                the field
 *     on: (f1: number, self2: string, b3: B, b4: boolean) => self.on(f1, self2, f(b3), b4)    in `contramap`
 */
function paramName(ctx: Context, name: string): string {
  const free = !parameterNames.includes(name) && !ctx.scope.includes(name) && !/\d$/.test(name)
  return free && ctx.emitter.out.reserve(name) === name ? name : ctx.freshLocal(name.replace(/\d+$/, '') || 'x')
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
 * `done` lists the indices of the type arguments that earlier calls have converted already.
 */
function convertArg(
  ctx: Context,
  type: Type,
  arg: ShapeF_Arg<Part<Convert>>,
  x: Code,
  dir: Dir,
  done: Array<number>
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
        return call(code`${x}.map`, [mapCallback(ctx, part, dir, true)])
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
function mapCallback(ctx: Context, [arg, convert]: Part<Convert>, dir: Dir, wrapped = false): Code {
  if (arg.kind === 'TypeParam') {
    const f = converter(ctx, dir, arg)
    return wrapped ? lambda('a', code`${f}(a)`) : f
  }
  const v = ctx.freshLocal('x')
  return lambda(v, convert(variable(v), dir) ?? variable(v))
}
