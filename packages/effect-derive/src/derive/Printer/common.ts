/**
 * Helpers shared by the three printers in this directory, for folding a {@link Shape}: {@link Part}, {@link Layer}
 * and {@link foldShape}, and two questions about a shape. None of them depends on the function that is being written.
 *
 * See `Context.ts` for the helpers that do depend on the function being written: its names, its type parameters and the
 * emitter. See `../Code.ts` for the form that the printers build generated code in.
 */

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
 *
 * `map` asks this of the result of a function field before it writes the code for the result. It cannot ask the
 * written code afterwards: a local variable takes the next number when it is created (`r5`), and the code for the
 * result creates variables of its own after it.
 */
export function mentionsValueOnce(shape: Shape): boolean {
  return shape.kind === 'Const' || shape.kind === 'TypeParam' || shape.kind === 'App'
}
