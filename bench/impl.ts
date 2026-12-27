// Hand-written implementations for the stack-safety benchmark. Nothing here imports from the packages or from example/.
//
// Variants, per data type and per operation:
//   (a)  recursive   a copy of what the generator emits today
//   (a2) recursive, array inlined (Expr map/reduce only): (a) with the array instance replaced by a for-loop
//   (b)  stack       iterative, explicit heap-allocated stack, no recursion on the JS stack
//   (b2) loop        (List map only) single-pass loop that patches the tail of the node it just built
//   (c)  trampoline  continuation-passing; every call and every continuation returns a thunk that a loop bounces

import type { Kind, TypeLambda } from 'effect/HKT'

// biome-ignore lint/suspicious/noExplicitAny: the explicit-stack and CPS machines store heterogeneous frames
type Any = any

// ---------------------------------------------------------------------------------------------------------------------
// Types

export type List<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: List<A> }

export type Expr<Ann> =
  | { type: 'Lit'; ann: Ann; value: number }
  | { type: 'Var'; ann: Ann; name: string }
  | { type: 'Neg'; ann: Ann; arg: Expr<Ann> }
  | { type: 'Add'; ann: Ann; args: ReadonlyArray<Expr<Ann>> }
  | { type: 'Let'; ann: Ann; name: string; value: Expr<Ann>; body: Expr<Ann> }

/** The minimum needed to traverse; same members as the runtime's typeclass/Applicative.ts. */
export interface Applicative<F extends TypeLambda> {
  readonly of: <A, R = unknown, O = never, E = never>(a: A) => Kind<F, R, O, E, A>
  readonly map: <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (a: A) => B) => Kind<F, R, O, E, B>
  readonly product: <R1, O1, E1, A, R2, O2, E2, B>(
    self: Kind<F, R1, O1, E1, A>,
    that: Kind<F, R2, O2, E2, B>
  ) => Kind<F, R1 & R2, O1 | O2, E1 | E2, [A, B]>
}

// ---------------------------------------------------------------------------------------------------------------------
// Applicatives used by the benchmark

export interface IdentityTypeLambda extends TypeLambda {
  readonly type: this['Target']
}

export const IdentityApplicative: Applicative<IdentityTypeLambda> = {
  of: a => a,
  map: (self, f) => f(self),
  product: (self, that) => [self, that]
}

export type Option<A> = { readonly _tag: 'None' } | { readonly _tag: 'Some'; readonly value: A }

export interface OptionTypeLambda extends TypeLambda {
  readonly type: Option<this['Target']>
}

export const none: Option<never> = { _tag: 'None' }
export const some = <A>(value: A): Option<A> => ({ _tag: 'Some', value })

export const OptionApplicative: Applicative<OptionTypeLambda> = {
  of: some,
  map: (self, f) => (self._tag === 'None' ? self : some(f(self.value))),
  product: (self, that) => (self._tag === 'Some' && that._tag === 'Some' ? some([self.value, that.value]) : none)
}

// ---------------------------------------------------------------------------------------------------------------------
// The array instance, copied from the runtime's instances/Array.ts, including the `dual` wrapper that `make` puts around each
// method (copied from effect/Function, arities 2 and 3).

// These are function declarations on purpose: each reads its own `arguments`, so it must not become an arrow function
// (biome's useArrowFunction autofix does that to a function expression, which silently breaks the arity check).
function dual2<A, B, R>(body: (a: A, b: B) => R) {
  function dualed(a: Any, b?: Any): Any {
    // biome-ignore lint/complexity/noArguments: mirrors effect's dual
    if (arguments.length >= 2) {
      return body(a, b)
    }
    return (self: Any) => body(self, a)
  }
  return dualed
}

function dual3<A, B, C, R>(body: (a: A, b: B, c: C) => R) {
  function dualed(a: Any, b?: Any, c?: Any): Any {
    // biome-ignore lint/complexity/noArguments: mirrors effect's dual
    if (arguments.length >= 3) {
      return body(a, b, c)
    }
    return (self: Any) => body(self, a, b)
  }
  return dualed
}

const arrayMap = <A, B>(self: ReadonlyArray<A>, f: (a: A) => B): Array<B> => self.map(a => f(a))

const arrayReduce = <A, B>(self: ReadonlyArray<A>, b: B, f: (b: B, a: A) => B): B => {
  for (const a of self) b = f(b, a)
  return b
}

type Snoc<B> = readonly [Snoc<B>, B] | null

function snocToArray<B>(snoc: Snoc<B>): Array<B> {
  const bs: Array<B> = []
  for (let cur = snoc; cur !== null; cur = cur[0]) bs.push(cur[1])
  return bs.reverse()
}

const arrayTraverse =
  <F extends TypeLambda>(F: Applicative<F>) =>
  <A, R, O, E, B>(self: ReadonlyArray<A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, Array<B>> => {
    // Accumulate into a persistent snoc-list so that applicatives which run effects more than once stay correct.
    let acc: Kind<F, R, O, E, Snoc<B>> = F.of<Snoc<B>, R, O, E>(null)
    for (const a of self) acc = F.map(F.product(acc, f(a)), (pair): Snoc<B> => pair)
    return F.map(acc, snoc => {
      const bs: Array<B> = []
      for (let cur = snoc; cur !== null; cur = cur[0]) bs.push(cur[1])
      return bs.reverse()
    })
  }

export const ReadonlyArrayCovariant: {
  map: <A, B>(self: ReadonlyArray<A>, f: (a: A) => B) => ReadonlyArray<B>
} = { map: dual2(arrayMap) }

export const ReadonlyArrayFoldable: {
  reduce: <A, B>(self: ReadonlyArray<A>, b: B, f: (b: B, a: A) => B) => B
} = { reduce: dual3(arrayReduce) }

export const ReadonlyArrayTraversable: {
  traverse: <F extends TypeLambda>(
    F: Applicative<F>
  ) => <A, R, O, E, B>(self: ReadonlyArray<A>, f: (a: A) => Kind<F, R, O, E, B>) => Kind<F, R, O, E, ReadonlyArray<B>>
} = { traverse: F => dual2(arrayTraverse(F)) }

// ---------------------------------------------------------------------------------------------------------------------
// Trampoline

export class Done<T> {
  readonly value: T
  constructor(value: T) {
    this.value = value
  }
}

/** Either the final result or a thunk producing the next step. */
export type Bounce<T> = Done<T> | (() => Bounce<T>)

export function run<T>(start: Bounce<T>): T {
  let b = start
  while (typeof b === 'function') b = b()
  return b.value
}

const done = <T>(value: T): Bounce<T> => new Done(value)

// ---------------------------------------------------------------------------------------------------------------------
// List: map

/** (a) Copy of `mapList` in example/List.derived.ts. */
export function mapListRec<A, B>(self: List<A>, f: (a: A) => B): List<B> {
  switch (self.type) {
    case 'Nil':
      return self
    case 'Cons':
      return { ...self, head: f(self.head), tail: mapListRec(self.tail, f) }
  }
}

/**
 * (b) Explicit stack. Walk down, pushing each node and its mapped head; then rebuild from the bottom up. This is what
 * a mechanical "frames on the heap" translation of (a) does for a type with one recursive field.
 */
export function mapListStack<A, B>(self: List<A>, f: (a: A) => B): List<B> {
  const nodes: Array<{ type: 'Cons'; head: A; tail: List<A> }> = []
  const heads: Array<B> = []
  let cur = self
  while (cur.type === 'Cons') {
    nodes.push(cur)
    heads.push(f(cur.head))
    cur = cur.tail
  }
  let acc: List<B> = cur
  for (let i = nodes.length - 1; i >= 0; i--) acc = { ...nodes[i], head: heads[i], tail: acc }
  return acc
}

/**
 * (b2) Single-pass loop. Builds each output node with a placeholder tail and patches it once the next node exists.
 * Only possible because the one recursive field is the last thing computed; it does not generalise to Expr.
 */
export function mapListLoop<A, B>(self: List<A>, f: (a: A) => B): List<B> {
  if (self.type === 'Nil') return self
  const first: Any = { ...self, head: f(self.head), tail: undefined }
  let last = first
  let cur = self.tail
  while (cur.type === 'Cons') {
    const node: Any = { ...cur, head: f(cur.head), tail: undefined }
    last.tail = node
    last = node
    cur = cur.tail
  }
  last.tail = cur
  return first
}

function mapListK<A, B, T>(self: List<A>, f: (a: A) => B, k: (r: List<B>) => Bounce<T>): Bounce<T> {
  switch (self.type) {
    case 'Nil':
      return k(self)
    case 'Cons': {
      const head = f(self.head)
      return () => mapListK(self.tail, f, tail => () => k({ ...self, head, tail }))
    }
  }
}

/** (c) Trampolined CPS. */
export function mapListTramp<A, B>(self: List<A>, f: (a: A) => B): List<B> {
  return run(mapListK(self, f, done<List<B>>))
}

// ---------------------------------------------------------------------------------------------------------------------
// List: reduce

/** (a) Copy of `reduceList` in example/List.derived.ts. */
export function reduceListRec<A, B>(self: List<A>, b: B, f: (b: B, a: A) => B): B {
  switch (self.type) {
    case 'Cons':
      b = f(b, self.head)
      b = reduceListRec(self.tail, b, f)
      break
  }
  return b
}

/** (b) The recursive call is the last thing (a) does, so the explicit stack degenerates to a loop. */
export function reduceListStack<A, B>(self: List<A>, b: B, f: (b: B, a: A) => B): B {
  let cur = self
  while (cur.type === 'Cons') {
    b = f(b, cur.head)
    cur = cur.tail
  }
  return b
}

function reduceListK<A, B, T>(self: List<A>, b: B, f: (b: B, a: A) => B, k: (b: B) => Bounce<T>): Bounce<T> {
  switch (self.type) {
    case 'Cons': {
      const b1 = f(b, self.head)
      return () => reduceListK(self.tail, b1, f, k)
    }
  }
  return k(b)
}

/** (c) Trampolined CPS. */
export function reduceListTramp<A, B>(self: List<A>, b: B, f: (b: B, a: A) => B): B {
  return run(reduceListK(self, b, f, done<B>))
}

// ---------------------------------------------------------------------------------------------------------------------
// List: traverse

/** (a) Copy of `traverseList` in example/List.derived.ts. */
export function traverseListRec<F extends TypeLambda>(F: Applicative<F>) {
  return function go<A, B, R, O, E>(self: List<A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, List<B>> {
    switch (self.type) {
      case 'Nil':
        return F.of<List<B>, R, O, E>(self)
      case 'Cons':
        return F.map(
          F.product(f(self.head), go(self.tail, f)),
          ([v1, v2]): List<B> => ({
            ...self,
            head: v1,
            tail: v2
          })
        )
    }
  }
}

/**
 * (b) Explicit stack. Calls `f` on every head front to back (the order (a) calls it in), then combines from the back
 * with the same `F.map(F.product(head, tail), ...)` nesting as (a). The traversal itself does not recurse; whether
 * *running* the resulting F value is stack-safe is up to F.
 */
export function traverseListStack<F extends TypeLambda>(F: Applicative<F>) {
  return <A, B, R, O, E>(self: List<A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, List<B>> => {
    const nodes: Array<{ type: 'Cons'; head: A; tail: List<A> }> = []
    const heads: Array<Kind<F, R, O, E, B>> = []
    let cur = self
    while (cur.type === 'Cons') {
      nodes.push(cur)
      heads.push(f(cur.head))
      cur = cur.tail
    }
    let acc: Kind<F, R, O, E, List<B>> = F.of<List<B>, R, O, E>(cur)
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i]
      acc = F.map(F.product(heads[i], acc), ([v1, v2]): List<B> => ({ ...node, head: v1, tail: v2 }))
    }
    return acc
  }
}

/** (c) Trampolined CPS. Same F expression as (a). */
export function traverseListTramp<F extends TypeLambda>(F: Applicative<F>) {
  function go<A, B, R, O, E, T>(
    self: List<A>,
    f: (a: A) => Kind<F, R, O, E, B>,
    k: (r: Kind<F, R, O, E, List<B>>) => Bounce<T>
  ): Bounce<T> {
    switch (self.type) {
      case 'Nil':
        return k(F.of<List<B>, R, O, E>(self))
      case 'Cons': {
        const fh = f(self.head)
        return () =>
          go(
            self.tail,
            f,
            ft => () => k(F.map(F.product(fh, ft), ([v1, v2]): List<B> => ({ ...self, head: v1, tail: v2 })))
          )
      }
    }
  }
  return <A, B, R, O, E>(self: List<A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, List<B>> =>
    run(go(self, f, done<Kind<F, R, O, E, List<B>>>))
}

// ---------------------------------------------------------------------------------------------------------------------
// Expr: map

/** (a) Copy of `mapExpr` in example/Expr.derived.ts. */
export function mapExprRec<Ann, B>(self: Expr<Ann>, f: (a: Ann) => B): Expr<B> {
  switch (self.type) {
    case 'Lit':
      return { ...self, ann: f(self.ann) }
    case 'Var':
      return { ...self, ann: f(self.ann) }
    case 'Neg':
      return { ...self, ann: f(self.ann), arg: mapExprRec(self.arg, f) }
    case 'Add':
      return { ...self, ann: f(self.ann), args: ReadonlyArrayCovariant.map(self.args, x1 => mapExprRec(x1, f)) }
    case 'Let':
      return { ...self, ann: f(self.ann), value: mapExprRec(self.value, f), body: mapExprRec(self.body, f) }
  }
}

/** (a2) As (a), with the array field mapped by an inlined for-loop instead of the array instance. */
export function mapExprRecInline<Ann, B>(self: Expr<Ann>, f: (a: Ann) => B): Expr<B> {
  switch (self.type) {
    case 'Lit':
      return { ...self, ann: f(self.ann) }
    case 'Var':
      return { ...self, ann: f(self.ann) }
    case 'Neg':
      return { ...self, ann: f(self.ann), arg: mapExprRecInline(self.arg, f) }
    case 'Add': {
      const ann = f(self.ann)
      const src = self.args
      const args: Array<Expr<B>> = new Array(src.length)
      for (let i = 0; i < src.length; i++) args[i] = mapExprRecInline(src[i], f)
      return { ...self, ann, args }
    }
    case 'Let':
      return {
        ...self,
        ann: f(self.ann),
        value: mapExprRecInline(self.value, f),
        body: mapExprRecInline(self.body, f)
      }
  }
}

type Frame = { node: Any; ann: Any; idx: number; acc: Any }

/**
 * (b) Explicit stack. One frame per node that has children; `ret` carries the result of the subtree just finished.
 * `f` is called in the same order as in (a): a node's annotation first, then its children left to right.
 */
export function mapExprStack<Ann, B>(root: Expr<Ann>, f: (a: Ann) => B): Expr<B> {
  const stack: Array<Frame> = []
  let cur: Expr<Ann> = root
  let ret: Any
  for (;;) {
    descend: for (;;) {
      const node = cur
      switch (node.type) {
        case 'Lit':
        case 'Var':
          ret = { ...node, ann: f(node.ann) }
          break descend
        case 'Neg':
          stack.push({ node, ann: f(node.ann), idx: 0, acc: undefined })
          cur = node.arg
          continue
        case 'Add': {
          const ann = f(node.ann)
          if (node.args.length === 0) {
            ret = { ...node, ann, args: [] }
            break descend
          }
          stack.push({ node, ann, idx: 0, acc: [] })
          cur = node.args[0]
          continue
        }
        case 'Let':
          stack.push({ node, ann: f(node.ann), idx: 0, acc: undefined })
          cur = node.value
          continue
      }
    }
    ascend: for (;;) {
      if (stack.length === 0) return ret
      const fr = stack[stack.length - 1]
      const node = fr.node as Expr<Ann>
      switch (node.type) {
        case 'Neg':
          stack.pop()
          ret = { ...node, ann: fr.ann, arg: ret }
          continue
        case 'Add':
          fr.acc.push(ret)
          if (++fr.idx < node.args.length) {
            cur = node.args[fr.idx]
            break ascend
          }
          stack.pop()
          ret = { ...node, ann: fr.ann, args: fr.acc }
          continue
        case 'Let':
          if (fr.idx === 0) {
            fr.acc = ret
            fr.idx = 1
            cur = node.body
            break ascend
          }
          stack.pop()
          ret = { ...node, ann: fr.ann, value: fr.acc, body: ret }
          continue
        default:
          throw new Error('unreachable')
      }
    }
  }
}

function mapExprK<Ann, B, T>(self: Expr<Ann>, f: (a: Ann) => B, k: (r: Expr<B>) => Bounce<T>): Bounce<T> {
  switch (self.type) {
    case 'Lit':
      return k({ ...self, ann: f(self.ann) })
    case 'Var':
      return k({ ...self, ann: f(self.ann) })
    case 'Neg': {
      const ann = f(self.ann)
      return () => mapExprK(self.arg, f, arg => () => k({ ...self, ann, arg }))
    }
    case 'Add': {
      const ann = f(self.ann)
      const src = self.args
      const args: Array<Expr<B>> = []
      const step = (i: number): Bounce<T> =>
        i === src.length
          ? k({ ...self, ann, args })
          : () =>
              mapExprK(src[i], f, r => {
                args.push(r)
                return () => step(i + 1)
              })
      return step(0)
    }
    case 'Let': {
      const ann = f(self.ann)
      return () =>
        mapExprK(self.value, f, value => () => mapExprK(self.body, f, body => () => k({ ...self, ann, value, body })))
    }
  }
}

/** (c) Trampolined CPS. */
export function mapExprTramp<Ann, B>(self: Expr<Ann>, f: (a: Ann) => B): Expr<B> {
  return run(mapExprK(self, f, done<Expr<B>>))
}

// ---------------------------------------------------------------------------------------------------------------------
// Expr: reduce

/** (a) Copy of `reduceExpr` in example/Expr.derived.ts. */
export function reduceExprRec<Ann, B>(self: Expr<Ann>, b: B, f: (b: B, a: Ann) => B): B {
  switch (self.type) {
    case 'Lit':
      b = f(b, self.ann)
      break
    case 'Var':
      b = f(b, self.ann)
      break
    case 'Neg':
      b = f(b, self.ann)
      b = reduceExprRec(self.arg, b, f)
      break
    case 'Add':
      b = f(b, self.ann)
      b = ReadonlyArrayFoldable.reduce(self.args, b, (b1, x2) => {
        b1 = reduceExprRec(x2, b1, f)
        return b1
      })
      break
    case 'Let':
      b = f(b, self.ann)
      b = reduceExprRec(self.value, b, f)
      b = reduceExprRec(self.body, b, f)
      break
  }
  return b
}

/** (a2) As (a), with the array field reduced by an inlined for-loop instead of the array instance. */
export function reduceExprRecInline<Ann, B>(self: Expr<Ann>, b: B, f: (b: B, a: Ann) => B): B {
  switch (self.type) {
    case 'Lit':
      b = f(b, self.ann)
      break
    case 'Var':
      b = f(b, self.ann)
      break
    case 'Neg':
      b = f(b, self.ann)
      b = reduceExprRecInline(self.arg, b, f)
      break
    case 'Add': {
      b = f(b, self.ann)
      const args = self.args
      for (let i = 0; i < args.length; i++) b = reduceExprRecInline(args[i], b, f)
      break
    }
    case 'Let':
      b = f(b, self.ann)
      b = reduceExprRecInline(self.value, b, f)
      b = reduceExprRecInline(self.body, b, f)
      break
  }
  return b
}

/** (b) Explicit stack of pending nodes; children are pushed right to left so they pop left to right. */
export function reduceExprStack<Ann, B>(root: Expr<Ann>, b: B, f: (b: B, a: Ann) => B): B {
  const stack: Array<Expr<Ann>> = [root]
  while (stack.length > 0) {
    const node = stack.pop() as Expr<Ann>
    b = f(b, node.ann)
    switch (node.type) {
      case 'Neg':
        stack.push(node.arg)
        break
      case 'Add': {
        const args = node.args
        for (let i = args.length - 1; i >= 0; i--) stack.push(args[i])
        break
      }
      case 'Let':
        stack.push(node.body)
        stack.push(node.value)
        break
    }
  }
  return b
}

function reduceExprK<Ann, B, T>(self: Expr<Ann>, b: B, f: (b: B, a: Ann) => B, k: (b: B) => Bounce<T>): Bounce<T> {
  switch (self.type) {
    case 'Lit':
      return k(f(b, self.ann))
    case 'Var':
      return k(f(b, self.ann))
    case 'Neg': {
      const b1 = f(b, self.ann)
      return () => reduceExprK(self.arg, b1, f, k)
    }
    case 'Add': {
      const args = self.args
      const step = (i: number, acc: B): Bounce<T> =>
        i === args.length ? k(acc) : () => reduceExprK(args[i], acc, f, r => () => step(i + 1, r))
      return step(0, f(b, self.ann))
    }
    case 'Let': {
      const b1 = f(b, self.ann)
      return () => reduceExprK(self.value, b1, f, b2 => () => reduceExprK(self.body, b2, f, k))
    }
  }
}

/** (c) Trampolined CPS. */
export function reduceExprTramp<Ann, B>(self: Expr<Ann>, b: B, f: (b: B, a: Ann) => B): B {
  return run(reduceExprK(self, b, f, done<B>))
}

// ---------------------------------------------------------------------------------------------------------------------
// Expr: traverse

/** (a) Copy of `traverseExpr` in example/Expr.derived.ts. */
export function traverseExprRec<F extends TypeLambda>(F: Applicative<F>) {
  return function go<Ann, B, R, O, E>(self: Expr<Ann>, f: (a: Ann) => Kind<F, R, O, E, B>): Kind<F, R, O, E, Expr<B>> {
    switch (self.type) {
      case 'Lit':
        return F.map(f(self.ann), (v1): Expr<B> => ({ ...self, ann: v1 }))
      case 'Var':
        return F.map(f(self.ann), (v2): Expr<B> => ({ ...self, ann: v2 }))
      case 'Neg':
        return F.map(F.product(f(self.ann), go(self.arg, f)), ([v3, v4]): Expr<B> => ({ ...self, ann: v3, arg: v4 }))
      case 'Add':
        return F.map(
          F.product(
            f(self.ann),
            ReadonlyArrayTraversable.traverse(F)(self.args, x6 => go(x6, f))
          ),
          ([v5, v7]): Expr<B> => ({ ...self, ann: v5, args: v7 })
        )
      case 'Let':
        return F.map(
          F.product(F.product(f(self.ann), go(self.value, f)), go(self.body, f)),
          ([[v8, v9], v10]): Expr<B> => ({ ...self, ann: v8, value: v9, body: v10 })
        )
    }
  }
}

/**
 * (b) Explicit stack. Builds the same F expression as (a), including the snoc-list accumulation for the array field,
 * with the same order of calls to `f`. As with the List version, only the construction is made iterative.
 */
export function traverseExprStack<F extends TypeLambda>(F: Applicative<F>) {
  return <Ann, B, R, O, E>(root: Expr<Ann>, f: (a: Ann) => Kind<F, R, O, E, B>): Kind<F, R, O, E, Expr<B>> => {
    const stack: Array<Frame> = []
    let cur: Expr<Ann> = root
    let ret: Any
    for (;;) {
      descend: for (;;) {
        const node = cur
        switch (node.type) {
          case 'Lit':
          case 'Var':
            ret = F.map(f(node.ann), (v): Expr<B> => ({ ...node, ann: v }))
            break descend
          case 'Neg':
            stack.push({ node, ann: f(node.ann), idx: 0, acc: undefined })
            cur = node.arg
            continue
          case 'Add': {
            const fa = f(node.ann)
            const acc = F.of<Snoc<Expr<B>>, R, O, E>(null)
            if (node.args.length === 0) {
              ret = F.map(F.product(fa, F.map(acc, snocToArray)), ([v, args]): Expr<B> => ({ ...node, ann: v, args }))
              break descend
            }
            stack.push({ node, ann: fa, idx: 0, acc })
            cur = node.args[0]
            continue
          }
          case 'Let':
            stack.push({ node, ann: f(node.ann), idx: 0, acc: undefined })
            cur = node.value
            continue
        }
      }
      ascend: for (;;) {
        if (stack.length === 0) return ret
        const fr = stack[stack.length - 1]
        const node = fr.node as Expr<Ann>
        switch (node.type) {
          case 'Neg':
            stack.pop()
            ret = F.map(F.product(fr.ann, ret), ([v, arg]: Any): Expr<B> => ({ ...node, ann: v, arg }))
            continue
          case 'Add':
            fr.acc = F.map(F.product(fr.acc, ret), (pair: Any): Snoc<Expr<B>> => pair)
            if (++fr.idx < node.args.length) {
              cur = node.args[fr.idx]
              break ascend
            }
            stack.pop()
            ret = F.map(
              F.product(fr.ann, F.map(fr.acc, snocToArray as (snoc: Any) => Any)),
              ([v, args]: Any): Expr<B> => ({ ...node, ann: v, args })
            )
            continue
          case 'Let':
            if (fr.idx === 0) {
              fr.acc = F.product(fr.ann, ret)
              fr.idx = 1
              cur = node.body
              break ascend
            }
            stack.pop()
            ret = F.map(
              F.product(fr.acc, ret),
              ([[v, value], body]: Any): Expr<B> => ({ ...node, ann: v, value, body })
            )
            continue
          default:
            throw new Error('unreachable')
        }
      }
    }
  }
}

/** (c) Trampolined CPS. Same F expression as (a). */
export function traverseExprTramp<F extends TypeLambda>(F: Applicative<F>) {
  function go<Ann, B, R, O, E, T>(
    self: Expr<Ann>,
    f: (a: Ann) => Kind<F, R, O, E, B>,
    k: (r: Kind<F, R, O, E, Expr<B>>) => Bounce<T>
  ): Bounce<T> {
    switch (self.type) {
      case 'Lit':
        return k(F.map(f(self.ann), (v1): Expr<B> => ({ ...self, ann: v1 })))
      case 'Var':
        return k(F.map(f(self.ann), (v2): Expr<B> => ({ ...self, ann: v2 })))
      case 'Neg': {
        const fa = f(self.ann)
        return () =>
          go(self.arg, f, r => () => k(F.map(F.product(fa, r), ([v3, v4]): Expr<B> => ({ ...self, ann: v3, arg: v4 }))))
      }
      case 'Add': {
        const fa = f(self.ann)
        const args = self.args
        const step = (i: number, acc: Kind<F, R, O, E, Snoc<Expr<B>>>): Bounce<T> =>
          i === args.length
            ? k(F.map(F.product(fa, F.map(acc, snocToArray)), ([v5, v7]): Expr<B> => ({ ...self, ann: v5, args: v7 })))
            : () =>
                go(
                  args[i],
                  f,
                  r => () =>
                    step(
                      i + 1,
                      F.map(F.product(acc, r), (pair): Snoc<Expr<B>> => pair)
                    )
                )
        return step(0, F.of<Snoc<Expr<B>>, R, O, E>(null))
      }
      case 'Let': {
        const fa = f(self.ann)
        return () =>
          go(self.value, f, rv => {
            // (a) builds this inner product before it descends into the body.
            const pair = F.product(fa, rv)
            return () =>
              go(
                self.body,
                f,
                rb => () =>
                  k(
                    F.map(
                      F.product(pair, rb),
                      ([[v8, v9], v10]): Expr<B> => ({ ...self, ann: v8, value: v9, body: v10 })
                    )
                  )
              )
          })
      }
    }
  }
  return <Ann, B, R, O, E>(self: Expr<Ann>, f: (a: Ann) => Kind<F, R, O, E, B>): Kind<F, R, O, E, Expr<B>> =>
    run(go(self, f, done<Kind<F, R, O, E, Expr<B>>>))
}

// ---------------------------------------------------------------------------------------------------------------------
// (d) Mapping one array: the instance versus inlined loops

/** What the generated code calls today: the `dual`-wrapped instance, whose body is `self.map(a => f(a))`. */
export function arrayMapInstance<A, B>(self: ReadonlyArray<A>, f: (a: A) => B): ReadonlyArray<B> {
  return ReadonlyArrayCovariant.map(self, f)
}

/** `Array.prototype.map` with the extra arrow, without the `dual` wrapper. */
export function arrayMapNative<A, B>(self: ReadonlyArray<A>, f: (a: A) => B): ReadonlyArray<B> {
  return self.map(a => f(a))
}

/** for-loop that pushes onto an empty array. */
export function arrayMapLoopPush<A, B>(self: ReadonlyArray<A>, f: (a: A) => B): ReadonlyArray<B> {
  const out: Array<B> = []
  for (let i = 0; i < self.length; i++) out.push(f(self[i]))
  return out
}

/** for-loop that writes into a preallocated array. */
export function arrayMapLoopPrealloc<A, B>(self: ReadonlyArray<A>, f: (a: A) => B): ReadonlyArray<B> {
  const out: Array<B> = new Array(self.length)
  for (let i = 0; i < self.length; i++) out[i] = f(self[i])
  return out
}
