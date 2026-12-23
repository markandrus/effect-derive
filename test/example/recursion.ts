import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import * as Option from 'effect/Option'

import {
  ExprCorecursive,
  ExprCovariant,
  type ExprF,
  ExprFFoldable,
  ExprFoldable,
  ExprRecursive,
  ExprTraversable
} from '../../example/Expr.derived.ts'
import type { Expr } from '../../example/Expr.ts'
import { ListCorecursive, ListRecursive } from '../../example/List.derived.ts'
import type { List } from '../../example/List.ts'
import { MaybeCovariant, type MaybeTypeLambda } from '../../example/Maybe.derived.ts'
import { PeanoCorecursive, PeanoRecursive } from '../../example/Peano.derived.ts'
import type { Peano } from '../../example/Peano.ts'
import { OptionApplicative } from '../../src/instances/Option.ts'
import { ana } from '../../src/typeclass/Corecursive.ts'
import { toArray } from '../../src/typeclass/Foldable.ts'
import { type Recursive, cata, histo, para } from '../../src/typeclass/Recursive.ts'

describe('List', () => {
  const list: List<number> = {
    type: 'Cons',
    head: 1,
    tail: { type: 'Cons', head: 2, tail: { type: 'Cons', head: 3, tail: { type: 'Nil' } } }
  }

  test('to an array with cata', () => {
    const toArray = cata(ListRecursive<number>())<Array<number>>(listF =>
      listF.type === 'Nil' ? [] : [listF.head, ...listF.tail]
    )
    assert.deepStrictEqual(toArray(list), [1, 2, 3])
  })

  test('from an array with ana', () => {
    const fromArray = ana(ListCorecursive<number>())<Array<number>>(as =>
      as.length === 0 ? { type: 'Nil' } : { type: 'Cons', head: as[0], tail: as.slice(1) }
    )
    assert.deepStrictEqual(fromArray([1, 2, 3]), list)
  })

  test('suffixes with para', () => {
    const suffixes = para(ListRecursive<number>())<Array<List<number>>>(listF =>
      listF.type === 'Nil' ? [] : [listF.tail[0], ...listF.tail[1]]
    )
    assert.strictEqual(suffixes(list).length, 3)
    assert.strictEqual(suffixes(list)[0], list.type === 'Cons' ? list.tail : undefined)
  })
})

describe('Peano', () => {
  const three: Peano = { type: 'S', succ: { type: 'S', succ: { type: 'S', succ: { type: 'Z' } } } }

  test('to a number with cata', () => {
    const toNumber = cata(PeanoRecursive)<number>(peanoF => (peanoF.type === 'Z' ? 0 : peanoF.succ + 1))
    assert.strictEqual(toNumber(three), 3)
  })

  test('from a number with ana', () => {
    const fromNumber = ana(PeanoCorecursive)<number>(n => (n <= 0 ? { type: 'Z' } : { type: 'S', succ: n - 1 }))
    assert.deepStrictEqual(fromNumber(3), three)
  })
})

describe('natural numbers', () => {
  // Recursive is about any type that can be unrolled, not only derived ones: a number unrolls into Maybe.
  const NaturalRecursive: Recursive<number, MaybeTypeLambda> = {
    F: MaybeCovariant,
    project: n => (n === 0 ? { type: 'Nothing' } : { type: 'Just', a: n - 1 })
  }

  test('Fibonacci with histo, which hands each step every earlier result', () => {
    const fib = histo(NaturalRecursive)<number>(maybe => {
      if (maybe.type === 'Nothing') return 1
      const [previous, rest] = maybe.a
      return rest.type === 'Nothing' ? 1 : previous + rest.a[0]
    })
    assert.deepStrictEqual(
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(fib),
      [1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89]
    )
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

  const freeVariables = cata(ExprRecursive<unknown>())<ReadonlySet<string>>(e => {
    switch (e.type) {
      case 'Var':
        return new Set([e.name])
      case 'Let':
        return new Set([...e.value, ...[...e.body].filter(name => name !== e.name)])
      default:
        // Every other node: the union of whatever its children found.
        return ExprFFoldable.reduce(e, new Set<string>(), (all, vars) => new Set([...all, ...vars]))
    }
  })

  type Env = Readonly<Record<string, number>>

  const evaluate = cata(ExprRecursive<unknown>())<(env: Env) => number>(e => env => {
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

  test('free variables with cata', () => {
    assert.deepStrictEqual(freeVariables(expr), new Set(['y']))
  })

  test('evaluation with cata', () => {
    assert.strictEqual(evaluate(expr)({ y: 10 }), -13)
  })

  test('pretty-printing with para, which can also see the original subtree', () => {
    const print = para(ExprRecursive<unknown>())<string>(e => {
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
    const widths = ExprCovariant.map(expr, span => span.to - span.from)
    assert.deepStrictEqual(toArray(ExprFoldable)(widths), [25, 5, 1, 1, 8, 5, 1, 1])
  })

  test('annotations: traverse runs a check that can fail on every node', () => {
    const source = 'let x = 1 + 2 in -(x + y)'
    const slice = (span: Span): Option.Option<string> =>
      span.to <= source.length ? Option.some(source.slice(span.from, span.to)) : Option.none()
    const traverse = ExprTraversable.traverse(OptionApplicative)

    assert.deepStrictEqual(
      Option.map(traverse(expr, slice), toArray(ExprFoldable)),
      Option.some(['let x = 1 + 2 in -(x + y)', '1 + 2', '1', '2', '-(x + y)', 'x + y', 'x', 'y'])
    )
    assert.deepStrictEqual(traverse({ ...expr, ann: { from: 0, to: 99 } }, slice), Option.none())
  })

  test('unfolding with ana', () => {
    const countdown = ana(ExprCorecursive<null>())<number>(
      (n): ExprF<null, number> =>
        n === 0 ? { type: 'Lit', ann: null, value: 0 } : { type: 'Neg', ann: null, arg: n - 1 }
    )
    assert.strictEqual(evaluate(countdown(3))({}), -0)
    assert.strictEqual(toArray(ExprFoldable)(countdown(3)).length, 4)
  })
})
