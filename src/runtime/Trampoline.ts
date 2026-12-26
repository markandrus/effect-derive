/** A finished computation. */
export class Done<T> {
  readonly value: T

  constructor(value: T) {
    this.value = value
  }
}

/** The result of a computation, or a function that takes its next step. */
export type Bounce<T> = Done<T> | (() => Bounce<T>)

export const done = <T>(value: T): Bounce<T> => new Done(value)

/** Take steps until the computation is finished. The call stack does not grow, however many there are. */
export function run<T>(start: Bounce<T>): T {
  let bounce = start
  while (typeof bounce === 'function') bounce = bounce()
  return bounce.value
}

/** What a step function is handed for its result: the rest of the computation. */
export type Cont<A, T> = (a: A) => Bounce<T>
