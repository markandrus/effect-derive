import type { TypeLambda } from '../HKT.ts'

import type { Applicative } from '../typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../typeclass/Covariant.ts'

export interface PromiseTypeLambda extends TypeLambda {
  readonly type: Promise<this['Target']>
}

/**
 * `then`. A Promise never resolves to another Promise, so the laws hold only for functions that do not return one
 * (or any other object with a `then` method): where `f` does, the next function is given what it resolves to.
 * Generated code calls this directly.
 */
export const mapPromise = <A, B>(self: Promise<A>, f: (a: A) => B): Promise<B> => self.then(f)

export const PromiseCovariant: Covariant<PromiseTypeLambda> = makeCovariant<PromiseTypeLambda>(mapPromise)

/**
 * Promises that are already running, combined with `Promise.all`. A traversal with this calls its function on every
 * element before any of the results is awaited: everything runs at once, without a limit, and the first rejection
 * rejects the whole. {@link TaskApplicative} runs one at a time.
 */
export const PromiseApplicative: Applicative<PromiseTypeLambda> = {
  ...PromiseCovariant,
  of: a => Promise.resolve(a),
  // `Promise.all` gives `[Awaited<A>, Awaited<B>]`. A value that a Promise resolves to is never itself a thenable,
  // so `Awaited<A>` is `A` here; the compiler cannot see that for a type parameter.
  product: <A, B>(self: Promise<A>, that: Promise<B>) => Promise.all([self, that]) as Promise<[A, B]>
}

/** A Promise that has not been started: call it to run it. */
export type Task<A> = () => Promise<A>

export interface TaskTypeLambda extends TypeLambda {
  readonly type: Task<this['Target']>
}

export const TaskCovariant: Covariant<TaskTypeLambda> = makeCovariant<TaskTypeLambda>((self, f) => () => self().then(f))

/**
 * Tasks run one after the other, left to right; a rejection stops what has not started. Traverse with a function
 * that returns a Task, then call the result once.
 */
export const TaskApplicative: Applicative<TaskTypeLambda> = {
  ...TaskCovariant,
  of: a => () => Promise.resolve(a),
  product:
    <A, B>(self: Task<A>, that: Task<B>): Task<[A, B]> =>
    async () => {
      const a = await self()
      return [a, await that()]
    }
}
