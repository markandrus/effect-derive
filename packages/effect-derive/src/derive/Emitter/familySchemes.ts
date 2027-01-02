/**
 * Writes the recursion schemes of a family of types, and its Recursive and Corecursive instances. A scheme of a family
 * takes a record with one function for each sort, and returns a record with one function for each sort. Each of those
 * functions calls the generated `map` of its sort by name, unless the scheme is Mendler-style:
 *
 *     export function cataSyntax<R extends SyntaxSorts>(algs: {
 *       Expr: (layer: SyntaxExprF<R>) => R["Expr"]
 *       Stmt: (layer: SyntaxStmtF<R>) => R["Stmt"]
 *     }): {
 *       Expr: (self: Expr) => R["Expr"]
 *       Stmt: (self: Stmt) => R["Stmt"]
 *     } {
 *       const go = {
 *         Expr: (self: Expr): R["Expr"] => algs.Expr(mapSyntaxExprF<Syntax, R>(self, children)),
 *         Stmt: (self: Stmt): R["Stmt"] => algs.Stmt(mapSyntaxStmtF<Syntax, R>(self, children))
 *       }
 *       // This is the record above, cast to the type that the `map` of a base functor takes. The cast is needed because that
 *       // type is mapped over the keys of a type parameter, and TypeScript cannot check a record against such a type.
 *       const children = go as { [K in keyof R & keyof SyntaxSorts]: (a: Syntax[K]) => R[K] }
 *       return go
 *     }
 *
 * The schemes are the same ones that `schemes.ts` writes for a single type, from the same rows. This module says how
 * the types of a family are written, and writes the body of each scheme. `R` is a record of carriers, and each
 * parameter and each result is a record with one property for each sort.
 */

import {
  arrayOf,
  lambda as arrow,
  block as blockOf,
  type Code,
  call,
  code,
  conditional,
  declare,
  entry,
  loose,
  member,
  objectOf,
  op,
  raw,
  returns,
  variable
} from '../Code.ts'
import { block, type Doc, join, line, list } from '../Doc.ts'
import type { Emitter, Lambda } from '../Emitter.ts'
import type { Declared } from '../lower.ts'
import { fresh } from '../Printer.ts'
import type { Wants } from './baseFunctor.ts'
import { generic } from './common.ts'
import type { Sort } from './family.ts'
import { declareSchemes, hiddenLayer, named, type Scheme, type Side } from './schemes.ts'

/** The family that the schemes are written for, as `family.ts` has declared it. */
export interface Family {
  /** The record that declares the family: `Syntax`. */
  declared: Declared
  /** The sorts of the family, in the order of the properties of the record. */
  sorts: ReadonlyArray<Sort>
  /** The name of the record of base functors: `SyntaxF`. */
  name: string
  /** The name of the constraint of the record of carriers: `SyntaxSorts`. */
  record: string
  /** The name of the type parameter that is the record of carriers: `R`. */
  R: string
  /** The TypeLambda of the record of base functors. */
  lambda: Lambda
  /** True when Covariant is derived for the base functors. Only the Mendler-style schemes are written otherwise. */
  covariant: boolean
  /**
   * The `map` of the base functor of each sort, in the order of `sorts`: `mapSyntaxExprF`. It is empty when
   * `covariant` is false.
   */
  maps: ReadonlyArray<string>
  /** The name of the base functor of the sort under `key`: `SyntaxExprF`. */
  functorOf: (key: string) => string
}

/** Writes the schemes of a family, and the instances that `wants` asks for. */
export function familySchemes(emitter: Emitter, family: Family, wants: Wants): void {
  const { declared, sorts, name, record, R, lambda, covariant, maps, functorOf } = family
  const params = declared.params.map(p => p.name)
  /** The record that declares the family, at its type parameters: `Syntax`. */
  const self = generic(declared.name, params)
  const K = fresh('K', [...params, R])
  /**
   * Writes one entry for each sort: the name of the sort, a colon, and what `write` returns. The caller puts each entry
   * on a line of its own.
   */
  const each = (write: (sort: Sort) => Doc): Array<Doc> => sorts.map(sort => [`${sort.key}: `, write(sort)])
  /**
   * Writes the type that the record `carriers` has for a sort. For a record of carriers it is `R["Expr"]`. For the
   * family itself it is the type of the sort, `Expr`, which is how `Syntax["Expr"]` is declared.
   */
  const at = (carriers: Doc, sort: Sort): Doc =>
    carriers === self ? generic(sort.declared.name, params) : [carriers, `[${JSON.stringify(sort.key)}]`]
  /** Writes the base functor of a sort at a record of carriers: `SyntaxExprF<R>`. */
  const layer = (sort: Sort, carriers: Doc): Doc => [`${functorOf(sort.key)}<`, join(', ', [...params, carriers]), '>']
  const H = fresh('H', [...params, R])
  const R2 = fresh(`${R}2`, [...params, R])
  /**
   * The type parameter that an algebra of a Mendler-style scheme declares: the record of the types of the children.
   * Its constraint mentions the type parameter itself (see `Opaque` in the runtime's `typeclass/CovariantFamily`),
   * which hides the children: TypeScript then accepts only a child of the layer where a `Y["Expr"]` is expected.
   */
  const Y = fresh('Y', [...params, R, H, R2])
  const hidden = (): Doc => [
    `<${Y} extends `,
    emitter.runtimeType('typeclass/CovariantFamily', 'Opaque'),
    `<keyof ${record}, ${Y}>>`
  ]
  const [algs, coalgs, go, children, tail] = ['algs', 'coalgs', 'go', 'children', 'tail'].map(local => variable(local))
  const type = (sort: Sort): Doc => at(self, sort)
  const carrier = (sort: Sort): Doc => at(R, sort)
  /** Writes the `map` of the sort at index `i` with its type arguments: `mapSyntaxExprF<R, R2>`. */
  const map = (i: number, from: Doc, to: Doc): Code => raw([maps[i], '<', join(', ', [...params, from, to]), '>'])
  /**
   * Writes a record with one function for each sort. Each function has a parameter named `x` of the type that `from`
   * writes, and returns the type that `to` writes. `value` writes its body from the sort, the index of the sort, and
   * the parameter.
   */
  const functions = (
    x: string,
    from: (sort: Sort) => Doc,
    to: (sort: Sort) => Doc,
    value: (sort: Sort, i: number, x: Code) => Code
  ): Code =>
    objectOf(
      sorts.map((sort, i) =>
        entry(sort.key, arrow([`(${x}: `, from(sort), '): ', to(sort)], value(sort, i, variable(x))))
      )
    )
  /** Writes the function of a sort in a record of functions: `algs.Expr`. */
  const of = (functions: Code, sort: Sort): Code => member(functions, sort.key)
  /**
   * Declares the record `name` as the record `functions`, cast to the type that the `map` of a base functor takes when
   * the carriers `to` that it maps to are a type parameter: `{ [K in keyof R2 & keyof SyntaxSorts]: (a: R[K]) => R2[K] }`.
   */
  const widened = (name: string, functions: Code, from: Doc, to: string): Array<Code> => [
    raw(
      '// This is the record above, cast to the type that the `map` of a base functor takes. The cast is needed because that'
    ),
    raw(
      '// type is mapped over the keys of a type parameter, and TypeScript cannot check a record against such a type.'
    ),
    declare(
      name,
      op`${functions} as ${raw([`{ [${K} in keyof ${to} & keyof ${record}]: (a: `, from, `[${K}]) => ${to}[${K}] }`])}`
    )
  ]
  /**
   * Writes one side of a function of a Mendler-style scheme, for the sort `K`. For the hidden types it is `Y[K]`, and
   * for a layer of them `SyntaxLayer<Y, K>`.
   */
  const side = (of: Side): Doc =>
    of === hiddenLayer ? generic(`${declared.name}Layer`, [...params, Y, K]) : `${of}[${K}]`
  const runtime = (fn: string): Code => raw(emitter.out.addRuntime(emitter.runtime('Function'), fn, false))
  const same = variable('same')
  /** Declares the record of identity functions that a Mendler-style scheme passes to an algebra or a coalgebra. */
  const identities = declare('same', objectOf(sorts.map(sort => entry(sort.key, runtime('identity')))))
  /**
   * Writes the two declarations of a Mendler-style scheme. The first is the record `name` that the scheme passes as
   * `recur`. Its function of a sort calls the function of that sort in the record `steps`:
   * `(self: Expr): R["Expr"] => steps.Expr(self)`. The second is `steps`, which is what `fns` returns when it is
   * called once, at the family in the place of the hidden types, with `args`: `const steps = algs<Syntax>(go)`. A
   * value of a sort is a layer of its own base functor, so nothing is mapped or copied.
   */
  const staged = (
    name: string,
    steps: string,
    [x, from, to]: [string, (sort: Sort) => Doc, (sort: Sort) => Doc],
    fns: string,
    args: ReadonlyArray<Code>
  ): Array<Code> => [
    declare(
      name,
      functions(x, from, to, (sort, _, x) => call(of(variable(steps), sort), [x]))
    ),
    declare(steps, call(raw(`${fns}<${self}>`), args))
  ]
  const steps = variable('steps')
  const body = (scheme: Scheme, child: Doc, unfolded: Doc): Array<Code> => {
    /** Writes the fold of a sort: the algebra of the sort, applied to the layer with its children mapped. */
    const folded = (sort: Sort, i: number, x: Code): Code =>
      call(of(algs, sort), [call(map(i, self, child), [x, children])])
    switch (scheme) {
      case 'cata':
        return [
          declare('go', functions('self', type, carrier, folded)),
          ...widened('children', go, self, R),
          returns(go)
        ]
      // `para` pairs each child with its result. The record of the pairs is written out with the names of the sorts as
      // its keys, and is not a type parameter, so `map` takes the record of functions without a cast.
      case 'para':
        return [
          declare('go', functions('self', type, carrier, folded)),
          declare(
            'children',
            functions(
              'child',
              type,
              sort => ['[', type(sort), ', ', carrier(sort), ']'],
              (sort, _, x) => arrayOf([x, call(of(go, sort), [x])])
            )
          ),
          returns(go)
        ]
      // `zygo` is a `cata` to the pair of the helper's result and the main result, for each sort. The helper algebras
      // are given only the helper results of the children, and the main algebras are given the pairs.
      case 'zygo': {
        const both = (sort: Sort): Doc => ['readonly [', at(H, sort), ', ', carrier(sort), ']']
        const cata = raw([`cata${declared.name}<`, join(', ', [...params, child]), '>'])
        const steps = functions(
          'layer',
          sort => layer(sort, child),
          both,
          (sort, i, x) =>
            arrayOf([
              call(of(variable('helper'), sort), [call(map(i, child, H), [x, variable('firsts')])]),
              call(of(variable('main'), sort), [x])
            ])
        )
        return [
          declare(
            'first',
            functions(
              'pair',
              both,
              sort => at(H, sort),
              (_sort, _, x) => member(x, 0)
            )
          ),
          ...widened('firsts', variable('first'), child, H),
          declare('go', code`${cata}(${loose(steps)})`),
          returns(functions('self', type, carrier, (sort, _, x) => member(call(of(go, sort), [x]), 1)))
        ]
      }
      // `histo` returns each result (`head`) together with the layer that it was made from (`tail`), in a
      // `CofreeFamily`. An algebra is given a layer of those.
      case 'histo': {
        const cofree = (sort: Sort): Code => objectOf([entry('head', call(of(algs, sort), [tail])), tail])
        return [
          declare(
            'go',
            functions(
              'self',
              type,
              sort => at(child, sort),
              (sort, i, x) => blockOf([declare('tail', call(map(i, self, child), [x, go])), returns(cofree(sort))])
            )
          ),
          returns(functions('self', type, carrier, (sort, _, x) => member(call(of(go, sort), [x]), 'head')))
        ]
      }
      case 'ana':
        return [
          declare(
            'go',
            functions('seed', carrier, type, (sort, i, x) => call(map(i, R, self), [call(of(coalgs, sort), [x]), go]))
          ),
          returns(go)
        ]
      // In `apo`, each child of a layer is a seed of its sort to go on from (`{ seed }`) or a finished value of that
      // sort (`{ done }`).
      case 'apo':
        return [
          declare(
            'go',
            functions('seed', carrier, type, (sort, i, x) =>
              call(map(i, child, self), [call(of(coalgs, sort), [x]), children])
            )
          ),
          declare(
            'children',
            functions(
              'step',
              sort => ['{ seed: ', carrier(sort), ' } | { done: ', type(sort), ' }'],
              type,
              (sort, _, x) =>
                conditional([code`"seed" in ${x}`], [call(of(go, sort), [member(x, 'seed')])], member(x, 'done'))
            )
          ),
          returns(go)
        ]
      // In `futu`, each child of a layer is a seed of its sort or a further layer, whose children are again one or the
      // other (a `FreeFamily`). One call of a coalgebra can therefore make several layers.
      case 'futu': {
        const layerOf = (sort: Sort, x: Code): Code =>
          op`${x}.type === "Pure" ? ${call(of(coalgs, sort), [member(x, 'value')])} : ${member(x, 'layer')}`
        const pure = (x: Code): Code => objectOf([entry('type', raw('"Pure"')), entry('value', x)])
        return [
          declare(
            'go',
            functions(
              'free',
              sort => at(child, sort),
              type,
              (sort, i, x) => call(map(i, child, self), [layerOf(sort, x), go])
            )
          ),
          returns(functions('seed', carrier, type, (sort, _, x) => call(of(go, sort), [pure(x)])))
        ]
      }
      // `hylo` unfolds and folds every sort one layer at a time. It never builds a value of a sort.
      case 'hylo':
        return [
          declare(
            'go',
            functions(
              'seed',
              carrier,
              sort => at(R2, sort),
              (sort, i, x) => call(of(algs, sort), [call(map(i, R, R2), [call(of(coalgs, sort), [x]), children])])
            )
          ),
          ...widened('children', go, R, R2),
          returns(go)
        ]
      // `elgot` is `hylo` with coalgebras that can return the result for a seed, which ends the unfold there.
      case 'elgot': {
        const made = variable('step')
        const folded = (sort: Sort, i: number): Code =>
          call(of(algs, sort), [call(map(i, R, R2), [member(made, 'layer'), children])])
        return [
          declare(
            'go',
            functions(
              'seed',
              carrier,
              sort => at(R2, sort),
              (sort, i, x) =>
                blockOf([
                  declare('step', call(of(coalgs, sort), [x])),
                  returns(conditional([code`"done" in ${made}`], [member(made, 'done')], folded(sort, i)))
                ])
            )
          ),
          ...widened('children', go, R, R2),
          returns(go)
        ]
      }
      // `coelgot` is `hylo` with algebras that are also given the seed that the layer was made from.
      case 'coelgot':
        return [
          declare(
            'go',
            functions(
              'seed',
              carrier,
              sort => at(R2, sort),
              (sort, i, x) =>
                call(of(algs, sort), [arrayOf([x, call(map(i, R, R2), [call(of(coalgs, sort), [x]), children])])])
            )
          ),
          ...widened('children', go, R, R2),
          returns(go)
        ]
      // `chrono` is `futu` and then `histo`, in one pass. It folds each layer that a coalgebra makes as soon as the
      // layer is complete, so an algebra runs once for each node and a coalgebra once for each seed.
      case 'chrono': {
        const layerOf = (sort: Sort, x: Code): Code =>
          op`${x}.type === "Pure" ? ${call(of(coalgs, sort), [member(x, 'value')])} : ${member(x, 'layer')}`
        const cofree = (sort: Sort): Code => objectOf([entry('head', call(of(algs, sort), [tail])), tail])
        return [
          declare(
            'go',
            functions(
              'layer',
              sort => layer(sort, unfolded),
              sort => at(child, sort),
              (sort, i, x) =>
                blockOf([declare('tail', call(map(i, unfolded, child), [x, children])), returns(cofree(sort))])
            )
          ),
          declare(
            'children',
            functions(
              'free',
              sort => at(unfolded, sort),
              sort => at(child, sort),
              (sort, _, x) => call(of(go, sort), [layerOf(sort, x)])
            )
          ),
          returns(
            functions(
              'seed',
              carrier,
              sort => at(R2, sort),
              (sort, _, x) => member(call(of(go, sort), [call(of(coalgs, sort), [x])]), 'head')
            )
          )
        ]
      }
      // A Mendler-style scheme returns the record of functions that its algebras or coalgebras are, and not `go`,
      // whose functions only call them.
      case 'mcata':
        return [...staged('go', 'steps', ['self', type, carrier], 'algs', [go]), returns(steps)]
      // The second record of `mpara` gives a child itself, and that of `mhisto` gives the layer of a child. Both are
      // identity functions, because a child is a value of its sort, so the two schemes have the same body.
      case 'mpara':
      case 'mhisto':
        return [identities, ...staged('go', 'steps', ['self', type, carrier], 'algs', [go, same]), returns(steps)]
      // `mzygo` gives the main algebras the whole helper fold, which is an `mcata`. Each call of one of its functions
      // folds the child from the start.
      case 'mzygo': {
        return [
          ...staged('help', 'helped', ['self', type, sort => at(H, sort)], 'helper', [variable('help')]),
          ...staged('go', 'steps', ['self', type, carrier], 'main', [go, variable('helped')]),
          returns(steps)
        ]
      }
      case 'mana':
        return [...staged('go', 'steps', ['seed', carrier, type], 'coalgs', [go]), returns(steps)]
      // The first record of `mapo` takes a finished value, and that of `mfutu` takes a layer. Both are identity
      // functions.
      case 'mapo':
      case 'mfutu':
        return [identities, ...staged('go', 'steps', ['seed', carrier, type], 'coalgs', [same, go]), returns(steps)]
    }
  }
  declareSchemes(
    emitter,
    {
      declared,
      family: 'Family',
      lambda,
      covariant: covariant ? `${name}Instances.Covariant${lambda.apply}` : undefined,
      identities: identity =>
        list(
          '{',
          sorts.map(sort => [`${sort.key}: `, identity]),
          '}',
          line
        ),
      carriers: { result: R, seed: R, helper: H, refolded: R2, hidden: Y },
      constraint: ` extends ${record}`,
      sorts: [`keyof ${record}`],
      pair: result => `{ [${K} in keyof ${record}]: [${self}[${K}], ${result}[${K}]] }`,
      both: (helper, result) => [
        emitter.runtimeType('typeclass/RecursiveFamily', 'Zipped'),
        `<keyof ${record}, ${helper}, ${result}>`
      ],
      step: seed => `{ [${K} in keyof ${record}]: { seed: ${seed}[${K}] } | { done: ${self}[${K}] } }`,
      alg: (child, result, as = 'algs') => [
        as,
        block(
          '{',
          each(sort => ['(layer: ', layer(sort, child), ') => ', at(result, sort)])
        )
      ],
      coalg: (child, seed) => [
        'coalgs',
        block(
          '{',
          each(sort => ['(seed: ', at(seed, sort), ') => ', layer(sort, child)])
        )
      ],
      elgotCoalg: (seed, result) => [
        'coalgs',
        block(
          '{',
          each(sort => [
            '(seed: ',
            at(seed, sort),
            ') => { done: ',
            at(result, sort),
            ' } | { layer: ',
            layer(sort, seed),
            ' }'
          ])
        )
      ],
      coelgotAlg: (seed, result) => [
        'algs',
        block(
          '{',
          each(sort => ['(pair: [', at(seed, sort), ', ', layer(sort, result), ']) => ', at(result, sort)])
        )
      ],
      passed: (x, from, to) => [`{ [${K} in keyof ${record}]: (${x}: `, side(from), ') => ', side(to), ' }'],
      mendlerAlg: (passed, result, as = 'algs') => [
        as,
        [
          hidden(),
          list('(', passed.map(named), ')'),
          ' => ',
          block(
            '{',
            each(sort => ['(layer: ', layer(sort, Y), ') => ', at(result, sort)])
          )
        ]
      ],
      mendlerCoalg: (passed, seed) => [
        'coalgs',
        [
          hidden(),
          list('(', passed.map(named), ')'),
          ' => ',
          block(
            '{',
            each(sort => ['(seed: ', at(seed, sort), ') => ', layer(sort, Y)])
          )
        ]
      ],
      head: (typeParams, functions, x, from, to) => [
        `<${typeParams.join(', ')}>(`,
        join(', ', functions.map(named)),
        '): ',
        block(
          '{',
          each(sort => [`(${x}: `, at(from, sort), ') => ', at(to, sort)])
        ),
        ' {'
      ],
      body
    },
    wants
  )
}
