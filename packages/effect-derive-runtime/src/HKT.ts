/**
 * The encoding of higher-kinded types that this package and generated code use: `TypeLambda`, `Kind` and
 * `TypeClass`.
 *
 * TypeScript cannot abstract over a generic type such as `Array` without its type argument. A TypeLambda stands for
 * such a type, and `Kind` applies it to type arguments: `Kind<ArrayTypeLambda, never, never, never, number>` is
 * `Array<number>`.
 *
 * This module is adapted from `effect/HKT`, so that the runtime works without the `effect` package. The types have
 * the same structure as Effect's. A TypeLambda or a `Kind` from either library can be used with the other.
 *
 * There is one difference. `URI` is declared here as a separate unique symbol, and TypeScript treats two unique
 * symbols as different keys. The compiler infers the `F` of an instance from the property with that key. So when
 * you pass an instance from `@effect/typeclass` to a function from this package, or the other way around, you have
 * to write the type argument: `traverseFoo<OptionTypeLambda>(Applicative)`.
 */

/**
 * The base interface of every TypeLambda. A TypeLambda extends it with a `type` property that is written in terms
 * of `this['In']`, `this['Out2']`, `this['Out1']` and `this['Target']`:
 *
 *     interface ArrayTypeLambda extends TypeLambda {
 *       readonly type: Array<this['Target']>
 *     }
 */
export interface TypeLambda {
  readonly In: unknown
  readonly Out2: unknown
  readonly Out1: unknown
  readonly Target: unknown
}

/**
 * Applies the TypeLambda `F` to four type arguments and returns its `type`.
 *
 * Inside a function that is generic in `F`, the TypeLambda has no `type` yet. `Kind` is then an opaque object type
 * that keeps the four arguments. Each argument has the same variance as in Effect's `Kind`: `In` is contravariant,
 * `Out2` and `Out1` are covariant, and `Target` is invariant.
 */
export type Kind<F extends TypeLambda, In, Out2, Out1, Target> = F extends { readonly type: unknown }
  ? (F & { readonly In: In; readonly Out2: Out2; readonly Out1: Out1; readonly Target: Target })['type']
  : {
      readonly F: F
      readonly In: (_: In) => void
      readonly Out2: (_: never) => Out2
      readonly Out1: (_: never) => Out1
      readonly Target: (_: Target) => Target
    }

/** The key of the property that links a type class instance to its TypeLambda. It exists only in types. */
export declare const URI: unique symbol

/** The base interface of every type class. The compiler infers the `F` of an instance from its optional property. */
export interface TypeClass<F extends TypeLambda> {
  readonly [URI]?: F
}
