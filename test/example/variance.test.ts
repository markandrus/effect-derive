import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import * as fc from 'fast-check'

import { fromContravariant, fromCovariant } from '@markandrus/effect-derive-runtime/typeclass/Invariant'
import type { Codec } from '../../example/Codec.ts'
import type { Functions } from '../../example/Functions.ts'
import type { Handler } from '../../example/Handler.ts'
import type { Observable } from '../../example/Observable.ts'
import type { Predicate, Rule } from '../../example/Predicate.ts'
import type { These } from '../../example/These.ts'
import {
  checkBicovariantLaws,
  checkContravariantLaws,
  checkInvariantLaws,
  checkLaws,
  checkLawsOn,
  checkProfunctorLaws
} from '../laws.ts'
import * as derived from './derived.ts'

const {
  CodecInstances,
  FunctionsInstances,
  HandlerInstances,
  ObservableInstances,
  PredicateInstances,
  RuleInstances,
  TheseInstances,
  bimapThese,
  contramapPredicate,
  dimapHandler,
  imapCodec,
  mapObservable,
  mapThese,
  mapTheseLeft
} = derived

// Structures that hold functions are compared by what the functions do with a value.
const test1 = <A>(predicate: Predicate<A>, a: A): boolean => predicate.test(a)
const judge = <A>(rule: Rule<A>, a: A): unknown => [rule.name, rule.when.test(a), rule.unless.map(p => p.test(a))]
const roundTrip = <A>(codec: Codec<A>, a: A): unknown => [codec.encode(a), codec.encode(codec.decode('12'))]
const run = <A, B>(handler: Handler<A, B>, a: A): unknown => [handler.name, handler.run(a)]
const emitted = <A>(observable: Observable<A>): Array<A> => {
  const seen: Array<A> = []
  observable.subscribe(value => seen.push(value))()
  return seen
}

const small: Predicate<number> = { test: n => n < 3 }
const decimal: Codec<number> = { decode: text => Number(text), encode: value => String(value) }
const double: Handler<number, number> = { name: 'double', run: input => input * 2 }
const ticks = (values: ReadonlyArray<number>, log: Array<string> = []): Observable<number> => ({
  subscribe: listener => {
    for (const value of values) listener(value)
    return () => log.push('unsubscribed')
  }
})

describe('Contravariant', () => {
  test('Predicate: contramap changes what it tests', () => {
    checkContravariantLaws(PredicateInstances.Contravariant, small, test1, 2)
    checkContravariantLaws(PredicateInstances.Contravariant, small, test1, 5)
    const short: Predicate<string> = contramapPredicate(small, (s: string) => s.length)
    assert.deepStrictEqual([short.test('ab'), short.test('abcd')], [true, false])
  })

  test('Rule: a type that holds Predicates is derived through their contramap', () => {
    const rule: Rule<number> = { name: 'small and odd', when: small, unless: [{ test: n => n % 2 === 0 }] }
    for (const n of [1, 2, 4]) checkContravariantLaws(RuleInstances.Contravariant, rule, judge, n)
    assert.deepStrictEqual(judge(RuleInstances.Contravariant.contramap(rule, (s: string) => s.length), 'ab'), [
      'small and odd',
      true,
      [true]
    ])
  })

  test('Predicate, on generated functions', () =>
    fc.assert(
      fc.property(
        fc.func(fc.boolean()),
        fc.integer(),
        fc.func(fc.integer()),
        fc.func(fc.string()),
        (fn, n, f, g) =>
          checkContravariantLaws(PredicateInstances.Contravariant, { test: (a: number) => fn(a) }, test1, n, f, g)
      )
    ))
})

describe('Invariant', () => {
  test('Codec: imap takes a function each way', () => {
    checkInvariantLaws(CodecInstances.Invariant, decimal, roundTrip, 7)
    const date: Codec<Date> = imapCodec(
      decimal,
      ms => new Date(ms),
      date => date.getTime()
    )
    assert.strictEqual(date.encode(new Date(1000)), '1000')
    assert.deepStrictEqual(date.decode('2000'), new Date(2000))
  })

  test('Codec, on generated functions', () =>
    fc.assert(
      fc.property(
        fc.func(fc.integer()),
        fc.func(fc.string()),
        fc.integer(),
        fc.tuple(fc.func(fc.string()), fc.func(fc.integer())),
        fc.tuple(fc.func(fc.integer()), fc.func(fc.string())),
        (decode, encode, n, first, second) =>
          checkInvariantLaws(
            CodecInstances.Invariant,
            { decode: (text: string) => decode(text), encode: (value: number) => encode(value) },
            roundTrip,
            n,
            first,
            second
          )
      )
    ))

  test('Functions: every way a function can mention the type parameter', () => {
    const calls: Array<unknown> = []
    const sample: Functions<number> = {
      produce: () => 1,
      consume: a => calls.push(['consume', a]),
      both: a => a + 1,
      callback: listener => listener(2),
      variadic: (label, ...rest) => label.length + rest.reduce((sum, a) => sum + a, 0),
      flagged: (a, flag) => (flag === true ? [a, a] : [a, -a]),
      record: entry => {
        entry.done(entry.value)
        return { value: entry.value * 2 }
      },
      nullable: a => a > 0,
      inline: { kind: 'run', run: a => a * 3 },
      list: [a => a + 1, a => a + 2],
      predicate: small,
      twice: predicate => ({ test: a => predicate.test(a) && predicate.test(a + 1) }),
      self: (f, to) => f - to,
      tuple: (pair, more) => [pair[1], pair[0], ...more],
      choice: value => {
        if (value === null || typeof value === 'string') return null
        return Array.isArray(value) ? [...value].reverse() : [value.boxed]
      },
      tagged: event => calls.push(event.kind === 'value' ? ['tagged', event.value, event.previous] : ['end']),
      dictionary: (byName, extra) => new Map([...Object.entries(byName), [extra.name, extra.value]])
    }
    const probe = <A>(fns: Functions<A>, a: A): unknown => {
      calls.length = 0
      const heard: Array<A> = []
      fns.consume(a)
      fns.callback(heard.push.bind(heard))
      fns.tagged({ kind: 'value', value: a, previous: [a] })
      fns.tagged({ kind: 'value', value: a })
      fns.tagged({ kind: 'end' })
      const record = fns.record({ value: a, done: heard.push.bind(heard) })
      return {
        produce: fns.produce(),
        both: fns.both(a),
        variadic: [fns.variadic('ab'), fns.variadic('ab', a, a)],
        flagged: [fns.flagged(a), fns.flagged(a, true)],
        record,
        optional: fns.optional?.(a),
        nullable: fns.nullable?.(a),
        inline: fns.inline.kind === 'run' ? fns.inline.run(a) : fns.inline.value,
        list: fns.list.map(fn => fn(a)),
        predicate: fns.predicate.test(a),
        twice: fns.twice({ test: () => true }).test(a),
        self: fns.self(a, a),
        tuple: fns.tuple([a, 'label'], [a, a]),
        choice: [fns.choice(null), fns.choice('text'), fns.choice([a, a]), fns.choice({ boxed: a })],
        dictionary: [...fns.dictionary({ one: a }, { name: 'two', value: a })],
        heard,
        calls: [...calls]
      }
    }
    checkInvariantLaws(FunctionsInstances.Invariant, sample, probe, 4)
    checkInvariantLaws(
      FunctionsInstances.Invariant,
      { ...sample, optional: a => a - 1, nullable: null, inline: { kind: 'value', value: 9 } },
      probe,
      4
    )

    const strings = FunctionsInstances.Invariant.imap(sample, String, Number)
    assert.strictEqual(strings.both('41'), '42')
    assert.strictEqual(strings.variadic('ab', '1', '2'), 5)
    assert.deepStrictEqual(strings.flagged('3'), ['3', '-3'])
    assert.strictEqual(strings.twice({ test: s => s.length === 1 }).test('8'), true)
    assert.strictEqual(strings.twice({ test: s => s.length === 1 }).test('9'), false)
    assert.deepStrictEqual(strings.tuple(['1', 'label'], ['2', '3']), ['label', '1', '2', '3'])
    assert.deepStrictEqual(strings.choice(['1', '2']), ['2', '1'])
  })

  test('a Covariant and a Contravariant are each an Invariant', () => {
    checkInvariantLaws(fromContravariant(PredicateInstances.Contravariant), small, test1, 2)
    const fromMap = fromCovariant(ObservableInstances.Covariant)
    assert.deepStrictEqual(emitted(fromMap.imap(ticks([1, 2]), String, Number)), ['1', '2'])
  })
})

describe('Covariant, through a parameter of a parameter', () => {
  test('Observable: the listener is given mapped values, and the result of subscribe is passed on', () => {
    checkLaws(ObservableInstances, ticks([1, 2, 3]), emitted)
    const log: Array<string> = []
    const lengths = mapObservable(ticks([1, 22], log), n => String(n).length)
    const seen: Array<number> = []
    const unsubscribe = lengths.subscribe(value => seen.push(value))
    assert.deepStrictEqual(seen, [1, 2])
    unsubscribe()
    assert.deepStrictEqual(log, ['unsubscribed'])
  })

  test('Observable, on generated values and functions', () =>
    checkLawsOn(
      ObservableInstances,
      fc.array(fc.integer()).map(values => ticks(values)),
      emitted
    ))
})

describe('Bicovariant', () => {
  const samples: Array<These<number, number>> = [
    { type: 'This', a: 1 },
    { type: 'That', b: 2 },
    { type: 'Both', a: 3, b: 4 }
  ]

  test('These: bimap maps both parameters, and is the two maps one after the other', () => {
    for (const sample of samples) {
      checkBicovariantLaws(TheseInstances.Bicovariant, sample)
      assert.deepStrictEqual(
        bimapThese(sample, String, n => n * 2),
        mapThese(mapTheseLeft(sample, String), n => n * 2)
      )
    }
    const both: These<string, boolean> = bimapThese(samples[2], String, n => n > 3)
    assert.deepStrictEqual(both, { type: 'Both', a: '3', b: true })
  })

  test('These, on generated values and functions', () =>
    fc.assert(
      fc.property(
        fc.constantFrom(...samples),
        fc.tuple(fc.func(fc.string()), fc.func(fc.boolean())),
        fc.tuple(fc.func(fc.integer()), fc.func(fc.string())),
        (sample, first, second) => checkBicovariantLaws(TheseInstances.Bicovariant, sample, first, second)
      )
    ))
})

describe('Profunctor', () => {
  test('Handler: dimap adapts the input with one function and the output with the other', () => {
    checkProfunctorLaws(HandlerInstances.Profunctor, double, run, 3)
    const handler: Handler<string, string> = dimapHandler(
      double,
      (text: string) => text.length,
      n => `${n}!`
    )
    assert.deepStrictEqual(run(handler, 'abc'), ['double', '6!'])
  })

  test('Handler, on generated functions', () =>
    fc.assert(
      fc.property(
        fc.func(fc.integer()),
        fc.integer(),
        fc.tuple(fc.func(fc.integer()), fc.func(fc.string())),
        fc.tuple(fc.func(fc.string()), fc.func(fc.integer())),
        (fn, n, first, second) =>
          checkProfunctorLaws(
            HandlerInstances.Profunctor,
            { name: 'generated', run: (input: number) => fn(input) },
            run,
            n,
            first,
            second
          )
      )
    ))
})
