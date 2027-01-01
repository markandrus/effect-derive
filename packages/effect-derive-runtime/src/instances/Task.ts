/**
 * Covariant and Applicative instances for `Task`. A Task is a function that starts a Promise when it is called:
 * `() => Promise<A>`.
 *
 * Traversing with `TaskApplicative` runs one task at a time, in order. Use `PromiseApplicative` from
 * `instances/Promise` to run everything at once.
 */
import type { TypeLambda } from '../HKT.ts'
import { type Applicative, make as makeApplicative } from '../typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../typeclass/Covariant.ts'

/** A Promise that has not been started. Call the function to start it. */
export type Task<A> = () => Promise<A>

/** The TypeLambda for {@link Task}. */
export interface TaskTypeLambda extends TypeLambda {
  readonly type: Task<this['Target']>
}

/** Maps the value that a task resolves to. The new task still starts nothing until it is called. */
const mapTask =
  <A, B>(self: Task<A>, f: (a: A) => B): Task<B> =>
  () =>
    self().then(f)

/** The Covariant instance for {@link Task}. */
export const TaskCovariant: Covariant<TaskTypeLambda> = /*#__PURE__*/ makeCovariant<TaskTypeLambda>(mapTask)

/**
 * Runs tasks one after the other, from left to right. When a task rejects, the tasks after it are not started.
 *
 * To use it, traverse with a function that returns a Task, then call the result once:
 *
 *     const users = await traverseFoo(TaskApplicative)(ids, id => () => fetchUser(id))()
 */
export const TaskApplicative: Applicative<TaskTypeLambda> = /*#__PURE__*/ makeApplicative<TaskTypeLambda>({
  map: mapTask,
  of: a => () => Promise.resolve(a),
  product:
    <A, B>(self: Task<A>, that: Task<B>): Task<[A, B]> =>
    async () => {
      const a = await self()
      return [a, await that()]
    }
})
