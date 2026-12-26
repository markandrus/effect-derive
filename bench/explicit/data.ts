// Input builders for the types that ../data.ts has none for. All iterative and deterministic.

import * as O from 'effect/Option'

import { Box } from '../../example/Box.ts'
import type { Parcel } from '../../example/Parcel.ts'
import type { Ping } from '../../example/Ping.ts'
import type { Pong } from '../../example/Pong.ts'
import type { LazyList } from '../../example/Stream.ts'
import type { Chain } from '../../example/Wrapped.ts'

/** `n` nodes, alternating Ping and Pong, starting with a Ping. */
export function buildPing(n: number): Ping<number> {
  let ping: Ping<number> | null = null
  let pong: Pong<number> | null = null
  for (let i = n - 1; i >= 0; i--) {
    if (i % 2 === 0) ping = { type: 'Ping', value: i, next: i === n - 1 ? null : pong }
    else pong = { type: 'Pong', value: i, next: i === n - 1 ? null : ping }
  }
  if (ping === null) throw new Error('buildPing needs n >= 1')
  return ping
}

export type Through = 'next' | 'named' | 'other' | 'mixed'

/** A chain of `n` nodes, each inside the one before it through the field named, or through the three in turn. */
export function buildChain(n: number, through: Through): Chain<number> {
  let acc: Chain<number> = { value: n - 1, next: { type: 'Empty' }, named: {}, other: O.none() }
  for (let i = n - 2; i >= 0; i--) {
    const leaf: Chain<number> = { value: -i, next: { type: 'Empty' }, named: {}, other: O.none() }
    const where = through === 'mixed' ? (['next', 'named', 'other'] as const)[i % 3] : through
    acc = {
      value: i,
      next: where === 'next' ? { type: 'Full', item: acc, note: 'n' } : { type: 'Empty' },
      named: where === 'named' ? (i % 2 === 0 ? { a: leaf, b: acc } : { only: acc }) : {},
      other: where === 'other' ? O.some(acc) : O.none()
    }
  }
  return acc
}

/** `n` parcels in a row through the field named; with `mixed`, every third one also has something in each Box. */
export function buildParcel(n: number, through: 'next' | 'inside' | 'padded' | 'mixed'): Parcel<number> {
  const leaf = (label: number): Parcel<number> => ({ label, inside: null, padded: null, next: null })
  let acc = leaf(n - 1)
  for (let i = n - 2; i >= 0; i--) {
    acc = {
      label: i,
      inside: through === 'inside' ? new Box(acc) : through === 'mixed' && i % 3 === 0 ? new Box(leaf(-i)) : null,
      padded:
        through === 'padded'
          ? { layers: i, content: new Box(acc) }
          : through === 'mixed' && i % 3 === 1
            ? { layers: i, content: new Box(leaf(-i)) }
            : null,
      next: through === 'next' || through === 'mixed' ? acc : null
    }
  }
  return acc
}

/** The numbers below `n`, each tail computed when asked for. */
export function buildLazyList(n: number): LazyList<number> {
  const from = (i: number): LazyList<number> =>
    i === n ? { type: 'Nil' } : { type: 'Cons', head: i, tail: () => from(i + 1) }
  return from(0)
}

export function lazyListToArray<A>(list: LazyList<A>): Array<A> {
  const out: Array<A> = []
  for (let cur = list; cur.type === 'Cons'; cur = cur.tail()) out.push(cur.head)
  return out
}
