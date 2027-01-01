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

/**
 * Returns a function that calls `f` once for each object. When the function is called with the same object again,
 * it returns the result that it kept. `mhisto` and `mzygo` use it, so that they compute the result of a node once.
 *
 * The results are in a WeakMap, so a result is kept for as long as its object is alive. A value that is not an
 * object gets no entry, and `f` is called for it every time.
 */
export const memoize = <A, B>(f: (a: A) => B): ((a: A) => B) => {
  const results = new WeakMap<object, B>()
  return a => {
    if (typeof a !== 'object' || a === null) return f(a)
    const kept = results.get(a)
    // The cast is sound: when `has` is true, `kept` is the result that was stored, which can be `undefined` itself.
    if (kept !== undefined || results.has(a)) return kept as B
    const result = f(a)
    results.set(a, result)
    return result
  }
}
