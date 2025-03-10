export type Either<L, R>
  = Left<L>
  | Right<R>

export type Left<L> = { case: 'Left', value: L }

export type Right<R> = { case: 'Right', value: R }
