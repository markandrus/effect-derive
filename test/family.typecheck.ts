// This file checks the types of what a family generates for code that is generic in the sort: the records of functions
// by sort, the type `QueriesLayer`, and the identity records.
//
// The file is never run. It passes when it compiles, with `pnpm typecheck`. No declaration in it has a cast.

import type { Opaque } from '@markandrus/effect-derive-runtime/typeclass/CovariantFamily'
import { hylo, mpara } from '@markandrus/effect-derive-runtime/typeclass/RecursiveFamily'
import { mcataExpr } from '../example/Expr.derived.ts'
import {
  cataQueries,
  hyloQueries,
  identityQueriesF,
  identityQueriesFOverP,
  mparaQueries,
  type QueriesColF,
  QueriesFInstances,
  QueriesInstances,
  type QueriesLayer,
  type QueriesSorts
} from './fixtures/family.derived.ts'
import type { Phase, Queries } from './fixtures/family.ts'

type Sort = keyof QueriesSorts

/**
 * Maps one layer of any sort. The layer is a whole tree: `Queries<P>[K]` is a layer of the sort `K` whose children
 * are trees. `bimap[sort]` is called with a `sort` whose type is the type parameter `K`.
 */
export function mapLayer<P extends Phase, P1 extends Phase, K extends Sort>(
  sort: K,
  tree: Queries<P>[K],
  properties: { [J in keyof Phase]: (a: P[J]) => P1[J] },
  children: { [J in Sort]: (a: Queries<P>[J]) => Queries<P1>[J] }
): Queries<P1>[K] {
  return QueriesFInstances.Bicovariant.bimap[sort]<P, Queries<P>, P1, Queries<P1>>(tree, properties, children)
}

/** The same for each of the other records. */
export function foldLayer<P extends Phase, K extends Sort>(sort: K, layer: QueriesLayer<P, Counts, K>): number {
  const add = (n: number, m: number): number => n + m
  const sum = { Col: add, Query: add, Limit: add }
  const children = QueriesFInstances.Foldable.reduce[sort]<P, Counts, number>(layer, 0, sum)
  const both = QueriesFInstances.Bifoldable.bireduce[sort]<P, Counts, number>(layer, 0, { Column: n => n + 1 }, sum)
  return children + both
}

/** `QueriesLayer` at the name of a sort is the base functor of that sort, in both directions. */
export const toLayer = <P extends Phase, R extends QueriesSorts>(layer: QueriesColF<P, R>): QueriesLayer<P, R, 'Col'> =>
  layer
export const fromLayer = <P extends Phase, R extends QueriesSorts>(
  layer: QueriesLayer<P, R, 'Col'>
): QueriesColF<P, R> => layer

type Counts = { Col: number; Query: number; Limit: number }

/** Each algebra of a fold calls one function of the sort and the layer. */
export const countColumns = <P extends Phase>(): { [K in Sort]: (tree: Queries<P>[K]) => number } =>
  cataQueries<P, Counts>({
    Col: layer => foldLayer('Col', layer),
    Query: layer => foldLayer('Query', layer),
    Limit: layer => foldLayer('Limit', layer)
  })

/** The identity records are what `bimap` takes, for any `P` and any carriers. */
export const unchanged = <P extends Phase, R extends QueriesSorts>(
  layer: QueriesLayer<P, R, 'Query'>
): QueriesLayer<P, R, 'Query'> =>
  QueriesFInstances.Bicovariant.bimap.Query<P, R, P, R>(layer, identityQueriesFOverP<P>(), identityQueriesF<R>())

/** A function for one key is spread over the identity record. */
export const renamed = <P extends Phase>(
  layer: QueriesLayer<P, Queries<P>, 'Query'>,
  rename: (column: P['Column']) => P['Column']
): Queries<P>['Query'] =>
  QueriesFInstances.Bicovariant.bimap.Query<P, Queries<P>, P, Queries<P>>(
    layer,
    { ...identityQueriesFOverP<P>(), Column: rename },
    identityQueriesF<Queries<P>>()
  )

/**
 * `hylo` for a family with a type parameter. The generated function takes the type parameter first. The runtime's
 * function takes it as the `E` of the functor.
 */
export const refold = <P extends Phase>(
  algs: { [K in Sort]: (layer: QueriesLayer<P, Counts, K>) => number },
  coalgs: { [K in Sort]: (seed: string) => QueriesLayer<P, Seeds, K> }
): Array<{ [K in Sort]: (seed: string) => number }> => [
  hyloQueries<P, Seeds, Counts>(algs, coalgs),
  hylo(QueriesFInstances.Covariant)<Seeds, Counts, never, never, P>(algs, coalgs)
]

type Seeds = { Col: string; Query: string; Limit: string }

/**
 * An algebra of a Mendler-style fold does not know the type of a child. It can pass a child to `recur`. It cannot look
 * into a child, and it cannot pass a node that it builds to `recur`. It folds such a node with the finished fold.
 */
export const columns = <P extends Phase>(): { [K in Sort]: (tree: Queries<P>[K]) => number } => {
  const fold: { [K in Sort]: (tree: Queries<P>[K]) => number } = mparaQueries<P, Counts>((recur, original) => ({
    Col: layer => {
      if (layer.type !== 'Sub') return 1
      // @ts-expect-error The type of a child is a type parameter of the algebras, which has no properties.
      layer.query.from
      const built = { ...original.Query(layer.query), exprs: [] }
      // @ts-expect-error `recur` takes a child of the layer, and a node that is built here is not one.
      recur.Query(built)
      // @ts-expect-error A number is not a child.
      recur.Query(3)
      // @ts-expect-error A child of one sort is not a child of another.
      recur.Col(layer.query)
      return recur.Query(layer.query) + fold.Query(built)
    },
    Query: layer => layer.exprs.reduce((sum: number, expr) => sum + recur.Col(expr), 0),
    Limit: () => 0
  }))
  return fold
}

/**
 * The same holds for the scheme of the runtime, whose algebras declare the same type parameter.
 */
export const columnsGeneric = <P extends Phase>(): { [K in Sort]: (tree: Queries<P>[K]) => number } =>
  mpara(QueriesInstances.Recursive<P>())<Counts>((recur, original) => ({
    Col: layer => {
      if (layer.type !== 'Sub') return 1
      // @ts-expect-error The type of a child is hidden, and has no properties.
      layer.query.from
      const built = { ...original.Query(layer.query), exprs: [] }
      // @ts-expect-error `recur` takes a child of the layer, and a node that is built here is not one.
      recur.Query(built)
      // @ts-expect-error A number is not a child.
      recur.Query(3)
      // @ts-expect-error A child of one sort is not a child of another.
      recur.Col(layer.query)
      return recur.Query(layer.query)
    },
    Query: layer => layer.exprs.reduce((sum: number, expr) => sum + recur.Col(expr), 0),
    Limit: () => 0
  }))

/**
 * Algebras that are declared apart from the call. Their function declares the type parameter that the schemes
 * declare: the record of the types of the children, with the constraint `Opaque`, which hides them here too. A
 * function with a type parameter for each sort is accepted as well. Each scheme accepts both.
 */
type Children<Y extends Opaque<Sort, Y>> = { [K in Sort]: (child: Y[K]) => number }
type Originals<P extends Phase, Y extends Opaque<Sort, Y>> = { [K in Sort]: (child: Y[K]) => Queries<P>[K] }
type Each<YCol, YQuery, YLimit> = { Col: YCol; Query: YQuery; Limit: YLimit }
export const declared = <P extends Phase>(): Array<{ [K in Sort]: (tree: Queries<P>[K]) => number }> => {
  const bySort = <YCol, YQuery, YLimit>(
    recur: Children<Each<YCol, YQuery, YLimit>>,
    _original: Originals<P, Each<YCol, YQuery, YLimit>>
  ) => ({
    Col: (layer: QueriesLayer<P, Each<YCol, YQuery, YLimit>, 'Col'>): number =>
      layer.type === 'Sub' ? recur.Query(layer.query) : 1,
    Query: (): number => 0,
    Limit: (): number => 0
  })
  const byRecord = <Y extends Opaque<Sort, Y>>(recur: Children<Y>, original: Originals<P, Y>) => ({
    Col: (layer: QueriesLayer<P, Y, 'Col'>): number => {
      if (layer.type !== 'Sub') return 1
      // @ts-expect-error `recur` takes a child of the layer, and a node that is built here is not one.
      recur.Query({ ...original.Query(layer.query), exprs: [] })
      return recur.Query(layer.query)
    },
    Query: (): number => 0,
    Limit: (): number => 0
  })
  const generic = mpara(QueriesInstances.Recursive<P>())
  return [
    mparaQueries<P, Counts>(bySort),
    mparaQueries<P, Counts>(byRecord),
    generic<Counts>(bySort),
    generic<Counts>(byRecord)
  ]
}

/** The same holds for a single type. */
export const literals = (expr: Parameters<typeof mcataExpr<unknown, number>>[0]): number =>
  mcataExpr<unknown, number>(expr, recur => layer => {
    if (layer.type !== 'Neg') return 1
    // @ts-expect-error The type of a child is a type parameter of the algebra, which has no properties.
    layer.arg.type
    // @ts-expect-error `recur` takes a child of the layer, and a node that is built here is not one.
    recur({ type: 'Lit', ann: undefined, value: 1 })
    // @ts-expect-error A number is not a child.
    recur(3)
    return recur(layer.arg)
  })
