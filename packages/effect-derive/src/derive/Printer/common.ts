/**
 * Helpers shared by the three printers in this directory. None of them depends on the function that is being written.
 *
 * Some helpers are for folding a {@link Shape}: {@link Part}, {@link Layer} and {@link foldShape}. The others write
 * small pieces of generated code that every printer needs. For example:
 *
 *     self.a   self["my-field"]              access(x, name)
 *     { ...self, a: f(self.a) }              objectLiteral(entries)
 *     (r1 => f(b, r1))(self.get())           bind(name, expr, value)
 *     if (self.a !== undefined) { ... }      ifStatement(test, lines)
 *
 * See `Context.ts` for the helpers that do depend on the function being written: its names, its type parameters and the
 * emitter.
 */

import { block, type Doc, hard, indent, isArray, join, line, list, text } from '../Doc.ts'
import { cataShape, mapShapeF, paraShape, reduceShapeF, type ShapeF } from '../Shape.derived.ts'
import type { Shape } from '../Shape.ts'

/**
 * The direction of a conversion.
 *
 * - `to` converts a value of the type as the user wrote it (`List<A>`) to the output type (`List<B>`). It uses a
 *   function out of the type parameter, `(a: A) => B`.
 * - `from` converts the other way, from `List<B>` to `List<A>`. It uses a function into the type parameter, `(b: B) =>
 *   A`.
 *
 * A generated function converts its argument `to`. The direction flips inside a function parameter, which is where
 * `contramap` and `imap` use their function `from`.
 */
export type Dir = 'to' | 'from'

/** Returns the other direction. */
export function opposite(dir: Dir): Dir {
  return dir === 'to' ? 'from' : 'to'
}

/**
 * One child of a shape, as an algebra for {@link foldShape} receives it: the child shape itself, paired with the result
 * of folding that child.
 *
 * Every generated function is a fold of a {@link Shape}. The result `R` of the fold is itself a function. It takes the
 * expression for the value that has the shape (`self.items`, for example), and whatever else the printer passes down to
 * the children, such as the direction of a conversion. It returns the code for that value.
 */
export type Part<R> = [shape: Shape, folded: R]

/**
 * One layer of a shape whose kind is one of `K`, with each child replaced by its {@link Part}. `Layer<'Struct'>` is a
 * struct whose fields hold parts.
 */
export type Layer<K extends Shape['kind'], R = unknown> = Extract<ShapeF<Part<R>>, { kind: K }>

/**
 * Folds a shape with `alg`. This is `paraShape`, so the algebra sees each child shape as well as the result of folding
 * it.
 */
export const foldShape =
  <R>(alg: (layer: ShapeF<Part<R>>) => R) =>
  (shape: Shape): R =>
    paraShape<R>(shape, alg)

/** Returns the shape that a layer was made from, by dropping the folded results of its children. */
export function shapeOf<R>(layer: ShapeF<Part<R>>): Shape {
  return mapShapeF(layer, ([shape]) => shape)
}

/**
 * Returns whether a shape holds no value for a generated function to convert, fold or traverse, even though its type
 * mentions the record parameter.
 *
 * This is the case for a type that is passed the record parameter whole but uses none of its properties. One part of a
 * base functor can be like that, when it holds children and nothing else. An array of such a type is the same. The
 * printers leave such a value as it is, and call no function of its type.
 */
export function nothingToVisit(shape: Shape): boolean {
  // The result for each child is a function, which makes the fold lazy: the derivation of another type is only computed
  // when the answer depends on it.
  return cataShape<() => boolean>(shape, layer => () => {
    if (layer.kind === 'TypeParam' || layer.kind === 'Fn') return false
    if (layer.kind !== 'App') return reduceShapeF(layer, true, (all, part) => all && part())
    return layer.recordParams.length > 0
      ? layer.together?.().shape.kind === 'Const'
      : layer.args.every(arg => arg.shape())
  })()
}

/**
 * Returns whether the code for a value of this shape mentions the value only once. Such a value can be written inline,
 * and needs no local variable.
 */
export function mentionsValueOnce(shape: Shape): boolean {
  return shape.kind === 'Const' || shape.kind === 'TypeParam' || shape.kind === 'App'
}

const identifier = /^[A-Za-z_$][\w$]*$/

/**
 * Returns whether an expression is the name of a variable. A `cell` counts as a name: the printers use a cell as a
 * placeholder for a value that may be given a name later (see `Context.nameOrInline`).
 */
export function isName(expr: Doc): boolean {
  return typeof expr === 'string' ? identifier.test(expr) : !isArray(expr) && expr.kind === 'cell'
}

const path = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*|\[(?:\d+|"[^"]*")\])*$/

/**
 * Returns whether an expression is a variable, or a path of properties from one: `x1`, `self.a.b`, `self.t[0]` or
 * `self["my-field"]`. After a test of such an expression, TypeScript narrows its type. It does not narrow any other
 * expression, such as a call or a cast.
 */
export function isPath(expr: Doc): boolean {
  return isName(expr) || path.test(text(expr))
}

/** Writes a property access: `self.a`, or `self["my-field"]` when the name is not an identifier. */
export function access(x: Doc, name: string): Doc {
  return identifier.test(name) ? [x, '.', name] : [x, '[', JSON.stringify(name), ']']
}

/**
 * Writes a property name for an object literal, quoted when it is not an identifier. `__proto__` is written as the
 * computed name `["__proto__"]`, because a plain `__proto__: x` in an object literal sets the prototype of the object
 * instead of defining a property.
 */
export function key(name: string): string {
  if (name === '__proto__') return '["__proto__"]'
  return identifier.test(name) ? name : JSON.stringify(name)
}

/**
 * Writes an expression as the body of an arrow function. An object literal is wrapped in parentheses, as in `x => ({ a:
 * x })`, so that it is not read as a block.
 */
export function arrowBody(expr: Doc): Doc {
  return text(expr).startsWith('{') ? ['(', expr, ')'] : expr
}

/**
 * Gives `value` the local name `name` inside the expression `expr`, by calling a function on the spot: `(name =>
 * expr)(value)`. The printers use it where they write an expression and cannot declare a constant.
 */
export function bind(name: string, expr: Doc, value: Doc): Doc {
  return ['(', name, ' => ', expr, ')(', value, ')']
}

/** Writes an object literal with the given entries: `{ ...self, a: f(self.a) }`. */
export function objectLiteral(entries: ReadonlyArray<Doc>): Doc {
  return list('{', entries, '}', line)
}

/**
 * Writes a `switch` statement on `tag`, with one clause for each member. A clause that declares a constant is wrapped
 * in braces. All clauses of a `switch` otherwise share one scope, where two clauses could not declare the same name.
 */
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

/**
 * Writes an `if` statement. `otherwise` is the text that closes it: `}` by default, or an `else` branch (`} else { ...
 * }`).
 */
export function ifStatement(test: Doc, lines: Array<Doc>, otherwise: Doc = '}'): Doc {
  return block(['if (', test, ') {'], lines, otherwise)
}
