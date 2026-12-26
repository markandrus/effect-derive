// What only trampoline mode can do, on structures too deep for the call stack, and what it cannot. Not part of
// `pnpm test`, because it takes most of a minute; `pnpm test:all` runs it.

import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import type { Kind, TypeLambda } from 'effect/HKT'
import * as Option from 'effect/Option'

import { Box } from '../../example/Box.ts'
import type { Knot } from '../../example/Knot.ts'
import type { ListF, ListFTypeLambda } from '../../example/List.derived.ts'
import type { List } from '../../example/List.ts'
import type { LazyList } from '../../example/Stream.ts'
import type { Cofree } from '../../src/data/Cofree.ts'
import { IdentityApplicative, IdentityMonad, type IdentityTypeLambda } from '../../src/instances/Identity.ts'
import { OptionApplicative, OptionMonad } from '../../src/instances/Option.ts'
import type { Applicative } from '../../src/typeclass/Applicative.ts'
import { type Corecursive, ana, anaM } from '../../src/typeclass/Corecursive.ts'
import { type Covariant, make as makeCovariant } from '../../src/typeclass/Covariant.ts'
import type { Foldable } from '../../src/typeclass/Foldable.ts'
import { type Monad, make as makeMonad } from '../../src/typeclass/Monad.ts'
import { type Recursive, cata, cataM, histo, para } from '../../src/typeclass/Recursive.ts'
import type { Traversable } from '../../src/typeclass/Traversable.ts'
import type { Instances } from '../laws.ts'
import { type Derived, modes } from './derived.ts'
import {
  assertSame, both, bush, chain, chained, end, evenOdd, forced, ifs, json, lazyList, list, nested, nonEmptyList,
  numbers, parcel, parcels, pingPong, positions, sparse, term, tree
} from './structures.ts'

// Deep structures ----------------------------------------------------------------------------------------------------

type Boxed = { was: number }
const box = (was: number): Boxed => ({ was })
const unbox = (boxed: Boxed): number => boxed.was

/**
 * `map`, `reduce` and `traverse` on a structure whose holes are numbered from 0 in the order they are visited.
 * Nothing here recurses, so whatever overflows is the derived code.
 */
function checkDeep<F extends TypeLambda>(
  { Covariant, Foldable, Traversable }: Required<Instances<F>>,
  sample: Kind<F, never, never, never, number>,
  holes: number
): void {
  const boxed = Covariant.map(sample, box)
  assertSame(Covariant.map(boxed, unbox), sample)

  const inOrder = (next: number, a: number): number => {
    if (a !== next) assert.fail(`hole ${a} was visited when ${next} was due`)
    return next + 1
  }
  assert.strictEqual(Foldable.reduce(sample, 0, inOrder), holes)
  assert.strictEqual(Foldable.reduce(boxed, 0, (next, a) => inOrder(next, a.was)), holes)

  assertSame(Traversable.traverse(IdentityApplicative)(sample, box), boxed)
  const some = Traversable.traverse(OptionApplicative)(sample, a => Option.some(box(a)))
  assert.ok(Option.isSome(some))
  assertSame(some.value, boxed)
  const middle = Math.floor(holes / 2)
  const none = Traversable.traverse(OptionApplicative)(sample, a => (a === middle ? Option.none() : Option.some(a)))
  assert.ok(Option.isNone(none))
}

/** A deep structure, as a function from a mode's exports to the check of it. */
const deep: Record<string, (derived: Derived) => void> = {
  'List of 1,000,000': derived => checkDeep(derived.ListInstances, list(1_000_000), 1_000_000),
  'Expr, 200,000 deep through single-child nodes': derived =>
    checkDeep(derived.ExprInstances, chain('Neg', 200_000), 200_001),
  'Expr, 200,000 deep through its array field': derived =>
    checkDeep(derived.ExprInstances, chain('Add', 200_000), 400_001),
  'Expr, 200,000 deep through the second of two recursive fields': derived =>
    checkDeep(derived.ExprInstances, chain('Let', 200_000), 400_001),
  'Even and Odd, 400,000 deep through each other': derived =>
    checkDeep(derived.EvenInstances, evenOdd(200_000), 400_000),
  'TermF, 200,000 deep through its copy of Stmt': derived =>
    checkDeep(derived.TermFInstances, ifs(200_000), 200_002),
  'Nested, 200,000 arrays deep': derived => checkDeep(derived.NestedInstances, nested(200_000), 200_001),
  'Sparse, 200,000 deep': derived => checkDeep(derived.SparseInstances, sparse(200_000, 1), 200_001),
  'NonEmptyList of 200,000, which recurs through Option': derived =>
    checkDeep(derived.NonEmptyListInstances, nonEmptyList(200_000), 200_000),
  'Chain, 200,000 deep through an Option': derived =>
    checkDeep(derived.ChainInstances, chained('an Option', 200_000), 200_001),
  'Chain, 200,000 deep through the values of a Record': derived =>
    checkDeep(derived.ChainInstances, chained('a Record', 200_000), 200_001),
  'Chain, 200,000 deep through a generic type of its file': derived =>
    checkDeep(derived.ChainInstances, chained('a generic type', 200_000), 200_001),
  'Tree, 200,000 deep through the List of another file': derived =>
    checkDeep(derived.TreeInstances, tree(200_000), 200_001),
  'Tree, with a List of 1,000,000 children from another file': derived =>
    checkDeep(derived.TreeInstances, bush(1_000_000), 1_000_001),
  'Ping and Pong, 400,000 deep through each other across two files': derived =>
    checkDeep(derived.PingInstances, pingPong(200_000), 400_000)
}

describe('deep structures', () => {
  for (const [name, check] of Object.entries(deep)) {
    test(`${name}: trampoline`, () => check(modes.trampoline))
    test(`${name}: recursive overflows the call stack`, () => {
      assert.throws(() => check(modes.recursive), RangeError)
    })
  }

  for (const [position, [put, holes]] of Object.entries(positions)) {
    const depth = 20_000
    const build = (): Knot<number> => {
      let acc = end()
      for (let level = 0; level < depth; level++) acc = put(acc)
      return acc
    }
    const count = (n: number): number => n + 1

    test(`Knot, 20,000 deep through ${position}: trampoline`, () => {
      const { Covariant, Foldable, Traversable } = modes.trampoline.KnotInstances
      const sample = build()
      const expected = depth * holes + 6
      assert.strictEqual(Foldable.reduce(sample, 0, count), expected)
      // reduce calls the functions that map left alone, each of which then maps one level.
      assert.strictEqual(Foldable.reduce(Covariant.map(sample, box), 0, count), expected)
      assert.strictEqual(Foldable.reduce(Traversable.traverse(IdentityApplicative)(sample, box), 0, count), expected)
      const some = Traversable.traverse(OptionApplicative)(sample, a => Option.some(box(a)))
      assert.ok(Option.isSome(some))
      assert.strictEqual(Foldable.reduce(some.value, 0, count), expected)
    })
    test(`Knot, 20,000 deep through ${position}: recursive overflows the call stack`, () => {
      assert.throws(() => modes.recursive.KnotInstances.Foldable.reduce(build(), 0, count), RangeError)
    })
  }

  test('LazyList of 1,000,000, whose tails reduce and traverse call inside the run: trampoline', () => {
    const { Covariant, Foldable, Traversable } = modes.trampoline.LazyListInstances
    const n = 1_000_000
    assert.strictEqual(
      Foldable.reduce(lazyList(n), 0, (sum, a) => sum + a),
      (n * (n - 1)) / 2
    )
    const traversed = Traversable.traverse(IdentityApplicative)(lazyList(n), box)
    assert.strictEqual(forced(traversed).length, n)
    // map calls no tail. Each tail of the result is a run of its own when it is called, one level deep.
    const mapped = Covariant.map(lazyList(n), box)
    assert.deepStrictEqual(forced(mapped).at(-1), box(n - 1))
  })

  test('LazyList of 1,000,000: recursive overflows the call stack', () => {
    const { Foldable, Traversable } = modes.recursive.LazyListInstances
    assert.throws(() => Foldable.reduce(lazyList(1_000_000), 0, (sum, a) => sum + a), RangeError)
    assert.throws(() => Traversable.traverse(IdentityApplicative)(lazyList(1_000_000), box), RangeError)
  })

  for (const mode of both) {
    // Not deep, so the recursive mode manages too. An element that is passed over must not cost a level of nesting.
    test(`Sparse, one array of 1,000,000 gaps around a child: ${mode}`, () => {
      checkDeep(modes[mode].SparseInstances, sparse(1, 500_000), 2)
    })
  }
})

// How much of the call stack is in use ------------------------------------------------------------------------------

/** How many calls deep the caller is. */
function depthNow(): number {
  const limit = Error.stackTraceLimit
  Error.stackTraceLimit = Number.POSITIVE_INFINITY
  const depth = new Error().stack!.split('\n').length
  Error.stackTraceLimit = limit
  return depth
}

/**
 * The deepest that `f` and the applicative are called from in `map`, `reduce` and `traverse` of a sample, counted
 * from here. The applicative is called by the code that puts results together, after the last `f`.
 */
function deepestCall<F extends TypeLambda>(
  { Covariant, Foldable, Traversable }: Required<Instances<F>>,
  sample: Kind<F, never, never, never, number>
): number {
  const base = depthNow()
  let deepest = 0
  const measure = (): void => {
    deepest = Math.max(deepest, depthNow() - base)
  }
  const measuring: Applicative<IdentityTypeLambda> = {
    ...makeCovariant<IdentityTypeLambda>((self, f) => {
      measure()
      return f(self)
    }),
    of: a => {
      measure()
      return a
    },
    product: (self, that) => {
      measure()
      return [self, that]
    }
  }
  const f = (a: number): number => {
    measure()
    return a
  }
  Foldable.reduce(Covariant.map(sample, f), 0, (b, a) => b + f(a))
  Traversable.traverse(measuring)(sample, f)
  return deepest
}

/** Structures `n` deep or long, one for every way that a derived function gets back to itself. */
const measured: Record<string, (derived: Derived, n: number) => number> = {
  List: (d, n) => deepestCall(d.ListInstances, list(n)),
  'Expr, through single-child nodes': (d, n) => deepestCall(d.ExprInstances, chain('Neg', n)),
  'Expr, through its array field': (d, n) => deepestCall(d.ExprInstances, chain('Add', n)),
  'Expr, through the second of two recursive fields': (d, n) => deepestCall(d.ExprInstances, chain('Let', n)),
  'Even and Odd': (d, n) => deepestCall(d.EvenInstances, evenOdd(n)),
  'TermF, through its copy of Stmt': (d, n) => deepestCall(d.TermFInstances, ifs(n)),
  Nested: (d, n) => deepestCall(d.NestedInstances, nested(n)),
  Sparse: (d, n) => deepestCall(d.SparseInstances, sparse(n, 1)),
  'Sparse, one long array of gaps': (d, n) => deepestCall(d.SparseInstances, sparse(1, n)),
  'NonEmptyList, through Option': (d, n) => deepestCall(d.NonEmptyListInstances, nonEmptyList(n)),
  'Chain, through an Option': (d, n) => deepestCall(d.ChainInstances, chained('an Option', n)),
  'Chain, through a Record': (d, n) => deepestCall(d.ChainInstances, chained('a Record', n)),
  'Chain, through a generic type': (d, n) => deepestCall(d.ChainInstances, chained('a generic type', n)),
  'Tree, through the List of another file': (d, n) => deepestCall(d.TreeInstances, tree(n)),
  'Tree, a long List of children': (d, n) => deepestCall(d.TreeInstances, bush(n)),
  'Ping and Pong, across two files': (d, n) => deepestCall(d.PingInstances, pingPong(n)),
  'LazyList, whose tails reduce and traverse call': (d, n) => deepestCall(d.LazyListInstances, lazyList(n)),
  ...Object.fromEntries(
    Object.entries(positions).map(([position, [put]]) => [
      `Knot, through ${position}`,
      (d: Derived, n: number): number => {
        let acc = end()
        for (let level = 0; level < n; level++) acc = put(acc)
        return deepestCall(d.KnotInstances, acc)
      }
    ])
  )
}

/** The same for the schemes: the deepest that an algebra or coalgebra is called from. */
function deepestStep<T, F extends TypeLambda, R, O, E>(
  instances: { Recursive: Recursive<T, F, R, O, E>; Corecursive: Corecursive<T, F, R, O, E> },
  { Foldable, Traversable }: { Foldable?: Foldable<F>; Traversable?: Traversable<F> },
  sample: T
): number {
  assert.ok(Foldable != null && Traversable != null)
  const base = depthNow()
  let deepest = 0
  const measure = <L>(layer: L): L => {
    deepest = Math.max(deepest, depthNow() - base)
    return layer
  }
  const count = (layer: Kind<F, R, O, E, number>): number => Foldable.reduce(layer, 1, (n, m) => n + m)
  cata(instances.Recursive)<number>(layer => count(measure(layer)))(sample)
  para(instances.Recursive)<number>(layer => Foldable.reduce(measure(layer), 1, (n, [, m]) => n + m))(sample)
  histo(instances.Recursive)<number>(layer =>
    Foldable.reduce(measure(layer), 1, (n, earlier: Cofree<F, R, O, E, number>) => n + earlier[0])
  )(sample)
  cataM(instances.Recursive, Traversable, IdentityMonad)<number, never, never, never>(layer => count(measure(layer)))(sample)
  ana(instances.Corecursive)<T>(t => measure(instances.Recursive.project(t)))(sample)
  return deepest
}

const measuredSchemes: Record<string, (derived: Derived, n: number) => number> = {
  List: (d, n) => deepestStep(numbers(d.ListInstances), d.ListFInstances, list(n)),
  'Expr, through its array field': (d, n) => deepestStep(numbers(d.ExprInstances), d.ExprFInstances, chain('Add', n)),
  'Even, through the copy of Odd': (d, n) => deepestStep(numbers(d.EvenInstances), d.EvenFInstances, evenOdd(n)),
  Term: (d, n) => deepestStep(d.TermInstances, d.TermFInstances, term(n)),
  'Json, through a Record': (d, n) => deepestStep(d.JsonInstances, d.JsonFInstances, json(n)),
  'Chain, through an Option': (d, n) =>
    deepestStep(numbers(d.ChainInstances), d.ChainFInstances, chained('an Option', n)),
  'Chain, through a Record': (d, n) => deepestStep(numbers(d.ChainInstances), d.ChainFInstances, chained('a Record', n)),
  'Chain, through a generic type': (d, n) =>
    deepestStep(numbers(d.ChainInstances), d.ChainFInstances, chained('a generic type', n)),
  'Tree, through the List of another file': (d, n) => deepestStep(numbers(d.TreeInstances), d.TreeFInstances, tree(n)),
  'Tree, a long List of children': (d, n) => deepestStep(numbers(d.TreeInstances), d.TreeFInstances, bush(n))
}

describe('the call stack is no deeper for a deeper structure in trampoline mode', () => {
  // Deep enough that one call more for each level would show, and small enough to measure at every call.
  const [small, large] = [20, 200]

  for (const [name, measure] of Object.entries(measured)) {
    test(`map, reduce and traverse: ${name}`, () => {
      const deepest = measure(modes.trampoline, large)
      assert.ok(deepest < 40, `f or the applicative was called ${deepest} calls deep`)
      assert.strictEqual(deepest, measure(modes.trampoline, small))
    })
  }
  for (const [name, measure] of Object.entries(measuredSchemes)) {
    test(`cata, para, histo, cataM in Identity and ana: ${name}`, () => {
      const deepest = measure(modes.trampoline, large)
      assert.ok(deepest < 40, `an algebra or coalgebra was called ${deepest} calls deep`)
      assert.strictEqual(deepest, measure(modes.trampoline, small))
    })
  }

  test('and it is in recursive mode, which shows that this measures it', () => {
    for (const name of ['List', 'Chain, through a Record', 'Tree, a long List of children']) {
      assert.ok(measured[name](modes.recursive, large) >= large, name)
      assert.ok(measuredSchemes[name](modes.recursive, large) >= large, name)
    }
  })
})

// Recursion schemes on deep structures --------------------------------------------------------------------------------

/** Walk a List to its end without recursion. */
function lengthOf(list: List<unknown>): number {
  let n = 0
  for (let cur = list; cur.type === 'Cons'; cur = cur.tail) n++
  return n
}

const million = 1_000_000
const countdown = (n: number): { type: 'Nil' } | { type: 'Cons'; head: number; tail: number } =>
  n === 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 }

/** A scheme on a deep structure, as a function from a mode's exports to the check of its result. */
const deepSchemes: Record<string, (derived: Derived) => void> = {
  'cata, a List of 1,000,000': ({ ListInstances }) => {
    const sum = cata(ListInstances.Recursive<number>())<number>(layer => (layer.type === 'Nil' ? 0 : layer.head + layer.tail))
    assert.strictEqual(sum(list(million)), (million * (million - 1)) / 2)
  },
  'para, a List of 1,000,000': ({ ListInstances }) => {
    // The length, and at every step a look at the list that is left.
    const length = para(ListInstances.Recursive<number>())<number>(layer => {
      if (layer.type === 'Nil') return 0
      const [rest, n] = layer.tail
      assert.strictEqual(rest.type === 'Cons' ? rest.head : million, layer.head + 1)
      return n + 1
    })
    assert.strictEqual(length(list(million)), million)
  },
  'histo, a List of 1,000,000': ({ ListInstances }) => {
    // Each step adds the result of two steps before, which is in the history.
    const everyOther = histo(ListInstances.Recursive<number>())<number>(layer => {
      if (layer.type === 'Nil') return 0
      const [, before] = layer.tail
      return 1 + (before.type === 'Cons' ? before.tail[0] : 0)
    })
    assert.strictEqual(everyOther(list(million)), million / 2)
  },
  'ana, a List of 1,000,000': ({ ListInstances }) => {
    const unfolded = ana(ListInstances.Corecursive<number>())(countdown)(million)
    assert.strictEqual(lengthOf(unfolded), million)
    assert.strictEqual(unfolded.type === 'Cons' ? unfolded.head : 0, million)
  },
  'cataM in Identity, a List of 1,000,000': ({ ListInstances, ListFInstances }) => {
    const length = cataM(
      ListInstances.Recursive<number>(),
      ListFInstances.Traversable,
      IdentityMonad
    )<number, never, never, never>(layer => (layer.type === 'Nil' ? 0 : layer.tail + 1))
    assert.strictEqual(length(list(million)), million)
  },
  'cataM in Option, a List of 1,000,000': ({ ListInstances, ListFInstances }) => {
    const sumBelow = (limit: number) =>
      cataM(
        ListInstances.Recursive<number>(),
        ListFInstances.Traversable,
        OptionMonad
      )<number, never, never, never>(layer =>
        layer.type === 'Nil' ? Option.some(0) : layer.head < limit ? Option.some(layer.head + layer.tail) : Option.none()
      )
    assert.deepStrictEqual(sumBelow(million)(list(million)), Option.some((million * (million - 1)) / 2))
    assert.deepStrictEqual(sumBelow(million / 2)(list(million)), Option.none())
  },
  'cata, an Expr 200,000 deep through its array field': ({ ExprInstances, ExprFInstances }) => {
    const size = cata(ExprInstances.Recursive<number>())<number>(layer =>
      ExprFInstances.Foldable.reduce(layer, 1, (n, m) => n + m)
    )
    assert.strictEqual(size(chain('Add', 200_000)), 400_001)
  },
  'cata and ana, Even and Odd 400,000 deep, through the copy of Odd in the base functor': ({ EvenInstances }) => {
    const length = cata(EvenInstances.Recursive<number>())<number>(layer => (layer.type === 'Zero' ? 0 : layer.tail.tail + 2))
    assert.strictEqual(length(evenOdd(200_000)), 400_000)
    const unfolded = ana(EvenInstances.Corecursive<number>())<number>(n =>
      n === 0 ? { type: 'Zero' } : { type: 'SuccEven', head: n, tail: { type: 'SuccOdd', head: n, tail: n - 1 } }
    )(200_000)
    assert.strictEqual(length(unfolded), 400_000)
  },
  'cata, a Term 200,000 deep': ({ TermInstances, TermFInstances }) => {
    const size = cata(TermInstances.Recursive)<number>(layer => TermFInstances.Foldable.reduce(layer, 1, (n, m) => n + m))
    assert.strictEqual(size(term(200_000)), 400_001)
  },
  'cata, Json 200,000 objects deep, through the Record in its base functor': ({ JsonInstances, JsonFInstances }) => {
    const size = cata(JsonInstances.Recursive)<number>(layer => JsonFInstances.Foldable.reduce(layer, 1, (n, m) => n + m))
    assert.strictEqual(size(json(200_000)), 200_004)
  },
  'cata, a Chain 200,000 deep through a generic type, then a Record, then an Option': ({ ChainInstances, ChainFInstances }) => {
    const size = cata(ChainInstances.Recursive<number>())<number>(layer =>
      ChainFInstances.Foldable.reduce(layer, 1, (n, m) => n + m)
    )
    for (const position of ['a generic type', 'a Record', 'an Option'] as const) {
      assert.strictEqual(size(chained(position, 200_000)), 200_001, position)
    }
  },
  'cata and para, a Tree 200,000 deep through the List of another file': ({ TreeInstances, TreeFInstances }) => {
    const size = cata(TreeInstances.Recursive<number>())<number>(layer =>
      TreeFInstances.Foldable.reduce(layer, 1, (n, m) => n + m)
    )
    assert.strictEqual(size(tree(200_000)), 200_001)
    assert.strictEqual(size(bush(million)), million + 1)
    const depth = para(TreeInstances.Recursive<number>())<number>(layer =>
      TreeFInstances.Foldable.reduce(layer, 0, (deepest, [, d]) => Math.max(deepest, d + 1))
    )
    assert.strictEqual(depth(tree(200_000)), 200_000)
  }
}

describe('recursion schemes on deep structures', () => {
  for (const [name, check] of Object.entries(deepSchemes)) {
    test(`${name}: trampoline`, () => check(modes.trampoline))
    test(`${name}: recursive overflows the call stack`, () => {
      assert.throws(() => check(modes.recursive), RangeError)
    })
  }

  // A Recursive instance of one's own: a number unrolls into a ListF of the numbers below it.
  const below = (n: number): ListF<number, number> => (n === 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 })
  const count = (layer: ListF<number, number>): number => (layer.type === 'Nil' ? 0 : layer.tail + 1)
  const unrolled = (F: Covariant<ListFTypeLambda>): Recursive<number, ListFTypeLambda, never, never, number> => ({ F, project: below })

  test('a hand-written Recursive is folded as its base functor allows: on a trampoline with mapKK, by recursion without', () => {
    const F = modes.trampoline.ListFInstances.Covariant
    assert.strictEqual(cata(unrolled(F))(count)(million), million)
    // The same map without its continuation-passing form, and the base functor of recursive mode, which has none.
    for (const plain of [makeCovariant<ListFTypeLambda>(F.map), modes.recursive.ListFInstances.Covariant]) {
      const length = cata(unrolled(plain))(count)
      assert.strictEqual(length(1000), 1000)
      assert.throws(() => length(million), RangeError)
    }
  })

  test('cataM goes by the Traversable it is given, whatever the Covariant of the Recursive instance', () => {
    const length = (F: Covariant<ListFTypeLambda>, T: Traversable<ListFTypeLambda>) =>
      cataM(unrolled(F), T, IdentityMonad)<number, never, never, never>(count)
    const { recursive, trampoline } = modes
    assert.strictEqual(length(recursive.ListFInstances.Covariant, trampoline.ListFInstances.Traversable)(million), million)
    const plain = length(trampoline.ListFInstances.Covariant, recursive.ListFInstances.Traversable)
    assert.strictEqual(plain(1000), 1000)
    assert.throws(() => plain(million), RangeError)
  })
})

// What trampoline mode leaves on the call stack ----------------------------------------------------------------------

/** A value for later: a function that computes it. Running a deep one recurses, as deep as it was put together. */
interface LaterTypeLambda extends TypeLambda {
  readonly type: () => this['Target']
}

const LaterMonad: Monad<LaterTypeLambda> = makeMonad<LaterTypeLambda>(
  {
    ...makeCovariant<LaterTypeLambda>((self, f) => () => f(self())),
    of: a => () => a,
    product: (self, that) => () => [self(), that()]
  },
  (self, f) => () => f(self())()
)

/** A value for later as data, which a loop runs: however deep it is, running it does not recurse. */
type Eval<A> = { now: A } | { first: Eval<unknown>; then: (a: unknown) => Eval<A> }

interface EvalTypeLambda extends TypeLambda {
  readonly type: Eval<this['Target']>
}

const now = <A>(value: A): Eval<A> => ({ now: value })
const andThen = <A, B>(first: Eval<A>, then: (a: A) => Eval<B>): Eval<B> => ({
  first,
  then: then as (a: unknown) => Eval<B>
})

function evaluate<A>(start: Eval<A>): A {
  const pending: Array<(a: unknown) => Eval<unknown>> = []
  let cur: Eval<unknown> = start
  for (;;) {
    if ('first' in cur) {
      pending.push(cur.then)
      cur = cur.first
      continue
    }
    const then = pending.pop()
    if (then == null) return cur.now as A
    cur = then(cur.now)
  }
}

const EvalMonad: Monad<EvalTypeLambda> = makeMonad<EvalTypeLambda>(
  {
    ...makeCovariant<EvalTypeLambda>((self, f) => andThen(self, a => now(f(a)))),
    of: now,
    product: (self, that) => andThen(self, a => andThen(that, b => now([a, b] as [typeof a, typeof b])))
  },
  andThen
)

describe('what trampoline mode does not take off the call stack', () => {
  const { ListInstances, ListFInstances, LazyListInstances } = modes.trampoline

  test('recursion through an @instance, which the generator warns about, is as deep as the structure is through it', () => {
    const { Covariant, Foldable, Traversable } = modes.trampoline.ParcelInstances
    const count = (n: number): number => n + 1
    for (const position of ['a Box', 'a generic type that holds a Box'] as const) {
      // Every level is a call of Box's method, and inside it a run of its own.
      const deep = parcels(position, 100_000)
      assert.throws(() => Covariant.map(deep, box), RangeError, position)
      assert.throws(() => Foldable.reduce(deep, 0, count), RangeError, position)
      assert.throws(() => Traversable.traverse(IdentityApplicative)(deep, box), RangeError, position)
      const shallow = parcels(position, 100)
      assert.strictEqual(Foldable.reduce(Covariant.map(shallow, box), 0, count), 101)
    }
    // The same type through its own field, which is in steps like any other: only the one place is on the call stack.
    checkDeep(modes.trampoline.ParcelInstances, parcels('the type itself', 200_000), 200_001)
    assert.throws(
      () => checkDeep(modes.recursive.ParcelInstances, parcels('the type itself', 200_000), 200_001),
      RangeError
    )
    // Wide through Box and deep through the type itself: each Box is one run, which ends before the next level.
    let mixed = parcel(200_000)
    for (let level = 199_999; level >= 0; level--) mixed = { ...parcel(level), inside: new Box(parcel(-1)), next: mixed }
    assert.strictEqual(Foldable.reduce(Covariant.map(mixed, box), 0, count), 400_001)
  })

  test('traverse puts a value of the applicative together in steps; running a lazy one is up to the applicative', () => {
    const traverse = ListInstances.Traversable.traverse
    // Later is a function that does the work when called, and one for a million elements is a million calls deep.
    const later = traverse(LaterMonad)(list(million), a => () => box(a))
    assert.throws(() => later(), RangeError)
    // Eval is run by a loop, so the same traversal can be run.
    const evaluated = evaluate(traverse(EvalMonad)(list(million), a => now(box(a))))
    assert.strictEqual(lengthOf(evaluated), million)
    // In recursive mode there is nothing to run: putting the value together overflows.
    assert.throws(() => modes.recursive.ListInstances.Traversable.traverse(EvalMonad)(list(million), now), RangeError)
  })

  test('cataM puts the value of the monad together in steps; running a lazy one is up to the monad', () => {
    const length = <M extends TypeLambda>(derived: Derived, M: Monad<M>) =>
      cataM(
        derived.ListInstances.Recursive<number>(),
        derived.ListFInstances.Traversable,
        M
      )<number, never, never, never>(layer => M.of(layer.type === 'Nil' ? 0 : layer.tail + 1))
    const later = length(modes.trampoline, LaterMonad)(list(million))
    assert.throws(() => later(), RangeError)
    assert.strictEqual(evaluate(length(modes.trampoline, EvalMonad)(list(million))), million)
    assert.throws(() => length(modes.recursive, EvalMonad)(list(million)), RangeError)
  })

  for (const mode of both) {
    test(`anaM in a monad that calls the function it is handed at once is as deep as what it unfolds: ${mode}`, () => {
      const { Corecursive } = modes[mode].ListInstances
      const strict = anaM(Corecursive<number>(), modes[mode].ListFInstances.Traversable, IdentityMonad)(countdown)
      assert.strictEqual(lengthOf(strict(1000)), 1000)
      assert.throws(() => strict(million), RangeError)
      const inOption = anaM(Corecursive<number>(), modes[mode].ListFInstances.Traversable, OptionMonad)(
        (n: number) => Option.some(countdown(n))
      )
      assert.throws(() => inOption(million), RangeError)
    })

    test(`anaM in a monad that keeps that function for later returns at every level: ${mode}`, () => {
      const { Corecursive } = modes[mode].ListInstances
      const lazy = anaM(Corecursive<number>(), modes[mode].ListFInstances.Traversable, EvalMonad)((n: number) => now(countdown(n)))
      assert.strictEqual(lengthOf(evaluate(lazy(million))), million)
    })

    test(`a function field that was mapped is a run of its own, and one mapped 100,000 times is that many deep: ${mode}`, () => {
      const { Covariant } = modes[mode].LazyListInstances
      let mapped: LazyList<number> = lazyList(2)
      for (let i = 0; i < 100_000; i++) mapped = Covariant.map(mapped, a => a + 1)
      assert.strictEqual(mapped.type === 'Cons' ? mapped.head : -1, 100_000)
      assert.throws(() => forced(mapped), RangeError)
    })
  }

  test('a function field mapped once costs one run for each call, whatever the length', () => {
    assert.strictEqual(forced(LazyListInstances.Covariant.map(lazyList(million), box)).length, million)
    assert.ok(ListFInstances != null)
  })
})
