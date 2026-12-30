/**
 * Writes the body of `map`, and of the four functions that work the same way: `contramap`, `imap`, `bimap` and
 * `dimap`. Each body is one expression that rebuilds the value with every type parameter converted. The five differ
 * only in which functions they have to convert with ({@link Context.converters}), so one algebra, {@link convert},
 * writes them all.
 *
 *     return { ...self, ann: f(self.ann), args: self.args.map<Expr<B>>(x1 => mapExpr<Ann, B>(x1, f)) }
 *
 * A function field gets a new function around it, whose parameters are converted the other way:
 *
 *     return { ...self, test: (a: B) => self.test(f(a)) }
 */

import { SyntaxKind } from 'ts-morph'
import { overNames } from '../Analyzer.ts'
import { braces, call, cond, type Doc, list, text } from '../Doc.ts'
import { typeText } from '../lower.ts'
import type { ShapeF_Arg } from '../Shape.derived.ts'
import { type Group, groupAt, nameIndex, type Shape, type TypeParam } from '../Shape.ts'
import type { Type } from '../Type.ts'
import type { Context } from './Context.ts'
import {
  access,
  arrowBody,
  type Dir,
  foldShape,
  isName,
  key,
  type Layer,
  mentionsValueOnce,
  nothingToVisit,
  objectLiteral,
  opposite,
  type Part,
  shapeOf
} from './common.ts'
import { consumed, flip, Mismatch, produced } from './vocabulary.ts'

/** `(x, dir)`: the value, and which way it is converted. */
type Convert = (x: Doc, dir: Dir) => Doc | null

/** Names that a generated function uses itself, which a parameter of a function field may therefore not have. */
const reserved = new Set(['self', 'f', 'g', 'to', 'from', 'b', 'F', 'go', 'args'])

/** The longest element type that is written as the type argument of an array's `map`. */
const maxElement = 60

/**
 * An expression for `x` with every type parameter converted, or `null` when `x` would be returned unchanged. In
 * direction `to`, `x` is of the type as written and the result has them replaced; `from` is the other way around.
 * The parameters of a function are converted in the opposite direction to the function itself.
 */
export function convert(ctx: Context): (shape: Shape) => Convert {
  return foldShape<Convert>(layer => (x, dir) => {
    const from = (type: Type): Doc => ctx.typeBefore(type, dir)
    switch (layer.kind) {
      case 'Const':
        return null

      case 'TypeParam':
        return [converter(ctx, dir, layer), '(', x, ')']

      case 'Struct': {
        const parts: Array<Doc> = []
        for (const {
          name,
          optional,
          shape: [, convert]
        } of layer.fields) {
          if (name == null) {
            parts.push(['...', convert(x, dir) ?? x])
            continue
          }
          const fx = access(x, name)
          const e = optional ? whileNarrowed(ctx, fx, () => convert(fx, dir)) : convert(fx, dir)
          if (e == null) continue
          const entry = [key(name), ': ', e]
          parts.push(optional ? ['...', cond([[fx, ' === undefined']], ['{}'], objectLiteral([entry]))] : entry)
        }
        if (parts.length === 0) return null
        return objectLiteral([['...', ctx.spread(layer, x, from)], ...parts])
      }

      case 'Tuple': {
        const xs = ctx.elems(layer, x, from)
        const elems = layer.elems.map(({ shape: [, convert] }, i) => convert(xs[i], dir))
        if (elems.every(e => e == null)) return null
        const items = elems.map((e, i) => [layer.elems[i].rest ? '...' : '', e ?? xs[i]])
        return ['(', list('[', items, ']'), ' satisfies ', ctx.typeAfter(layer.type, dir), ')']
      }

      case 'Choice':
        return whileNarrowed(ctx, x, () =>
          ctx.choice(
            layer,
            x,
            ([, convert]) => parenthesizeArrow(ctx, convert(x, dir)),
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
        // Without a function of the type over all of its arguments, one argument after the other.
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
        // Where a test has narrowed `x`, it is handed to a parameter first.
        const narrowed = ctx.tested.some(path => text(x).includes(path))
        const y = narrowed ? ctx.freshLocal('x') : x
        let arrow: Doc
        if (layer.params == null) {
          arrow = wrappedFunction(ctx, layer.ret, [y, '(...args)'], dir, [
            ['...args: Parameters<', ctx.inputType(layer.type), '>']
          ])
        } else {
          const names = layer.params.map(({ param }) => paramName(ctx, param.name))
          ctx.scope.push(...names)
          const params = layer.params.map(({ param }, i) => [
            `${param.rest ? '...' : ''}${names[i]}${param.optional ? '?' : ''}: `,
            ctx.typeAfter(param.type, dir)
          ])
          const args = layer.params.map(({ param, shape: [, convert] }, i) => [
            param.rest ? '...' : '',
            convert(names[i], opposite(dir)) ?? names[i]
          ])
          arrow = wrappedFunction(ctx, layer.ret, [y, list('(', args, ')')], dir, params)
          ctx.scope.length -= names.length
        }
        return narrowed ? ['(', y, ' => ', arrow, ')(', x, ')'] : arrow
      }
    }
  })
}

/**
 * The function that converts a type parameter in direction `dir`: `f` in `map`, or `to` and `from` in `imap`. Throws
 * a {@link Mismatch} when the class being derived has no function in that direction. `at` is the type parameter. For a
 * type that is given the record parameter, `at` is that type and the index of one of the properties.
 */
function converter(ctx: Context, dir: Dir, at: Pick<TypeParam, 'type' | 'index'>): Doc {
  const param = ctx.converters[at.index][dir]
  if (param != null) return ctx.functionAt(param, at.index)
  const { d, origin } = ctx
  const [position, missing, other] =
    dir === 'to'
      ? ['a covariant position', 'Contravariant', 'Covariant']
      : ['a contravariant position (a function parameter, or a type that consumes it)', 'Covariant', 'Contravariant']
  const { node } = at.type
  const where = `${overNames(origin, at.type)} occurs in ${position}`
  // The children of a base functor: the type has none without them. One of its own type parameters is as in any type.
  if (origin != null && d.declared.params[at.index] === origin.param) {
    throw new Mismatch(`${where}; ${origin.lacks}`, node, origin)
  }
  // The message of an error in a base functor begins with the field already.
  const field = origin != null ? undefined : node.getFirstAncestorByKind(SyntaxKind.PropertySignature)
  const instead = ctx.emitter.variance(d.shape, at.index) === (produced | consumed) ? 'Invariant' : other
  const reason = ctx.keyed(at.index)
    ? `. A derivation over ${groupAt(d, at.index).kind === 'several' ? `several type parameters at once needs ${d.typeName} to be Covariant in each of them` : `a record parameter needs ${d.typeName} to be Covariant in each of its properties`}`
    : `, so ${d.typeName} has no ${missing} instance over it; derive ${instead} instead`
  throw new Mismatch(`${field == null ? '' : `Field "${field.getName()}": `}${where}${reason}`, node, origin)
}

/** Whether the class being derived has the functions to convert every type parameter of `shape` in direction `dir`. */
function canConvert(ctx: Context, shape: Shape, dir: Dir): boolean {
  return ctx.converters.every((fns, index) => {
    const v = ctx.emitter.variance(shape, index)
    const needs = dir === 'to' ? v : flip(v)
    return ((needs & produced) === 0 || fns.to != null) && ((needs & consumed) === 0 || fns.from != null)
  })
}

/**
 * Runs `guarded`, which writes the code that a test on `x` guards. While it runs, `x` is recorded as narrowed, so that
 * a closure written inside is handed the value by name instead of relying on the narrowing.
 */
function whileNarrowed<T>(ctx: Context, x: Doc, guarded: () => T): T {
  if (isName(x)) return guarded()
  ctx.tested.push(text(x))
  try {
    return guarded()
  } finally {
    ctx.tested.pop()
  }
}

/** The name of a parameter of a function field: its own, unless something else in reach has that name. */
function paramName(ctx: Context, name: string): string {
  const free = !reserved.has(name) && !ctx.scope.includes(name) && !/\d$/.test(name)
  return free && ctx.emitter.out.reserve(name) === name ? name : ctx.freshLocal(name.replace(/\d+$/, '') || 'x')
}

/** Puts parentheses around a function expression, which needs them as a branch of a conditional. */
function parenthesizeArrow(ctx: Context, expr: Doc | null): Doc | null {
  return typeof expr === 'object' && expr != null && ctx.arrows.has(expr) ? ['(', expr, ')'] : expr
}

/** The new function for a function field, given its result and the call of the old one. */
function wrappedFunction(ctx: Context, [ret, convert]: Part<Convert>, called: Doc, dir: Dir, params: Array<Doc>): Doc {
  const r = mentionsValueOnce(ret) ? called : ctx.freshLocal('r')
  const e = convert(r, dir) ?? r
  const statements = [
    ['const ', r, ' = ', called],
    ['return ', e]
  ]
  const arrow = [list('(', params, ')'), ' => ', r === called ? arrowBody(e) : braces(statements)]
  ctx.arrows.add(arrow)
  return arrow
}

/**
 * `x` with one argument of its type converted: with the type's `map` when it produces what it is applied to, its
 * `contramap` when it consumes it, and its `imap` when it does both. For a type that does neither, or says nothing,
 * it is whichever the functions at hand allow.
 */
function convertArg(
  ctx: Context,
  type: Type,
  arg: ShapeF_Arg<Part<Convert>>,
  x: Doc,
  dir: Dir,
  done: Array<number>
): Doc {
  const { target, shape: part } = arg
  let v = ctx.emitter.through(target)
  if (v === 0)
    v = canConvert(ctx, part[0], dir)
      ? produced
      : canConvert(ctx, part[0], opposite(dir))
        ? consumed
        : produced | consumed
  switch (v) {
    case produced:
      // Never `f` itself: `Array.prototype.map` would hand it the index too.
      if (ctx.isArray('Covariant', target, type)) {
        return call([x, '.map', arrayMapTypeArg(ctx, arg.type, dir)], [mapCallback(ctx, part, dir, true)])
      }
      return call(ctx.callee('map', target, type, dir, done), [x, mapCallback(ctx, part, dir)])
    case consumed:
      return call(ctx.callee('contramap', target, type, dir, done), [x, mapCallback(ctx, part, opposite(dir))])
    default:
      return call(ctx.callee('imap', target, type, dir, done), [
        x,
        mapCallback(ctx, part, dir),
        mapCallback(ctx, part, opposite(dir))
      ])
  }
}

/**
 * `x` converted by the one function that its type has over all of its parameters that are given something of the
 * derivation, or `null` when it has none that fits. That function takes an argument for each group of the type's
 * derivation: for a record parameter that the type is given whole, the record at hand; for one type parameter, a function
 * that converts what it is applied to; for several, a record of those. Two type parameters with a function each
 * are `bimap`, or `dimap` for a type that consumes the first.
 */
function convertAllArgs(ctx: Context, shape: Layer<'App', Convert>, x: Doc, dir: Dir): Doc | null {
  const ours = ctx.d
  const d = ctx.jointDerivation(shape)
  if (d == null || d.groups.length > 2) return null
  const vs = ctx.emitter.varianceOf(d)
  const at = (arg: ShapeF_Arg<unknown>): number => nameIndex(d, arg.target.paramIndex)
  for (const { group, paramIndex } of shape.recordParams) {
    // Nothing else converts a record parameter, so this is where a type that is not Covariant in its fields is found out.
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
    return call(
      [ctx.emitter.ensureFunction(method, d), typeArgs],
      [x, mapCallback(ctx, first, method === 'bimap' ? dir : opposite(dir)), mapCallback(ctx, second, dir)]
    )
  }

  const consuming = shape.args.find(arg => (vs[at(arg)] & consumed) !== 0)
  if (consuming != null) {
    if (shape.recordParams.length === 0) return null
    // Next to a record parameter there is no going through the type one argument after the other. The function into the
    // type parameter is asked for, which is the error when there is none.
    mapCallback(ctx, consuming.shape, opposite(dir))
    throw new Mismatch(
      `"${typeText(consuming.type)}" is in a contravariant position of ${d.typeName}, which is given a record parameter next to it`,
      consuming.type.node,
      ctx.origin
    )
  }
  const fns = d.groups.map(group => {
    const recordParam = shape.recordParams.find(candidate => candidate.paramIndex === group.indices[0])
    if (recordParam != null) return ctx.useParam(ctx.groupParams[ours.groups.indexOf(recordParam.group)])
    if (group.kind === 'one') return mapCallback(ctx, argsOf(group)[0].shape, dir)
    return ctx.recordOfFunctions(argsOf(group), group.names, arg => mapCallback(ctx, arg.shape, dir))
  })
  return call([ctx.emitter.ensureFunction(d.groups.length === 1 ? 'map' : 'bimap', d), typeArgs], [x, ...fns])
}

/**
 * The type argument of `Array.prototype.map` on an array of the type at `node`: what the elements are after a
 * conversion in direction `dir`. It is written for the same reason as {@link Context.typeArgs}, and measured the same way:
 * TypeScript infers it from the callback and from the type the result is returned as, and in a family of 153 types
 * with a type parameter, whose base functors have two, the output takes 1.7 seconds to check without it and 0.4 with.
 *
 * Two kinds of element type are left to be inferred: one that names a type which is not exported, since nothing
 * else in the file may need that type by name, and one that is written inline and is too long to read as a type
 * argument.
 */
function arrayMapTypeArg(ctx: Context, type: Type, dir: Dir): Doc {
  if (!ctx.emitter.nameable(type)) return ''
  const written = ctx.typeAfter(type, dir)
  return text(written).length > maxElement ? '' : ['<', written, '>']
}

/**
 * The callback that is passed to another type's `map`, `contramap` or `imap`. When the other type is applied to a
 * type parameter, the callback is the function for that type parameter (`a => f(a)` when `wrapped`). Otherwise it is
 * a new function that converts one value of the type argument:
 *
 *     mapList(self.items, x1 => mapExpr(x1, f))
 */
function mapCallback(ctx: Context, [arg, convert]: Part<Convert>, dir: Dir, wrapped = false): Doc {
  if (arg.kind === 'TypeParam') {
    const f = converter(ctx, dir, arg)
    return wrapped ? ['a => ', f, '(a)'] : f
  }
  const v = ctx.freshLocal('x')
  return [v, ' => ', arrowBody(convert(v, dir) ?? v)]
}
