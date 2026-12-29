import type { TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import type { Corecursive } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { type Covariant, make as makeCovariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import type { Recursive } from '@markandrus/effect-derive-runtime/typeclass/Recursive'

// Hand-written sample types and instances, independent of the code generator.

export type List<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: List<A> }

export type ListF<A, X> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: X }

export interface ListFTypeLambda extends TypeLambda {
  readonly type: ListF<this['Out1'], this['Target']>
}

export const ListFCovariant: Covariant<ListFTypeLambda> = makeCovariant<ListFTypeLambda>((self, f) =>
  self.type === 'Nil' ? self : { type: 'Cons', head: self.head, tail: f(self.tail) }
)

export const ListRecursive = <A>(): Recursive<List<A>, ListFTypeLambda, never, never, A> => ({
  F: ListFCovariant,
  project: list => list
})

export const ListCorecursive = <A>(): Corecursive<List<A>, ListFTypeLambda, never, never, A> => ({
  F: ListFCovariant,
  embed: listF => listF
})

export const fromArray = <A>(as: ReadonlyArray<A>): List<A> =>
  as.reduceRight<List<A>>((tail, head) => ({ type: 'Cons', head, tail }), { type: 'Nil' })

export type Tree<A> = { type: 'Leaf' } | { type: 'Node'; left: Tree<A>; value: A; right: Tree<A> }

export type TreeF<A, X> = { type: 'Leaf' } | { type: 'Node'; left: X; value: A; right: X }

export interface TreeFTypeLambda extends TypeLambda {
  readonly type: TreeF<this['Out1'], this['Target']>
}

export const TreeFCovariant: Covariant<TreeFTypeLambda> = makeCovariant<TreeFTypeLambda>((self, f) =>
  self.type === 'Leaf' ? self : { type: 'Node', left: f(self.left), value: self.value, right: f(self.right) }
)

export const TreeRecursive = <A>(): Recursive<Tree<A>, TreeFTypeLambda, never, never, A> => ({
  F: TreeFCovariant,
  project: tree => tree
})

export const TreeCorecursive = <A>(): Corecursive<Tree<A>, TreeFTypeLambda, never, never, A> => ({
  F: TreeFCovariant,
  embed: treeF => treeF
})
