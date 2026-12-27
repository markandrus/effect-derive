import * as assert from 'node:assert'
import { describe, test } from 'node:test'
import {
  ReadonlyArrayCovariant,
  ReadonlyArrayFoldable,
  ReadonlyArrayTraversable
} from '@markandrus/effect-derive-runtime/instances/Array'
import {
  OptionApplicative,
  OptionCovariant,
  OptionFoldable,
  OptionTraversable
} from '@markandrus/effect-derive-runtime/instances/Option'
import { RecordCovariant, RecordFoldable, RecordTraversable } from '@markandrus/effect-derive-runtime/instances/Record'
import { anaM } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { toArray } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import * as Option from 'effect/Option'
import * as fc from 'fast-check'
import { Box, type Crate } from '../../example/Box.ts'
import type { Complex, Labelled, Reader } from '../../example/Complex.ts'
import type { EvenF } from '../../example/EvenOdd.derived.ts'
import type { Even, Odd } from '../../example/EvenOdd.ts'
import type { ExprF } from '../../example/Expr.derived.ts'
import type { Expr } from '../../example/Expr.ts'
import type { Field } from '../../example/Field.ts'
import type { TreeF } from '../../example/Forest.derived.ts'
import type { Tree } from '../../example/Forest.ts'
import type { JsonF } from '../../example/Json.derived.ts'
import type { Nested } from '../../example/Json.ts'
import type { ListF } from '../../example/List.derived.ts'
import type { List } from '../../example/List.ts'
import type { Located } from '../../example/Located.ts'
import type { NonEmptyArray } from '../../example/NonEmptyArray.ts'
import type { NonEmptyList } from '../../example/NonEmptyList.ts'
import type { PeanoF } from '../../example/Peano.derived.ts'
import type { PerfectTree } from '../../example/PerfectTree.ts'
import type { Ping } from '../../example/Ping.ts'
import type { Pong } from '../../example/Pong.ts'
import type { RoseTreeF } from '../../example/RoseTree.derived.ts'
import type { RoseTree } from '../../example/RoseTree.ts'
import type { TermF, TermF_Stmt } from '../../example/Stmt.derived.ts'
import type { LazyList, Stream } from '../../example/Stream.ts'
import type { These } from '../../example/These.ts'
import type { ChainF } from '../../example/Wrapped.derived.ts'
import type { Chain } from '../../example/Wrapped.ts'
import type { PagesF } from '../../example/Xor.derived.ts'
import type { Fetched, Pages, Remote } from '../../example/Xor.ts'
import type { Zipper } from '../../example/Zipper.ts'
import { checkBaseFunctorLaws, checkLawsOn, checkRecursionLaws } from '../laws.ts'
import { ArbitraryMonad } from '../typeclass/arbitrary.ts'
import * as derived from './derived.ts'

const {
  ChainFInstances,
  ChainInstances,
  ComplexInstances,
  CrateInstances,
  EvenFInstances,
  EvenInstances,
  ExprFInstances,
  ExprInstances,
  FetchedInstances,
  FieldInstances,
  JsonFInstances,
  LabelledInstances,
  LazyListInstances,
  ListFInstances,
  ListInstances,
  LocatedInstances,
  NestedInstances,
  NonEmptyArrayInstances,
  NonEmptyListInstances,
  OddInstances,
  PagesFInstances,
  PagesInstances,
  PeanoFInstances,
  PerfectTreeInstances,
  PingInstances,
  PongInstances,
  ReaderInstances,
  RemoteInstances,
  RoseTreeFInstances,
  RoseTreeInstances,
  StreamInstances,
  TermFInstances,
  TheseInstances,
  TheseLeftInstances,
  TreeFInstances,
  TreeInstances,
  ZipperInstances
} = derived

// The laws of test/laws.ts on generated values, with generated functions; 100 runs each, fast-check's default.
//
// Sizes are kept small: node's deepStrictEqual and the derived functions both recurse on the call stack.

const int = fc.integer()
const ints = fc.array(int, { maxLength: 4 })
// Written out because Effect 3 and Effect 4 name the conversion from null differently.
const option = <A>(arb: fc.Arbitrary<A>): fc.Arbitrary<Option.Option<A>> =>
  fc.option(arb).map(a => (a === null ? Option.none() : Option.some(a)))
const word = fc.string({ maxLength: 3 })

/**
 * A record with the usual prototype. One of fast-check's own may have none, and the derived functions rebuild objects
 * with a spread, which gives a plain object: see the last test in this file.
 */
const record = <T>(model: { [K in keyof T]: fc.Arbitrary<T[K]> }): fc.Arbitrary<T> =>
  fc.record<T>(model, { noNullPrototype: true }) as fc.Arbitrary<T>

/** Add a property that is sometimes absent. */
const withOptional = <T, K extends string, V>(
  arbitrary: fc.Arbitrary<T>,
  key: K,
  value: fc.Arbitrary<V>
): fc.Arbitrary<T & { [P in K]?: V }> =>
  fc
    .tuple(arbitrary, fc.option(value, { nil: undefined }))
    .map(([object, v]) => (v === undefined ? object : { ...object, [key]: v }) as T & { [P in K]?: V })

/** Generate a seed for an unfold, then the structure: `anaM` in the Arbitrary monad does the recursion. */
const unfolded = <T>(unfold: (size: number) => fc.Arbitrary<T>, max: number): fc.Arbitrary<T> =>
  fc.nat({ max }).chain(unfold)

// Recursive types, unfolded with anaM from a size -------------------------------------------------------------------

/** The seed is the length. */
const list: fc.Arbitrary<List<number>> = unfolded(
  anaM(
    ListInstances.Corecursive<number>(),
    ListFInstances.Traversable,
    ArbitraryMonad
  )((size: number) =>
    size === 0
      ? fc.constant<ListF<number, number>>({ type: 'Nil' })
      : int.map((head): ListF<number, number> => ({ type: 'Cons', head, tail: size - 1 }))
  ),
  12
)

/** The seed is the number of nodes, which a node splits among its children. */
const roseTree: fc.Arbitrary<RoseTree<number>> = unfolded(
  anaM(
    RoseTreeInstances.Corecursive<number>(),
    RoseTreeFInstances.Traversable,
    ArbitraryMonad
  )((size: number) =>
    fc
      .tuple(int, fc.array(fc.nat({ max: size }), { maxLength: 3 }))
      .map(([rootLabel, sizes]): RoseTreeF<number, number> => {
        // Each child gets at most what is left, so the tree has at most `size` nodes below this one.
        let left = size
        const subForest = sizes.flatMap(n => {
          const child = Math.min(n, left - 1)
          if (child < 0) return []
          left -= child + 1
          return [child]
        })
        return { rootLabel, subForest }
      })
  ),
  12
)

/** The seed is the depth that is left. */
const expr: fc.Arbitrary<Expr<number>> = unfolded(
  anaM(
    ExprInstances.Corecursive<number>(),
    ExprFInstances.Traversable,
    ArbitraryMonad
  )((depth: number) => {
    const leaves = [
      record({ type: fc.constant('Lit' as const), ann: int, value: int }),
      record({ type: fc.constant('Var' as const), ann: int, name: word })
    ]
    const below = depth - 1
    const nodes = [
      record({ type: fc.constant('Neg' as const), ann: int, arg: fc.constant(below) }),
      record({
        type: fc.constant('Add' as const),
        ann: int,
        args: fc.array(fc.constant(below), { maxLength: 3 })
      }),
      record({
        type: fc.constant('Let' as const),
        ann: int,
        name: word,
        value: fc.constant(below),
        body: fc.constant(below)
      })
    ]
    return fc.oneof<Array<fc.Arbitrary<ExprF<number, number>>>>(...leaves, ...(depth === 0 ? [] : nodes))
  }),
  4
)

/** The seed is half the length: one layer of the base functor is an Even with the Odd inside it. */
const even: fc.Arbitrary<Even<number>> = unfolded(
  anaM(
    EvenInstances.Corecursive<number>(),
    EvenFInstances.Traversable,
    ArbitraryMonad
  )((size: number) =>
    size === 0
      ? fc.constant<EvenF<number, number>>({ type: 'Zero' })
      : fc.tuple(int, int).map(
          ([head, next]): EvenF<number, number> => ({
            type: 'SuccEven',
            head,
            tail: { type: 'SuccOdd', head: next, tail: size - 1 }
          })
        )
  ),
  6
)

/** The seed is the depth that is left. A Chain is in a generic type, in the values of a Record and in an Option. */
const chain: fc.Arbitrary<Chain<number>> = unfolded(
  anaM(
    ChainInstances.Corecursive<number>(),
    ChainFInstances.Traversable,
    ArbitraryMonad
  )((depth: number) => {
    const below = depth - 1
    const more = depth > 0
    return fc.tuple(int, word, fc.boolean(), fc.array(word, { maxLength: more ? 2 : 0 }), fc.boolean()).map(
      ([value, note, full, names, some]): ChainF<number, number> => ({
        value,
        next: more && full ? { type: 'Full', item: below, note } : { type: 'Empty' },
        named: Object.fromEntries(names.map(name => [name, below])),
        other: more && some ? Option.some(below) : Option.none()
      })
    )
  }),
  3
)

/** The seed is the depth that is left. The children are in the List that List.ts declares. */
const tree: fc.Arbitrary<Tree<number>> = unfolded(
  anaM(
    TreeInstances.Corecursive<number>(),
    TreeFInstances.Traversable,
    ArbitraryMonad
  )((depth: number) =>
    fc.tuple(int, fc.nat({ max: depth === 0 ? 0 : 3 })).map(
      ([label, width]): TreeF<number, number> => ({
        label,
        children: Array.from({ length: width }).reduce<TreeF<number, number>['children']>(
          tail => ({ type: 'Cons', head: depth - 1, tail }),
          { type: 'Nil' }
        )
      })
    )
  ),
  3
)

// The rest, with fast-check's own combinators -----------------------------------------------------------------------

/** A Ping, then a Pong, and so on: the two types are in two files. */
const ping: fc.Arbitrary<Ping<number>> = fc.tuple(int, ints).map(([first, rest]) => {
  const turns = rest.reduceRight<Ping<number> | Pong<number> | null>(
    (next, value, i) =>
      i % 2 === 0
        ? { type: 'Pong', value, next: next as Ping<number> | null }
        : { type: 'Ping', value, next: next as Pong<number> | null },
    null
  )
  return { type: 'Ping', value: first, next: turns as Pong<number> | null }
})

const odd: fc.Arbitrary<Odd<number>> = record({ type: fc.constant('SuccOdd' as const), head: int, tail: even })

const zipper: fc.Arbitrary<Zipper<number>> = record({ before: list, focus: int, after: list })

const these: fc.Arbitrary<These<number, number>> = fc.oneof(
  record({ type: fc.constant('This' as const), a: int }),
  record({ type: fc.constant('That' as const), b: int }),
  record({ type: fc.constant('Both' as const), a: int, b: int })
)

const nonEmptyList: fc.Arbitrary<NonEmptyList<number>> = fc.tuple(int, ints).map(([last, init]) =>
  init.reduceRight<NonEmptyList<number>>((tail, head) => ({ type: 'NonEmptyList', head, tail: Option.some(tail) }), {
    type: 'NonEmptyList',
    head: last,
    tail: Option.none()
  })
)

/** A tree of the given depth holds one value of type A nested in that many levels of pairs. */
const perfectTree = <A>(value: fc.Arbitrary<A>, depth: number): fc.Arbitrary<PerfectTree<A>> =>
  depth === 0
    ? value.map((value): PerfectTree<A> => ({ type: 'Leaf', value }))
    : perfectTree(fc.tuple(value, value), depth - 1).map((next): PerfectTree<A> => ({ type: 'Succ', next }))

const nested: fc.Arbitrary<Nested<number>> = fc.letrec<{ nested: Nested<number> }>(tie => ({
  nested: fc.oneof({ maxDepth: 3 }, fc.constant(null), record({ leaf: int }), fc.array(tie('nested'), { maxLength: 3 }))
})).nested

const lazyList: fc.Arbitrary<LazyList<number>> = ints.map(function fromArray(as, i = 0): LazyList<number> {
  return i === as.length ? { type: 'Nil' } : { type: 'Cons', head: as[i], tail: () => fromArray(as, i + 1) }
})

/** An infinite stream that repeats the given elements. */
const stream: fc.Arbitrary<Stream<number>> = fc.array(int, { minLength: 1, maxLength: 4 }).map(function cycle(
  as,
  i = 0
): Stream<number> {
  return { head: as[i % as.length], tail: () => cycle(as, i + 1) }
})

const labelled: fc.Arbitrary<Labelled<number>> = record({ label: word, value: int })

const crate: fc.Arbitrary<Crate<number>> = record({
  boxes: fc.array(
    int.map(n => new Box(n)),
    { maxLength: 3 }
  ),
  spare: fc.option(int.map(n => new Box(n)))
})

const dictionary = fc.dictionary(word, int, { maxKeys: 3, noNullPrototype: true })

const nonEmptyArray: fc.Arbitrary<NonEmptyArray<number>> = fc
  .tuple(int, ints)
  .map(([first, rest]): NonEmptyArray<number> => [first, ...rest])

const located: fc.Arbitrary<Located<number>> = fc.letrec<{ located: Located<number> }>(tie => ({
  located: record({
    from: int,
    to: int,
    value: int,
    children: fc.oneof({ maxDepth: 3 }, fc.constant([]), fc.array(tie('located'), { maxLength: 3 }))
  })
})).located

const field: fc.Arbitrary<Field<number>> = withOptional(
  record({ label: word, value: fc.option(int, { nil: undefined }), draft: fc.oneof(int, word) }),
  'initial',
  int
)

const complex: fc.Arbitrary<Complex<number>> = withOptional(
  record({
    plain: int,
    untouched: word,
    pair: fc.tuple(int, int),
    labelled: fc.tuple(word, int),
    nonEmpty: nonEmptyArray,
    variadic: fc
      .tuple(word, ints, int)
      .map(([first, middle, last]): [string, ...Array<number>, number] => [first, ...middle, last]),
    nullable: fc.option(ints),
    nested: record({ deep: record({ deeper: int }) }),
    list: ints,
    matrix: fc.array(ints, { maxLength: 3 }),
    dictionary,
    axes: record({ x: int, y: int }),
    index: dictionary,
    option: option(int),
    inline: fc.oneof(
      withOptional(record({ kind: fc.constant('one' as const), value: int }), 'fallback', ints),
      record({ kind: fc.constant('many' as const), values: ints }),
      record({ kind: fc.constant('none' as const) })
    ),
    maybeNested: fc.oneof(record({ inner: int }), fc.constant(null), fc.constant(undefined)),
    structural: fc.oneof(word, ints, record({ boxed: int })),
    intersection: record({ id: int, label: word, value: int, extra: int }),
    'quoted-name': int
  }),
  'optional',
  ints
)

describe('laws, on generated values', () => {
  test('List', () => checkLawsOn(ListInstances, list))
  test('RoseTree', () => checkLawsOn(RoseTreeInstances, roseTree))
  test('Expr', () => checkLawsOn(ExprInstances, expr))
  test('Even and Odd', async () => {
    await checkLawsOn(EvenInstances, even)
    await checkLawsOn(OddInstances, odd)
  })
  test('Zipper, through the instances that List.derived.ts exports', () => checkLawsOn(ZipperInstances, zipper))
  test('These, over each parameter', async () => {
    await checkLawsOn(TheseInstances, these)
    await checkLawsOn(TheseLeftInstances, these)
  })
  test('NonEmptyList', () => checkLawsOn(NonEmptyListInstances, nonEmptyList))
  test('Chain, which recurs through a generic type, a Record and an Option', () => checkLawsOn(ChainInstances, chain))
  test('Tree, which recurs through the List of another file', () => checkLawsOn(TreeInstances, tree))
  test('Ping and Pong, which recur through each other from two files', async () => {
    await checkLawsOn(PingInstances, ping)
    await checkLawsOn(
      PongInstances,
      record<Pong<number>>({ type: fc.constant('Pong' as const), value: int, next: fc.option(ping, { nil: null }) })
    )
  })
  test('PerfectTree', () => {
    return checkLawsOn(
      PerfectTreeInstances,
      fc.nat({ max: 3 }).chain(depth => perfectTree(int, depth))
    )
  })
  test('Nested', () => checkLawsOn(NestedInstances, nested))
  test('Labelled', () => checkLawsOn(LabelledInstances, labelled))
  test('Crate', () => checkLawsOn(CrateInstances, crate))
  test('Complex', () => checkLawsOn(ComplexInstances, complex))
  test('NonEmptyArray', () => checkLawsOn(NonEmptyArrayInstances, nonEmptyArray))
  test('Located', () => checkLawsOn(LocatedInstances, located))
  test('Fetched, Remote and Pages, which have no tag', async () => {
    const fetched: fc.Arbitrary<Fetched<number>> = fc.oneof(record({ data: int }), record({ error: word }))
    await checkLawsOn(FetchedInstances, fetched)
    // An `A` may be undefined, since it is not what tells the members apart.
    await checkLawsOn(FetchedInstances, fetched, undefined, fc.option(word, { nil: undefined }))
    const remote: fc.Arbitrary<Remote<number>> = fc.oneof(
      record({ rows: ints, total: int }),
      record({ error: word, stale: ints }),
      record({ pending: fc.constant(true as const) })
    )
    await checkLawsOn(RemoteInstances, remote)
    const pages: fc.Arbitrary<Pages<number>> = unfolded(
      anaM(
        PagesInstances.Corecursive<number>(),
        PagesFInstances.Traversable,
        ArbitraryMonad
      )((size: number) =>
        size === 0
          ? fc.constant<PagesF<number, number>>({ done: true })
          : ints.map((rows): PagesF<number, number> => ({ rows, rest: size - 1 }))
      ),
      4
    )
    await checkLawsOn(PagesInstances, pages)
  })
  test('Field, derived with --allow-unlawful, with functions that return neither undefined nor a string', () => {
    return checkLawsOn(FieldInstances, field, undefined, ints)
  })

  test('LazyList, compared after forcing it', () => {
    return checkLawsOn(LazyListInstances, lazyList, toArray(LazyListInstances.Foldable))
  })

  test('Stream, compared on its first elements', () => {
    const take = <A>(stream: Stream<A>): Array<A> => {
      const out: Array<A> = []
      for (let cur = stream; out.length < 6; cur = cur.tail()) out.push(cur.head)
      return out
    }
    // Without its Foldable, which the laws would fold to the end of.
    return checkLawsOn({ Covariant: StreamInstances.Covariant }, stream, take)
  })

  test('Reader, compared on what it returns for a few arguments', () => {
    const reader: fc.Arbitrary<Reader<unknown, number>> = fc.func(int).map(run => ({ run }))
    const view = <A>(reader: Reader<unknown, A>): Array<A> => ['', 'a', 'b'].map(r => reader.run(r))
    return checkLawsOn(ReaderInstances, reader, view)
  })

  describe('base functors, one layer at a time', () => {
    test('ListF', () => {
      const listF: fc.Arbitrary<ListF<string, number>> = fc.oneof(
        fc.constant<ListF<string, number>>({ type: 'Nil' }),
        record({ type: fc.constant('Cons' as const), head: word, tail: int })
      )
      return checkLawsOn(ListFInstances, listF)
    })

    test('PeanoF', () => {
      const peanoF: fc.Arbitrary<PeanoF<number>> = fc.oneof(
        fc.constant<PeanoF<number>>({ type: 'Z' }),
        record({ type: fc.constant('S' as const), succ: int })
      )
      return checkLawsOn(PeanoFInstances, peanoF)
    })

    test('RoseTreeF', () => {
      return checkLawsOn(RoseTreeFInstances, record({ rootLabel: word, subForest: ints }))
    })

    test('EvenF, which has a layer of Odd inside', () => {
      const evenF: fc.Arbitrary<EvenF<string, number>> = fc.oneof(
        fc.constant<EvenF<string, number>>({ type: 'Zero' }),
        record({
          type: fc.constant('SuccEven' as const),
          head: word,
          tail: record({ type: fc.constant('SuccOdd' as const), head: word, tail: int })
        })
      )
      return checkLawsOn(EvenFInstances, evenF)
    })

    test('JsonF, a union without a tag', () => {
      const jsonF: fc.Arbitrary<JsonF<number>> = fc.oneof(
        fc.constant(null),
        fc.boolean(),
        // A number at the top is a JSON number and not an `A`, so it must come back unchanged.
        int,
        word,
        ints,
        dictionary
      )
      return checkLawsOn(JsonFInstances, jsonF)
    })

    test('TermF, with statements inside', () => {
      const stmt: fc.Arbitrary<TermF_Stmt<number>> = fc.letrec<{ stmt: TermF_Stmt<number> }>(tie => ({
        stmt: fc.oneof(
          { maxDepth: 2 },
          record({ type: fc.constant('Let' as const), name: word, value: int }),
          // biome-ignore lint/suspicious/noThenProperty: `then` is a field of the example's `If` statement
          record({ type: fc.constant('If' as const), test: int, then: fc.array(tie('stmt'), { maxLength: 2 }) })
        )
      })).stmt
      const termF: fc.Arbitrary<TermF<number>> = fc.oneof(
        record({ type: fc.constant('Num' as const), value: int }),
        record({ type: fc.constant('Var' as const), name: word }),
        record({ type: fc.constant('Add' as const), left: int, right: int }),
        record({ type: fc.constant('Do' as const), body: fc.array(stmt, { maxLength: 3 }), result: int })
      )
      return checkLawsOn(TermFInstances, termF)
    })
  })

  describe('built-in instances', () => {
    test('ReadonlyArray', () => {
      return checkLawsOn(
        { Covariant: ReadonlyArrayCovariant, Foldable: ReadonlyArrayFoldable, Traversable: ReadonlyArrayTraversable },
        ints
      )
    })

    test('Record', () => {
      return checkLawsOn(
        { Covariant: RecordCovariant(), Foldable: RecordFoldable(), Traversable: RecordTraversable() },
        fc.dictionary(fc.string(), int, { noNullPrototype: true })
      )
    })

    test('Option', () => {
      return checkLawsOn(
        { Covariant: OptionCovariant, Foldable: OptionFoldable, Traversable: OptionTraversable },
        option(int)
      )
    })
  })
})

describe('recursion scheme laws, on generated values', () => {
  const seed = fc.nat({ max: 5 })

  test('List', () =>
    fc.assert(
      fc.property(list, seed, (sample, n) =>
        checkRecursionLaws(
          ListInstances.Recursive<number>(),
          ListInstances.Corecursive<number>(),
          sample,
          n,
          (n: number): ListF<number, number> => (n === 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 }),
          (listF: ListF<number, number>) => (listF.type === 'Nil' ? 0 : listF.head + listF.tail)
        )
      )
    ))

  test('RoseTree, whose layers hold an array', () =>
    fc.assert(
      fc.property(roseTree, seed, (sample, n) =>
        checkRecursionLaws(
          RoseTreeInstances.Recursive<number>(),
          RoseTreeInstances.Corecursive<number>(),
          sample,
          n,
          (n: number): RoseTreeF<number, number> => ({ rootLabel: n, subForest: n === 0 ? [] : [n - 1, n >> 1] }),
          (treeF: RoseTreeF<number, number>) => treeF.subForest.reduce((x, y) => x + y, treeF.rootLabel)
        )
      )
    ))

  test('Expr', () =>
    fc.assert(
      fc.property(expr, seed, (sample, n) =>
        checkRecursionLaws(
          ExprInstances.Recursive<number>(),
          ExprInstances.Corecursive<number>(),
          sample,
          n,
          (n: number): ExprF<number, number> =>
            n === 0
              ? { type: 'Lit', ann: 0, value: 1 }
              : n % 2 === 0
                ? { type: 'Add', ann: n, args: [n - 1, n - 2, 0] }
                : { type: 'Let', ann: n, name: 'x', value: n - 1, body: 0 },
          (exprF: ExprF<number, number>): number => {
            switch (exprF.type) {
              case 'Lit':
              case 'Var':
                return 1
              case 'Neg':
                return 1 + exprF.arg
              case 'Add':
                return exprF.args.reduce((x, y) => x + y, 1)
              case 'Let':
                return 1 + exprF.value + exprF.body
            }
          }
        )
      )
    ))
})

describe('the bimap of a base functor, on generated values', () => {
  test('List', () =>
    fc.assert(
      fc.property(list, fc.func(word), (sample, f) =>
        checkBaseFunctorLaws(ListInstances, ListFInstances, sample, f, (layer: ListF<string, string>) =>
          layer.type === 'Nil' ? '' : `${layer.head},${layer.tail}`
        )
      )
    ))

  test('Expr, whose every node has an annotation', () =>
    fc.assert(
      fc.property(expr, fc.func(ints), (sample, f) =>
        checkBaseFunctorLaws(ExprInstances, ExprFInstances, sample, f, (layer: ExprF<Array<number>, number>): number =>
          ExprFInstances.Foldable.reduce(layer, layer.ann.length, (total, child) => total + child)
        )
      )
    ))
})

describe('--allow-unlawful', () => {
  // example/Field.ts is derived with --allow-unlawful, for `value: A | undefined`, `initial?: A` and `draft: A | string`.
  // The derived map leaves an undefined alone, because it cannot tell one that stands for "no value" from an A that
  // happens to be undefined; and likewise a string. So when f returns undefined, mapping with f and then with g
  // keeps the undefined, while mapping once with their composition gives g(undefined): the composition law fails.
  // That is why the deriver rejects such fields without the flag, and these tests document the failure. They pass
  // for as long as the law is broken.
  const map = FieldInstances.Covariant.map
  const composition = <T>(f: fc.Arbitrary<T>): Promise<void> =>
    fc.assert(
      fc.property(field, fc.func(f), fc.func(int), (sample, f, g) => {
        assert.deepStrictEqual(
          map(map(sample, f), g),
          map(sample, a => g(f(a)))
        )
      }),
      { seed: 1 }
    )

  test('composition holds when f returns neither undefined nor a string', () => composition(ints))

  test('composition has a counterexample when f may return undefined', async () => {
    await assert.rejects(composition(fc.option(ints, { nil: undefined })), /Property failed/)
  })

  test('composition has a counterexample when f may return a string', async () => {
    await assert.rejects(composition(word), /Property failed/)
  })

  // The example in the README.
  const age: Field<number> = { label: 'age', value: 200, draft: 200 }

  test('one counterexample for undefined, written out', () => {
    const check = (n: number): number | undefined => (n < 150 ? n : undefined)
    const orZero = (n: number | undefined): number => n ?? 0
    assert.strictEqual(map(map(age, check), orZero).value, undefined, 'the second map skips what check returned')
    assert.strictEqual(map(age, n => orZero(check(n))).value, 0, 'the composed function is applied to it')
  })

  test('one counterexample for a string, written out', () => {
    const digits = (n: number): string => String(n)
    const length = (s: string): number => s.length
    assert.strictEqual(map(map(age, digits), length).draft, '200', 'the second map takes it for text being typed')
    assert.strictEqual(map(age, n => length(digits(n))).draft, 3, 'the composed function is applied to it')
  })

  test('traverse goes by the input as map does: an absent field stays absent, a present one gets what f returns', () => {
    const traverse = FieldInstances.Traversable.traverse(OptionApplicative)
    const toUndefined = (): Option.Option<number | undefined> => Option.some(undefined)
    const present: Field<number> = { label: 'age', value: 1, initial: 2, draft: 3 }
    assert.deepStrictEqual(traverse(present, toUndefined), Option.some(map(present, () => undefined)))
    assert.ok('initial' in Option.getOrThrow(traverse(present, toUndefined)))
    const absent: Field<number> = { label: 'age', value: undefined, draft: 'typing' }
    assert.ok(!('initial' in Option.getOrThrow(traverse(absent, toUndefined))))
  })

  test('an A that is itself a string is never mapped', () => {
    const name: Field<string> = { label: 'name', value: 'Ada', draft: 'Ada' }
    assert.deepStrictEqual(
      map(name, s => s.length),
      { label: 'name', value: 3, draft: 'Ada' }
    )
  })
})

describe('arrays with holes', () => {
  // Arrays are assumed dense. With a hole, nothing throws, but the functions differ in what they do with it: map
  // keeps the hole without calling f, as Array.prototype.map does, while reduce and traverse see undefined there.
  // biome-ignore lint/suspicious/noSparseArray: the holes are the point
  const holey: RoseTree<number> = { rootLabel: 0, subForest: [, { rootLabel: 1, subForest: [] }] as never }

  test('map keeps a hole; reduce and traverse reach into it and fail on undefined', () => {
    // biome-ignore lint/suspicious/noSparseArray: the holes are the point
    const numbers: ReadonlyArray<number> = [1, , 3] as never
    const mapped = ReadonlyArrayCovariant.map(numbers, n => n * 2)
    assert.ok(!(1 in mapped))
    assert.deepStrictEqual(
      ReadonlyArrayFoldable.reduce(numbers, [] as Array<unknown>, (b, a) => [...b, a]),
      [1, undefined, 3]
    )
    assert.throws(() => RoseTreeInstances.Covariant.map(holey, n => n + 1).subForest[0].rootLabel, TypeError)
    assert.throws(() => RoseTreeInstances.Foldable.reduce(holey, 0, (b, a) => b + a), TypeError)
  })
})

describe('prototypes', () => {
  // Found by fast-check, whose records have no prototype by default: a derived function rebuilds an object with a
  // spread, so what comes back is a plain object, whatever the prototype of what went in.
  test('are not kept: a rebuilt object is a plain object', () => {
    const bare: Labelled<number> = Object.assign(Object.create(null), { label: 'l', value: 1 })
    const mapped = LabelledInstances.Covariant.map(bare, n => n)
    assert.deepStrictEqual({ ...mapped }, { ...bare })
    assert.strictEqual(Object.getPrototypeOf(bare), null)
    assert.strictEqual(Object.getPrototypeOf(mapped), Object.prototype)
    assert.throws(() => assert.deepStrictEqual(mapped, bare), 'so the identity law fails for such a value')
  })
})

describe('class instances', () => {
  // The same, for an instance of a class where an object type is expected: its own data is mapped, and its methods,
  // which live on the prototype, are gone. Hand-written instances given with @instance can rebuild the class.
  class Token implements Located<number> {
    readonly from: number
    readonly to: number
    readonly value: number
    readonly children: ReadonlyArray<Located<number>> = []

    constructor(from: number, to: number, value: number) {
      this.from = from
      this.to = to
      this.value = value
    }

    width(): number {
      return this.to - this.from
    }
  }

  test('lose their methods: what comes back is a plain object with the mapped data', () => {
    const token = new Token(2, 5, 1)
    const tree: Located<number> = { from: 0, to: 9, value: 0, children: [token] }
    const [mapped] = LocatedInstances.Covariant.map(tree, n => n + 1).children

    assert.strictEqual(token.width(), 3)
    assert.deepStrictEqual({ ...mapped }, { from: 2, to: 5, value: 2, children: [] })
    assert.ok(!(mapped instanceof Token))
    assert.strictEqual(Object.getPrototypeOf(mapped), Object.prototype)
    assert.ok(!('width' in mapped), 'the method was on the prototype')
  })
})

describe('this in a function field', () => {
  // A mapped function field is a new function that calls the original one as `self.run(...)`, so `this` is the
  // object that was mapped. That does not hold for a field in a union or an optional one, which is called on its own.
  type Counter = Reader<number, number> & { base: number }
  const map = ReaderInstances.Covariant.map

  test('is the object that was mapped, for a field that is read straight off it', () => {
    const counter: Counter = {
      base: 10,
      run(n) {
        return this.base + n
      }
    }
    assert.strictEqual(counter.run(1), 11)
    const mapped = map(counter, n => n * 2)
    assert.strictEqual(mapped.run(1), 22)
  })

  test('does not matter to a function that closes over what it needs', () => {
    const base = 10
    const counter: Counter = { base, run: n => base + n }
    assert.strictEqual(map(counter, n => n * 2).run(1), 22)
  })
})
