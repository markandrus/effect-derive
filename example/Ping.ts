import type { Pong } from './Pong.ts'

/** Two types that recur through each other from two files. Each file's output imports the other's. */
// @derive Covariant, Foldable, Traversable
export type Ping<A> = { type: 'Ping'; value: A; next: Pong<A> | null }
