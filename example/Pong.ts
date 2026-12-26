import type { Ping } from './Ping.ts'

// @derive Covariant, Foldable, Traversable
export type Pong<A> = { type: 'Pong'; value: A; next: Ping<A> | null }
