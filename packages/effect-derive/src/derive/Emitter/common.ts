/**
 * Small pieces of text that the emitter and the modules next to this one all write the same way. Nothing here needs
 * the emitter.
 */

/** A type applied to its type arguments, when it has any: `Expr<Ann>`, or `Peano`. */
export function generic(name: string, args: ReadonlyArray<string>): string {
  return args.length === 0 ? name : `${name}<${args.join(', ')}>`
}

/**
 * The type arguments that fill `In`, `Out2` and `Out1` of the TypeLambda of a base functor, for a type with the type
 * parameters `params`. The last two type parameters go to `Out2` and `Out1`, and the rest is `never`:
 *
 *     Cofree<ExprFTypeLambda, never, never, Ann, B>
 */
export function filled(params: ReadonlyArray<string>): string {
  return ['never', 'never', 'never', ...params.slice(-2)].slice(-3).join(', ')
}

/**
 * The names that occur in the text of a type, outside its string literals. A name that the generator makes up must
 * not be one of them.
 */
export function words(...texts: ReadonlyArray<string>): Array<string> {
  return texts.flatMap(text => text.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '').match(/[\w$]+/g) ?? [])
}
