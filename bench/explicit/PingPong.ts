// Two types that recur through each other (example/Ping.ts and example/Pong.ts, two files). The walk cannot be two
// loops that call each other, so both types share one stack, one frame union and one loop, which here would have to
// live in one of the two generated files (or in a third) and be imported by the other.
//
// Typing: which type is being entered, and which type's result `ret` holds, is known from the control flow and not
// from one variable's type. So there is one `self` and one `ret` variable per type, and TypeScript cannot see that
// each is assigned before it is read: they are declared with `!`. That is two unchecked declarations per type of
// the group. The alternative without `!` is to allocate a tagged object for every call and every return.

import type { Kind, TypeLambda } from 'effect/HKT'

import type { Ping } from '../../example/Ping.ts'
import type { Pong } from '../../example/Pong.ts'
import type { Applicative } from '../../src/typeclass/Applicative.ts'

type MapFrame<A, B> = { at: 'Ping.next'; self: Ping<A>; value: B } | { at: 'Pong.next'; self: Pong<A>; value: B }

function mapPingPong<A, B>(
  enter: 'Ping' | 'Pong',
  rootPing: Ping<A> | undefined,
  rootPong: Pong<A> | undefined,
  f: (a: A) => B
): { ping: Ping<B>; pong: Pong<B> } {
  const stack: Array<MapFrame<A, B>> = []
  let ping!: Ping<A>
  let pong!: Pong<A>
  let retPing!: Ping<B>
  let retPong!: Pong<B>
  if (rootPing !== undefined) ping = rootPing
  if (rootPong !== undefined) pong = rootPong
  let fn = enter
  call: for (;;) {
    switch (fn) {
      case 'Ping': {
        const self = ping
        const value = f(self.value)
        if (self.next === null) {
          retPing = { ...self, value, next: null }
          break call
        }
        stack.push({ at: 'Ping.next', self, value })
        pong = self.next
        fn = 'Pong'
        continue
      }
      case 'Pong': {
        const self = pong
        const value = f(self.value)
        if (self.next === null) {
          retPong = { ...self, value, next: null }
          break call
        }
        stack.push({ at: 'Pong.next', self, value })
        ping = self.next
        fn = 'Ping'
        continue
      }
    }
  }
  for (;;) {
    const frame = stack.pop()
    if (frame === undefined) return { ping: retPing, pong: retPong }
    switch (frame.at) {
      case 'Ping.next':
        retPing = { ...frame.self, value: frame.value, next: retPong }
        continue
      case 'Pong.next':
        retPong = { ...frame.self, value: frame.value, next: retPing }
        continue
    }
  }
}

export function mapPing<A, B>(self: Ping<A>, f: (a: A) => B): Ping<B> {
  return mapPingPong('Ping', self, undefined, f).ping
}

export function mapPong<A, B>(self: Pong<A>, f: (a: A) => B): Pong<B> {
  return mapPingPong('Pong', undefined, self, f).pong
}

// Every recursive call of `reduce` is a tail call here, so there are no frames at all.
function reducePingPong<A, B>(
  enter: 'Ping' | 'Pong',
  rootPing: Ping<A> | undefined,
  rootPong: Pong<A> | undefined,
  b: B,
  f: (b: B, a: A) => B
): B {
  let ping!: Ping<A>
  let pong!: Pong<A>
  if (rootPing !== undefined) ping = rootPing
  if (rootPong !== undefined) pong = rootPong
  let fn = enter
  for (;;) {
    switch (fn) {
      case 'Ping':
        b = f(b, ping.value)
        if (ping.next === null) return b
        pong = ping.next
        fn = 'Pong'
        continue
      case 'Pong':
        b = f(b, pong.value)
        if (pong.next === null) return b
        ping = pong.next
        fn = 'Ping'
        continue
    }
  }
}

export function reducePing<A, B>(self: Ping<A>, b: B, f: (b: B, a: A) => B): B {
  return reducePingPong('Ping', self, undefined, b, f)
}

export function reducePong<A, B>(self: Pong<A>, b: B, f: (b: B, a: A) => B): B {
  return reducePingPong('Pong', undefined, self, b, f)
}

type TraverseFrame<F extends TypeLambda, A, B, R, O, E> =
  | { at: 'Ping.next'; self: Ping<A>; value: Kind<F, R, O, E, B> }
  | { at: 'Pong.next'; self: Pong<A>; value: Kind<F, R, O, E, B> }

function traversePingPong<F extends TypeLambda, A, B, R, O, E>(
  F: Applicative<F>,
  enter: 'Ping' | 'Pong',
  rootPing: Ping<A> | undefined,
  rootPong: Pong<A> | undefined,
  f: (a: A) => Kind<F, R, O, E, B>
): { ping: Kind<F, R, O, E, Ping<B>>; pong: Kind<F, R, O, E, Pong<B>> } {
  const stack: Array<TraverseFrame<F, A, B, R, O, E>> = []
  let ping!: Ping<A>
  let pong!: Pong<A>
  let retPing!: Kind<F, R, O, E, Ping<B>>
  let retPong!: Kind<F, R, O, E, Pong<B>>
  if (rootPing !== undefined) ping = rootPing
  if (rootPong !== undefined) pong = rootPong
  let fn = enter
  call: for (;;) {
    switch (fn) {
      case 'Ping': {
        const self = ping
        const value = f(self.value)
        if (self.next === null) {
          retPing = F.map(
            F.product(value, F.of<Pong<B> | null, R, O, E>(null)),
            ([v1, v4]): Ping<B> => ({ ...self, value: v1, next: v4 })
          )
          break call
        }
        stack.push({ at: 'Ping.next', self, value })
        pong = self.next
        fn = 'Pong'
        continue
      }
      case 'Pong': {
        const self = pong
        const value = f(self.value)
        if (self.next === null) {
          retPong = F.map(
            F.product(value, F.of<Ping<B> | null, R, O, E>(null)),
            ([v1, v4]): Pong<B> => ({ ...self, value: v1, next: v4 })
          )
          break call
        }
        stack.push({ at: 'Pong.next', self, value })
        ping = self.next
        fn = 'Ping'
        continue
      }
    }
  }
  for (;;) {
    const frame = stack.pop()
    if (frame === undefined) return { ping: retPing, pong: retPong }
    switch (frame.at) {
      case 'Ping.next': {
        const { self } = frame
        retPing = F.map(
          F.product(
            frame.value,
            F.map(retPong, (v3): Pong<B> | null => v3)
          ),
          ([v1, v4]): Ping<B> => ({ ...self, value: v1, next: v4 })
        )
        continue
      }
      case 'Pong.next': {
        const { self } = frame
        retPong = F.map(
          F.product(
            frame.value,
            F.map(retPing, (v3): Ping<B> | null => v3)
          ),
          ([v1, v4]): Pong<B> => ({ ...self, value: v1, next: v4 })
        )
        continue
      }
    }
  }
}

export function traversePing<F extends TypeLambda>(F: Applicative<F>) {
  return <A, B, R, O, E>(self: Ping<A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, Ping<B>> =>
    traversePingPong(F, 'Ping', self, undefined, f).ping
}

export function traversePong<F extends TypeLambda>(F: Applicative<F>) {
  return <A, B, R, O, E>(self: Pong<A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, Pong<B>> =>
    traversePingPong(F, 'Pong', undefined, self, f).pong
}
