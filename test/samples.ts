import type { TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import type { Corecursive } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import type { CorecursiveFamily } from '@markandrus/effect-derive-runtime/typeclass/CorecursiveFamily'
import { type Covariant, make as makeCovariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import { make as makeCovariantFamily } from '@markandrus/effect-derive-runtime/typeclass/CovariantFamily'
import type { Recursive } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import type { RecursiveFamily } from '@markandrus/effect-derive-runtime/typeclass/RecursiveFamily'

// A type and a family with instances written by hand, so that the runtime is tested without the generator.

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

/** A tree with any number of children, which are a list of trees: two sorts that refer to each other. */
export type Tree = { label: number; children: Forest }
export type Forest = { type: 'Nil' } | { type: 'Cons'; head: Tree; tail: Forest }

export type Rose = { Tree: Tree; Forest: Forest }

export type RoseSorts = { Tree: unknown; Forest: unknown }

export type TreeF<R extends RoseSorts> = { label: number; children: R['Forest'] }
export type ForestF<R extends RoseSorts> = { type: 'Nil' } | { type: 'Cons'; head: R['Tree']; tail: R['Forest'] }

export interface RoseF<R extends RoseSorts> {
  Tree: TreeF<R>
  Forest: ForestF<R>
}

export interface RoseFTypeLambda extends TypeLambda {
  readonly type: RoseF<this['Target'] & RoseSorts>
}

type Functions<A extends RoseSorts, B extends RoseSorts> = { [K in keyof B & keyof RoseSorts]: (a: A[K]) => B[K] }

export const RoseFCovariant = makeCovariantFamily<RoseFTypeLambda, keyof RoseSorts>({
  Tree: <A extends RoseSorts, B extends RoseSorts>(self: TreeF<A>, f: Functions<A, B>): TreeF<B> => ({
    label: self.label,
    children: f.Forest(self.children)
  }),
  Forest: <A extends RoseSorts, B extends RoseSorts>(self: ForestF<A>, f: Functions<A, B>): ForestF<B> =>
    self.type === 'Nil' ? self : { type: 'Cons', head: f.Tree(self.head), tail: f.Forest(self.tail) }
})

export const RoseRecursive: RecursiveFamily<Rose, RoseFTypeLambda> = {
  F: RoseFCovariant,
  project: { Tree: t => t, Forest: t => t }
}

export const RoseCorecursive: CorecursiveFamily<Rose, RoseFTypeLambda> = {
  F: RoseFCovariant,
  embed: { Tree: t => t, Forest: t => t }
}

export const tree = (label: number, ...children: ReadonlyArray<Tree>): Tree => ({ label, children: forest(children) })

export const forest = (trees: ReadonlyArray<Tree>): Forest =>
  trees.reduceRight<Forest>((tail, head) => ({ type: 'Cons', head, tail }), { type: 'Nil' })
