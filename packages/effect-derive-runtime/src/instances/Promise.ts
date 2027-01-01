/**
 * Covariant and Applicative instances for `Promise`.
 *
 * Traversing with `PromiseApplicative` starts every promise at once. Use `TaskApplicative` from `instances/Task` to
 * run one at a time.
 *
 * The module also exports `mapPromise`, the plain function that the Covariant instance is built from. Generated code
 * calls it directly.
 */
import type { TypeLambda } from '../HKT.ts'
import { type Applicative, make as makeApplicative } from '../typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../typeclass/Covariant.ts'

/** The TypeLambda for `Promise`. */
export interface PromiseTypeLambda extends TypeLambda {
  readonly type: Promise<this['Target']>
}

/**
 * Maps the value that a Promise resolves to, with `then`.
 *
 * The Covariant laws hold only when `f` does not return a Promise, or any other object with a `then` method. A
 * Promise never resolves to another Promise: when `f` returns one, `then` waits for it, and the result resolves to
 * its value instead.
 */
export const mapPromise = <A, B>(self: Promise<A>, f: (a: A) => B): Promise<B> => self.then(f)

/** The Covariant instance for `Promise`. See {@link mapPromise} for when the laws hold. */
export const PromiseCovariant: Covariant<PromiseTypeLambda> = /*#__PURE__*/ makeCovariant<PromiseTypeLambda>(mapPromise)

/**
 * Combines promises that are already running, with `Promise.all`.
 *
 * A traversal with this applicative calls its function on every element before it awaits any result. Everything
 * runs at once, with no limit on concurrency, and the first rejection rejects the result.
 */
export const PromiseApplicative: Applicative<PromiseTypeLambda> = /*#__PURE__*/ makeApplicative<PromiseTypeLambda>({
  map: mapPromise,
  of: a => Promise.resolve(a),
  // `Promise.all` returns `Promise<[Awaited<A>, Awaited<B>]>`. A Promise never resolves to a thenable, so
  // `Awaited<A>` is `A` here. The compiler cannot work that out for a type parameter, so the cast states it.
  product: <A, B>(self: Promise<A>, that: Promise<B>) => Promise.all([self, that]) as Promise<[A, B]>
})
