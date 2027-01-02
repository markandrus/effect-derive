/**
 * Small helpers for text that the emitter and the modules in this directory write in the same way. None of them needs
 * the emitter.
 */

/** Writes a type applied to its type arguments, or the name alone when there are none: `Expr<Ann>`, or `Peano`. */
export function generic(name: string, args: ReadonlyArray<string>): string {
  return args.length === 0 ? name : `${name}<${args.join(', ')}>`
}

/**
 * Returns the type arguments that fill `In`, `Out2` and `Out1` of the TypeLambda of a base functor, for a type with the
 * type parameters `params`. The last type parameter fills `Out1`, and the one before it fills `Out2`. Every position
 * that is left is `never`. For `Expr<Ann>` they are `never`, `never` and `Ann`:
 *
 *     Cofree<ExprFTypeLambda, never, never, Ann, B>
 */
export function filled(params: ReadonlyArray<string>): Array<string> {
  return ['never', 'never', 'never', ...params.slice(-2)].slice(-3)
}

/**
 * Returns the names that occur in the text of a type, outside its string literals. A name that the generator makes up
 * must be different from all of them. For `{ kind: 'Leaf'; value: Tree<A> }`, they are `kind`, `value`, `Tree` and `A`.
 */
export function words(...texts: ReadonlyArray<string>): Array<string> {
  return texts.flatMap(text => text.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '').match(/[\w$]+/g) ?? [])
}
