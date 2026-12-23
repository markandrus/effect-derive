/**
 * Right-biased by default; `over L` derives the left-biased instances as well.
 *
 * @derive Covariant, Foldable, Traversable
 * @derive Covariant, Foldable, Traversable over L
 */
export type Either<L, R> = Left<L> | Right<R>

export type Left<L> = { case: 'Left'; value: L }

export type Right<R> = { case: 'Right'; value: R }
