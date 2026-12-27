Recursion schemes
=================

A recursion scheme separates how a recursive structure is walked from what
is done at each node. You write a function for a single layer, and a scheme
such as `cataExpr` applies it to the whole structure. This page covers the
classes BaseFunctor, Recursive and Corecursive, the schemes in the runtime,
mutually recursive types and lazy structures. For the other classes, see
[classes.md](classes.md).

Base functors
-------------

`// @derive BaseFunctor` declares the base functor of a recursive type: the
same type with every recursive occurrence replaced by a new type parameter.
Recursive and Corecursive add what connects the two. A type that does not
refer to itself has a base functor too, one that does not use its new
parameter, and its `cata` applies the algebra once.

```ts
// @derive Functor, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
export type Expr<Ann> =
  | { type: 'Lit'; ann: Ann; value: number }
  | { type: 'Var'; ann: Ann; name: string }
  | { type: 'Neg'; ann: Ann; arg: Expr<Ann> }
  | { type: 'Add'; ann: Ann; args: ReadonlyArray<Expr<Ann>> }
  | { type: 'Let'; ann: Ann; name: string; value: Expr<Ann>; body: Expr<Ann> }
```

The second directive generates

```ts
export type ExprF<Ann, X> =
  | { type: 'Lit'; ann: Ann; value: number }
  | { type: 'Var'; ann: Ann; name: string }
  | { type: 'Neg'; ann: Ann; arg: X }
  | { type: 'Add'; ann: Ann; args: ReadonlyArray<X> }
  | { type: 'Let'; ann: Ann; name: string; value: X; body: X }

export function cataExpr<Ann, B>(self: Expr<Ann>, alg: (layer: ExprF<Ann, B>) => B): B {
  return alg(mapExprF<Ann, Expr<Ann>, B>(self, child => cataExpr<Ann, B>(child, alg)))
}

export function anaExpr<Ann, S>(seed: S, coalg: (seed: S) => ExprF<Ann, S>): Expr<Ann> {
  return mapExprF<Ann, S, Expr<Ann>>(coalg(seed), next => anaExpr<Ann, S>(next, coalg))
}
```

along with `mapExprF`, ExprFTypeLambda and ExprFInstances (Covariant, and
Foldable and Traversable when the type's shape allows them), and two more
members of ExprInstances, Recursive and Corecursive.

Folds and unfolds
-----------------

A fold is one function that handles a single layer, in which the children
have already been replaced by their results. `cataExpr` is the catamorphism
of Expr, which is the name for such a fold over the layers of a base functor,
and `anaExpr` is the anamorphism, the unfold. `cataExpr` comes with Recursive
and `anaExpr` with Corecursive. Annotate the result of the function you
pass, and the rest is inferred:

```ts
type Env = Readonly<Record<string, number>>

const evaluate = (expr: Expr<unknown>): ((env: Env) => number) =>
  cataExpr(expr, (layer): ((env: Env) => number) => env => {
    switch (layer.type) {
      case 'Lit':
        return layer.value
      case 'Var':
        return env[layer.name]
      case 'Neg':
        return -layer.arg(env)
      case 'Add':
        return layer.args.reduce((sum, arg) => sum + arg(env), 0)
      case 'Let':
        return layer.body({ ...env, [layer.name]: layer.value(env) })
    }
  })
```

An unfold goes the other way: its function takes a seed and returns one
layer, with a seed where each child will be.

The schemes
-----------

`cataExpr` is `cata` and `anaExpr` is `ana`, written out for one type. The
other schemes are functions of the instances:

```ts
import { cata, para } from '@markandrus/effect-derive-runtime/typeclass/Recursive'

const size = cata(ExprInstances.Recursive<unknown>())<number>(layer =>
  ExprFInstances.Foldable.reduce(layer, 1, (total, child) => total + child)
)
```

`Recursive<unknown>()` says what the annotations are, which nothing else in
that expression would: write `Recursive<number>()` for an algebra that reads
them.

| Scheme  | Module                  | What it does                                                        |
|:------- |:----------------------- |:------------------------------------------------------------------- |
| `cata`  | `typeclass/Recursive`   | Folds bottom-up.                                                    |
| `para`  | `typeclass/Recursive`   | A fold whose steps also see the original substructure.              |
| `histo` | `typeclass/Recursive`   | A fold whose steps also see every earlier result, as a Cofree.      |
| `cataM` | `typeclass/Recursive`   | A fold with effects in a monad.                                     |
| `hylo`  | `typeclass/Recursive`   | An unfold followed by a fold, without the structure in between.     |
| `ana`   | `typeclass/Corecursive` | Unfolds from a seed.                                                |
| `apo`   | `typeclass/Corecursive` | An unfold that may stop early with a finished substructure.         |
| `futu`  | `typeclass/Corecursive` | An unfold whose steps may produce several layers at once, as a Free. |
| `anaM`  | `typeclass/Corecursive` | An unfold with effects in a monad.                                  |

[test/example/recursion.test.ts](../test/example/recursion.test.ts) has an
evaluator, a pretty-printer written with `para`, Fibonacci with `histo`, and
unfolds; [test/typeclass/schemes.test.ts](../test/typeclass/schemes.test.ts)
has each scheme on a hand-written instance. Recursive is not tied to derived
types: a `number` unrolls into Option, for instance. `hylo` needs only the
base functor's Covariant:

```ts
const factorial = hylo(ListFInstances.Covariant)(
  (layer: ListF<number, number>) => (layer.type === 'Nil' ? 1 : layer.head * layer.tail),
  (n: number): ListF<number, number> => (n === 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 })
)
```

### Free and Cofree

`data/Cofree` and `data/Free` are the types that `histo` and `futu` hand to
their steps.

Folds and unfolds with effects
------------------------------

`cataM` and `anaM` take the base functor's Traversable and a Monad
(`typeclass/Monad`: an Applicative with `flatMap`), and run an algebra or
coalgebra that returns its result inside that monad, children left to
right. The runtime has Monads for Option, Identity, Promise, Task and
Effect; `make` in `typeclass/Monad` builds one for anything else that has a
`flatMap`.

```ts
import * as Option from 'effect/Option'
import { OptionMonad } from '@markandrus/effect-derive-runtime/instances/Option'
import { anaM } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'

// Counts down to zero, and fails on a negative seed.
const countdown = anaM(ListInstances.Corecursive<number>(), ListFInstances.Traversable, OptionMonad)(
  (n: number): Option.Option<ListF<number, number>> =>
    n < 0 ? Option.none() : Option.some(n === 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 })
)
```

The tests use `anaM` with fast-check's Arbitrary as the monad, to generate
recursive values of bounded size.

Mutually recursive types
------------------------

When the recursion goes through other types, each of them gets a copy in
which it is cut as well:

```ts
// @derive BaseFunctor, Recursive, Corecursive
export type Even<A> = { type: 'Zero' } | { type: 'SuccEven'; head: A; tail: Odd<A> }

export type Odd<A> = { type: 'SuccOdd'; head: A; tail: Even<A> }
```

generates `EvenF<A, X>`, whose tail is an `EvenF_Odd<A, X>`, whose tail is
`X`. One layer of Even is then an Even together with the Odd inside it, and
the algebra sees both at once: `layer.tail.tail` is the result for the next
Even. There is one result type, for Even; Odd gets no fold of its own from
this directive. The types of such a family must all have the same type
parameters and refer to one another at exactly those.

Lazy structures
---------------

A recursive position behind a function without parameters makes a structure
lazy, and possibly infinite:

```ts
// @derive Functor, Foldable
// @derive BaseFunctor, Recursive, Corecursive
export type Stream<A> = { head: A; tail: () => Stream<A> }
```

`mapStream` and `anaStream` do no work until a tail is called, so they
work on an infinite stream, and walking the result does not grow the stack.
`reduceRightLazyStream` calls a tail only when its function asks for the rest.
`reduce`, `traverse` and a fold with a strict result visit everything and do
not terminate on one; a fold is lazy when its result is itself a function.
See [example/Stream.ts](../example/Stream.ts), and
[Foldable](classes.md#foldable) for `reduceRightLazy` and the functions built on
it.

What to watch for
-----------------

- **Stack depth.** The schemes recurse, so a structure that is deep enough
  overflows the call stack. [At runtime](types.md#at-runtime) has the
  numbers.
- **Optional children.** A recursive position that is optional, such as
  `else?: Expr<A>`, makes the base functor need `// @allow-unlawful`. See
  [Recursive types with an optional child](types.md#recursive-types-with-an-optional-child).
- **Type parameters.** A type with a base functor can have at most two type
  parameters, because the base functor needs a slot for one more. See
  [TypeLambda](classes.md#typelambda).
- **Errors.** An error about a base functor is in terms of the type as you
  wrote it (`In the base functor of Expr, field "else": ...`), and points at
  the field.
