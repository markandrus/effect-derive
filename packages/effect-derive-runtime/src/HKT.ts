/**
 * The encoding of higher-kinded types that the classes of this package and the generated code are written in. It is
 * that of `effect/HKT`, declared again here so that neither needs `effect` to be installed. The two are the same
 * structurally, so a TypeLambda of either library is one of the other, and so is a `Kind`.
 *
 * `URI` is the one difference: a unique symbol of our own. It is the key of the property that the `F` of an instance
 * is inferred from, so an instance of `@effect/typeclass` that is passed to a function of ours, or the other way
 * around, needs its type argument written.
 */
export interface TypeLambda {
  readonly In: unknown
  readonly Out2: unknown
  readonly Out1: unknown
  readonly Target: unknown
}

/**
 * `F` applied to its four type parameters. For a TypeLambda without a `type`, which is what a generic `F` is while a
 * function over it is checked, it is an object type in which each varies as it does in Effect's.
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

export declare const URI: unique symbol

/** What every class extends, so that the `F` of an instance can be inferred from it. */
export interface TypeClass<F extends TypeLambda> {
  readonly [URI]?: F
}
