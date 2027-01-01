/**
 * The function `identity`, as in `effect/Function`.
 */

/**
 * Returns its argument. The generated Recursive and Corecursive instances use it for `project` and `embed`: a value of
 * a recursive type is already a layer of its base functor whose children are values of the type.
 *
 *     const ExprRecursive = /*#__PURE__*\/ (() => ({ F: ExprFInstances.Covariant, project: identity }))()
 */
export const identity = <A>(a: A): A => a
