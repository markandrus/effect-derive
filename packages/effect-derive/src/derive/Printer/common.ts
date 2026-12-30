/**
 * What the four printers share that needs no state: how they fold a {@link Shape} ({@link Part}, {@link foldShape}), and
 * the small pieces of generated code that all of them write. For example:
 *
 *     self.a   self["my-field"]              access(x, name)
 *     { ...self, a: f(self.a) }              objectLiteral(entries)
 *     (r1 => f(b, r1))(self.get())           bind(name, expr, value)
 *     if (self.a !== undefined) { ... }      ifStatement(test, lines)
 *
 * What depends on the function being written (its names, its type parameters, the emitter) is in `Context.ts`.
 */

import { block, type Doc, hard, indent, isArray, join, line, list, text } from '../Doc.ts'
import { cataShape, mapShapeF, paraShape, reduceShapeF, type ShapeF } from '../Shape.derived.ts'
import type { Shape } from '../Shape.ts'

/**
 * Which way a value is converted: `to` from the type as written to the type with the type parameter replaced, with
 * the function from it, and `from` the other way, with the function into it.
 */
export type Dir = 'to' | 'from'

export function opposite(dir: Dir): Dir {
  return dir === 'to' ? 'from' : 'to'
}

/**
 * A part of a shape as an algebra sees it: the part itself, and what the fold made of it. Every function that is
 * generated is a fold of a {@link Shape} with {@link foldShape}; what it makes of a shape is a function of the value that
 * has the shape, and of whatever else the parts are told on the way down.
 */
export type Part<R> = [shape: Shape, folded: R]

/** One layer of a shape of the kinds `K`, with its parts folded. */
export type Layer<K extends Shape['kind'], R = unknown> = Extract<ShapeF<Part<R>>, { kind: K }>

export const foldShape =
  <R>(alg: (layer: ShapeF<Part<R>>) => R) =>
  (shape: Shape): R =>
    paraShape<R>(shape, alg)

/** The shape that a layer is of. */
export function shapeOf<R>(layer: ShapeF<Part<R>>): Shape {
  return mapShapeF(layer, ([shape]) => shape)
}

/**
 * Whether a shape has nothing in it to convert, fold or traverse, though it mentions the record parameter: a type that is given
 * the record parameter whole and has none of its properties, as a part of a base functor that has only children does,
 * or an array of those. Its value is then left as it is, and no function of the type is called.
 */
export function nothingToVisit(shape: Shape): boolean {
  // Each part answers when asked, so that the derivation of another type is looked at only where the answer is still open.
  return cataShape<() => boolean>(shape, layer => () => {
    if (layer.kind === 'TypeParam' || layer.kind === 'Fn') return false
    if (layer.kind !== 'App') return reduceShapeF(layer, true, (all, part) => all && part())
    return layer.recordParams.length > 0
      ? layer.together?.().shape.kind === 'Const'
      : layer.args.every(arg => arg.shape())
  })()
}

/** The shape is converted by an expression that mentions the value once, so the value need not have a name. */
export function mentionsValueOnce(shape: Shape): boolean {
  return shape.kind === 'Const' || shape.kind === 'TypeParam' || shape.kind === 'App'
}

const identifier = /^[A-Za-z_$][\w$]*$/

/** Whether an expression is the name of a variable. A cell in the printers stands for one ({@link Context.nameOrInline}). */
export function isName(expr: Doc): boolean {
  return typeof expr === 'string' ? identifier.test(expr) : !isArray(expr) && expr.kind === 'cell'
}

export function access(x: Doc, name: string): Doc {
  return identifier.test(name) ? [x, '.', name] : [x, '[', JSON.stringify(name), ']']
}

/** A property name in an object literal. Written plainly, `__proto__` would set the prototype. */
export function key(name: string): string {
  if (name === '__proto__') return '["__proto__"]'
  return identifier.test(name) ? name : JSON.stringify(name)
}

/** An expression as the body of an arrow function. An object literal gets parentheses: `x => ({ a: x })`. */
export function arrowBody(expr: Doc): Doc {
  return text(expr).startsWith('{') ? ['(', expr, ')'] : expr
}

/** `(name => expr)(value)` */
export function bind(name: string, expr: Doc, value: Doc): Doc {
  return ['(', name, ' => ', expr, ')(', value, ')']
}

/** An object literal with the given entries: `{ ...self, a: f(self.a) }`. */
export function objectLiteral(entries: ReadonlyArray<Doc>): Doc {
  return list('{', entries, '}', line)
}

/** The members of a `switch`. Constants of one member are kept out of the scope that the members share. */
export function switchOn(tag: Doc, members: ReadonlyArray<{ labels: Array<string>; lines: Array<Doc> }>): Doc {
  return block(
    ['switch (', tag, ') {'],
    members.map(({ labels, lines }) => {
      const body = indent(lines.map(statement => [hard, statement]))
      const scoped = lines.some(statement => text(statement).startsWith('const '))
      return scoped ? [join(hard, labels), ' {', body, hard, '}'] : [join(hard, labels), body]
    })
  )
}

/** An `if` statement. `otherwise` is what closes it: `}`, or an `else` branch. */
export function ifStatement(test: Doc, lines: Array<Doc>, otherwise: Doc = '}'): Doc {
  return block(['if (', test, ') {'], lines, otherwise)
}
