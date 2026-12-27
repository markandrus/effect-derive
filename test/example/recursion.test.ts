import * as assert from 'node:assert'
import { describe, test } from 'node:test'
import { OptionApplicative, OptionCovariant, OptionMonad } from '@markandrus/effect-derive-runtime/instances/Option'
import type { Task } from '@markandrus/effect-derive-runtime/instances/Promise'
import { ana, anaM } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { toArray } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import { cata, histo, hoist, para, type Recursive } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import * as Option from 'effect/Option'
import type { EvenF } from '../../example/EvenOdd.derived.ts'
import type { Even } from '../../example/EvenOdd.ts'
import type { ExprF } from '../../example/Expr.derived.ts'
import type { Expr } from '../../example/Expr.ts'
import type { JsonF } from '../../example/Json.derived.ts'
import type { Json } from '../../example/Json.ts'
import type { ListF } from '../../example/List.derived.ts'
import type { List } from '../../example/List.ts'
import type { Peano } from '../../example/Peano.ts'
import type { TermF_Stmt } from '../../example/Stmt.derived.ts'
import type { Term } from '../../example/Stmt.ts'
import * as derived from './derived.ts'

const {
  EvenInstances,
  ExprFInstances,
  ExprInstances,
  JsonFInstances,
  JsonInstances,
  ListFInstances,
  ListInstances,
  PeanoInstances,
  StreamInstances,
  TermFInstances,
  TermInstances
} = derived

describe('List', () => {
  const list: List<number> = {
    type: 'Cons',
    head: 1,
    tail: { type: 'Cons', head: 2, tail: { type: 'Cons', head: 3, tail: { type: 'Nil' } } }
  }

  test('to an array with cata', () => {
    const toArray = cata(ListInstances.Recursive<number>())<Array<number>>(listF =>
      listF.type === 'Nil' ? [] : [listF.head, ...listF.tail]
    )
    assert.deepStrictEqual(toArray(list), [1, 2, 3])
  })

  test('from an array with ana', () => {
    const fromArray = ana(ListInstances.Corecursive<number>())<Array<number>>(as =>
      as.length === 0 ? { type: 'Nil' } : { type: 'Cons', head: as[0], tail: as.slice(1) }
    )
    assert.deepStrictEqual(fromArray([1, 2, 3]), list)
  })

  test('counting down with anaM in Option, which fails on a negative seed', () => {
    const countdown = anaM(
      ListInstances.Corecursive<number>(),
      ListFInstances.Traversable,
      OptionMonad
    )(
      (n: number): Option.Option<ListF<number, number>> =>
        n < 0 ? Option.none() : Option.some(n === 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 })
    )
    assert.deepStrictEqual(Option.map(countdown(3), toArray(ListInstances.Foldable)), Option.some([3, 2, 1]))
    assert.deepStrictEqual(countdown(-1), Option.none())
  })

  // The example of docs/recursion-schemes.md: a fold whose carrier is an effect, so that its algebra orders them.
  test('finding with cata and a Task as the carrier, which runs the tail only when the head is refused', async () => {
    const find = <A>(list: List<A>, accept: (a: A) => Promise<boolean>): Task<A | undefined> =>
      derived.cataList(
        list,
        (layer): Task<A | undefined> =>
          async () => {
            if (layer.type === 'Nil') return undefined
            return (await accept(layer.head)) ? layer.head : layer.tail()
          }
      )
    const asked: Array<number> = []
    const over = (limit: number) => async (n: number) => {
      asked.push(n)
      return n > limit
    }
    assert.strictEqual(await find(list, over(1))(), 2)
    assert.deepStrictEqual(asked, [1, 2])
    assert.strictEqual(await find(list, over(5))(), undefined)
  })

  test('suffixes with para', () => {
    const suffixes = para(ListInstances.Recursive<number>())<Array<List<number>>>(listF =>
      listF.type === 'Nil' ? [] : [listF.tail[0], ...listF.tail[1]]
    )
    assert.strictEqual(suffixes(list).length, 3)
    assert.strictEqual(suffixes(list)[0], list.type === 'Cons' ? list.tail : undefined)
  })
})

describe('Peano', () => {
  const three: Peano = { type: 'S', succ: { type: 'S', succ: { type: 'S', succ: { type: 'Z' } } } }

  test('to a number with cata', () => {
    const toNumber = cata(PeanoInstances.Recursive)<number>(peanoF => (peanoF.type === 'Z' ? 0 : peanoF.succ + 1))
    assert.strictEqual(toNumber(three), 3)
  })

  test('from a number with ana', () => {
    const fromNumber = ana(PeanoInstances.Corecursive)<number>(n =>
      n <= 0 ? { type: 'Z' } : { type: 'S', succ: n - 1 }
    )
    assert.deepStrictEqual(fromNumber(3), three)
  })
})

describe('natural numbers', () => {
  // Recursive is about any type that can be unrolled, not only derived ones: a number unrolls into Option.
  const NaturalRecursive: Recursive<number, Option.OptionTypeLambda> = {
    F: OptionCovariant,
    project: n => (n === 0 ? Option.none() : Option.some(n - 1))
  }

  test('Fibonacci with histo, which hands each step every earlier result', () => {
    const fib = histo(NaturalRecursive)<number>(option => {
      if (Option.isNone(option)) return 1
      const [previous, rest] = option.value
      return Option.isNone(rest) ? 1 : previous + rest.value[0]
    })
    assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(fib), [1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89])
  })
})

describe('Expr', () => {
  type Span = { from: number; to: number }

  // let x = 1 + 2 in -(x + y)
  const expr: Expr<Span> = {
    type: 'Let',
    ann: { from: 0, to: 25 },
    name: 'x',
    value: {
      type: 'Add',
      ann: { from: 8, to: 13 },
      args: [
        { type: 'Lit', ann: { from: 8, to: 9 }, value: 1 },
        { type: 'Lit', ann: { from: 12, to: 13 }, value: 2 }
      ]
    },
    body: {
      type: 'Neg',
      ann: { from: 17, to: 25 },
      arg: {
        type: 'Add',
        ann: { from: 19, to: 24 },
        args: [
          { type: 'Var', ann: { from: 19, to: 20 }, name: 'x' },
          { type: 'Var', ann: { from: 23, to: 24 }, name: 'y' }
        ]
      }
    }
  }

  // One algebra per pass. None of them recurses by hand, and none of them mentions a node type it has nothing to
  // say about.

  // The same for every node type: one for the node itself, plus what its children counted.
  const size = cata(ExprInstances.Recursive<unknown>())<number>(e =>
    ExprFInstances.Foldable.reduce(e, 1, (total, child) => total + child)
  )

  const freeVariables = cata(ExprInstances.Recursive<unknown>())<ReadonlySet<string>>(e => {
    switch (e.type) {
      case 'Var':
        return new Set([e.name])
      case 'Let':
        return new Set([...e.value, ...[...e.body].filter(name => name !== e.name)])
      default:
        // Every other node: the union of whatever its children found.
        return ExprFInstances.Foldable.reduce(e, new Set<string>(), (all, vars) => new Set([...all, ...vars]))
    }
  })

  type Env = Readonly<Record<string, number>>

  const evaluate = cata(ExprInstances.Recursive<unknown>())<(env: Env) => number>(e => env => {
    switch (e.type) {
      case 'Lit':
        return e.value
      case 'Var':
        return env[e.name]
      case 'Neg':
        return -e.arg(env)
      case 'Add':
        return e.args.reduce((sum, arg) => sum + arg(env), 0)
      case 'Let':
        return e.body({ ...env, [e.name]: e.value(env) })
    }
  })

  test('counting nodes with cata', () => {
    assert.strictEqual(size(expr), 8)
  })

  test('free variables with cata', () => {
    assert.deepStrictEqual(freeVariables(expr), new Set(['y']))
  })

  test('evaluation with cata', () => {
    assert.strictEqual(evaluate(expr)({ y: 10 }), -13)
  })

  test('pretty-printing with para, which can also see the original subtree', () => {
    const print = para(ExprInstances.Recursive<unknown>())<string>(e => {
      switch (e.type) {
        case 'Lit':
          return String(e.value)
        case 'Var':
          return e.name
        case 'Neg':
          // Parenthesise only when the operand is itself compound.
          return e.arg[0].type === 'Add' ? `-(${e.arg[1]})` : `-${e.arg[1]}`
        case 'Add':
          return e.args.map(([, text]) => text).join(' + ')
        case 'Let':
          return `let ${e.name} = ${e.value[1]} in ${e.body[1]}`
      }
    })
    assert.strictEqual(print(expr), 'let x = 1 + 2 in -(x + y)')
  })

  test('annotations: map rewrites them, reduce collects them, in source order', () => {
    const widths = ExprInstances.Covariant.map(expr, span => span.to - span.from)
    assert.deepStrictEqual(toArray(ExprInstances.Foldable)(widths), [25, 5, 1, 1, 8, 5, 1, 1])
  })

  test('annotations: traverse runs a check that can fail on every node', () => {
    const source = 'let x = 1 + 2 in -(x + y)'
    const slice = (span: Span): Option.Option<string> =>
      span.to <= source.length ? Option.some(source.slice(span.from, span.to)) : Option.none()
    const traverse = ExprInstances.Traversable.traverse(OptionApplicative)

    assert.deepStrictEqual(
      Option.map(traverse(expr, slice), toArray(ExprInstances.Foldable)),
      Option.some(['let x = 1 + 2 in -(x + y)', '1 + 2', '1', '2', '-(x + y)', 'x + y', 'x', 'y'])
    )
    assert.deepStrictEqual(traverse({ ...expr, ann: { from: 0, to: 99 } }, slice), Option.none())
  })

  // The examples of "Changing the type parameter in the same pass" in docs/recursion-schemes.md.
  const width = (span: Span): number => span.to - span.from
  const total = (layer: ExprF<number, number>): number =>
    ExprFInstances.Foldable.reduce(layer, layer.ann, (sum, child) => sum + child)

  test('bimap of the base functor: a fold that maps the annotations of each layer first is the fold after map', () => {
    const inOnePass = derived.cataExpr(expr, (layer: ExprF<Span, number>): number =>
      total(derived.bimapExprF(layer, width, child => child))
    )
    assert.strictEqual(inOnePass, derived.cataExpr(derived.mapExpr(expr, width), total))
    assert.strictEqual(inOnePass, 47)
  })

  test('the map of the base functor over the annotation alone is its bimap with the identity for the children', () => {
    derived.cataExpr(expr, (layer: ExprF<Span, number>): number => {
      assert.deepStrictEqual(
        derived.mapExprFOverAnn(layer, width),
        derived.bimapExprF(layer, width, child => child)
      )
      return 0
    })
    const viaFirst = derived.cataExpr(expr, (layer: ExprF<Span, number>): number =>
      total(derived.mapExprFOverAnn(layer, width))
    )
    assert.strictEqual(viaFirst, 47)
  })

  test('hoist rebuilds a tree a layer at a time: with bimap of the base functor it is map', () => {
    const widths = hoist(
      ExprInstances.Recursive<Span>(),
      ExprInstances.Corecursive<number>()
    )(layer => derived.bimapExprF(layer, width, child => child))
    assert.deepStrictEqual(widths(expr), derived.mapExpr(expr, width))
  })

  test('unfolding with ana', () => {
    const countdown = ana(ExprInstances.Corecursive<null>())<number>(
      (n): ExprF<null, number> =>
        n === 0 ? { type: 'Lit', ann: null, value: 0 } : { type: 'Neg', ann: null, arg: n - 1 }
    )
    assert.strictEqual(evaluate(countdown(3))({}), -0)
    assert.strictEqual(toArray(ExprInstances.Foldable)(countdown(3)).length, 4)
  })
})

describe('Json, a union without a tag', () => {
  const json: Json = { name: 'x', tags: ['a', 1, null], nested: { deep: [[2, true]], n: 3 } }

  test('depth with cata', () => {
    const depth = cata(JsonInstances.Recursive)<number>(layer =>
      layer === null || typeof layer !== 'object' ? 0 : 1 + JsonFInstances.Foldable.reduce(layer, 0, Math.max)
    )
    assert.strictEqual(depth(json), 4)
    assert.strictEqual(depth('flat'), 0)
  })

  test('counting the numbers with cata', () => {
    // A layer that is a number is a JSON number; the counts of its children are only ever inside an array or object.
    const numbers = cata(JsonInstances.Recursive)<number>(layer =>
      typeof layer === 'number' ? 1 : JsonFInstances.Foldable.reduce(layer, 0, (sum, n) => sum + n)
    )
    assert.strictEqual(numbers(json), 3)
  })

  test('building one with ana', () => {
    const build = ana(JsonInstances.Corecursive)<number>(
      (n): JsonF<number> => (n === 0 ? null : n % 2 === 0 ? [n - 1, n - 1] : { half: n - 1 })
    )
    assert.deepStrictEqual(build(3), { half: [{ half: null }, { half: null }] })
  })
})

describe('Even and Odd, whose recursion goes through each other', () => {
  const even: Even<number> = {
    type: 'SuccEven',
    head: 1,
    tail: {
      type: 'SuccOdd',
      head: 2,
      tail: { type: 'SuccEven', head: 3, tail: { type: 'SuccOdd', head: 4, tail: { type: 'Zero' } } }
    }
  }

  test('length and sum with cata: one layer is an Even and the Odd inside it', () => {
    const length = cata(EvenInstances.Recursive<number>())<number>(layer =>
      layer.type === 'Zero' ? 0 : 2 + layer.tail.tail
    )
    const sum = cata(EvenInstances.Recursive<number>())<number>(layer =>
      layer.type === 'Zero' ? 0 : layer.head + layer.tail.head + layer.tail.tail
    )
    assert.strictEqual(length(even), 4)
    assert.strictEqual(sum(even), 10)
  })

  test('from an array with ana', () => {
    const fromArray = ana(EvenInstances.Corecursive<number>())<ReadonlyArray<number>>(
      (as): EvenF<number, ReadonlyArray<number>> =>
        as.length < 2
          ? { type: 'Zero' }
          : { type: 'SuccEven', head: as[0], tail: { type: 'SuccOdd', head: as[1], tail: as.slice(2) } }
    )
    assert.deepStrictEqual(fromArray([1, 2, 3, 4]), even)
  })
})

describe('Term and Stmt, whose recursion goes through each other', () => {
  // do { let x = 1 + y; if (x) { let z = w } } then x + z
  const term: Term = {
    type: 'Do',
    body: [
      {
        type: 'Let',
        name: 'x',
        value: { type: 'Add', left: { type: 'Num', value: 1 }, right: { type: 'Var', name: 'y' } }
      },
      {
        type: 'If',
        test: { type: 'Var', name: 'x' },
        // biome-ignore lint/suspicious/noThenProperty: `then` is a field of the example's `If` statement
        then: [{ type: 'Let', name: 'z', value: { type: 'Var', name: 'w' } }]
      }
    ],
    result: { type: 'Add', left: { type: 'Var', name: 'x' }, right: { type: 'Var', name: 'z' } }
  }

  test('names with cata: the algebra walks the statements of a layer itself', () => {
    type Names = ReadonlyArray<string>
    // Statements are not folded for us: they are part of the layer, with a result wherever they held a Term.
    const inStmt = (stmt: TermF_Stmt<Names>): Names =>
      stmt.type === 'Let' ? [stmt.name, ...stmt.value] : [...stmt.test, ...stmt.then.flatMap(inStmt)]

    const names = cata(TermInstances.Recursive)<Names>(layer => {
      switch (layer.type) {
        case 'Var':
          return [layer.name]
        case 'Do':
          return [...layer.body.flatMap(inStmt), ...layer.result]
        default:
          return TermFInstances.Foldable.reduce(layer, [] as Names, (all, more) => [...all, ...more])
      }
    })
    assert.deepStrictEqual(names(term), ['x', 'y', 'x', 'z', 'w', 'x', 'z'])
  })

  test('counting terms with cata: the derived Foldable reaches the terms inside statements', () => {
    const count = cata(TermInstances.Recursive)<number>(layer =>
      TermFInstances.Foldable.reduce(layer, 1, (n, m) => n + m)
    )
    assert.strictEqual(count(term), 9)
  })
})

describe('Stream, which is infinite', () => {
  const naturals = ana(StreamInstances.Corecursive<number>())<number>(n => ({ head: n, tail: () => n + 1 }))

  test('ana is lazy, and walking the result does not grow the stack', () => {
    let stream = naturals(0)
    assert.strictEqual(stream.tail().tail().head, 2)
    for (let i = 0; i < 100_000; i++) stream = stream.tail()
    assert.strictEqual(stream.head, 100_000)
  })

  test('cata is lazy too, when its result is', () => {
    const take = cata(StreamInstances.Recursive<number>())<(n: number) => Array<number>>(
      layer => n => (n === 0 ? [] : [layer.head, ...layer.tail()(n - 1)])
    )
    assert.deepStrictEqual(take(naturals(5))(3), [5, 6, 7])
  })
})
