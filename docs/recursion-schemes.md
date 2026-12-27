Recursion schemes
=================

A recursion scheme separates how a recursive structure is walked from what
is done at each node. You write a function for a single layer, and a scheme
such as `cataExpr` applies it to the whole structure. This page covers the
classes BaseFunctor, Recursive and Corecursive, the schemes in the runtime,
mutually recursive types, families of types and lazy structures. For the other classes, see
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

| Scheme   | Module                  | What it does                                                         |
|:-------- |:----------------------- |:-------------------------------------------------------------------- |
| `cata`   | `typeclass/Recursive`   | Folds bottom-up.                                                     |
| `para`   | `typeclass/Recursive`   | A fold whose steps also see the original substructure.               |
| `histo`  | `typeclass/Recursive`   | A fold whose steps also see every earlier result, as a Cofree.       |
| `hylo`   | `typeclass/Recursive`   | An unfold followed by a fold, without the structure in between.      |
| `ana`    | `typeclass/Corecursive` | Unfolds from a seed.                                                 |
| `apo`    | `typeclass/Corecursive` | An unfold that may stop early with a finished substructure.          |
| `futu`   | `typeclass/Corecursive` | An unfold whose steps may produce several layers at once, as a Free. |

Each has a form with effects in a monad, named with an `M` and in the same
module: `cataM`, `paraM`, `histoM`, `hyloM`, `anaM`, `apoM` and `futuM`. See
[Folds and unfolds with effects](#folds-and-unfolds-with-effects).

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

Every scheme has a form whose steps return their result inside a monad.
It takes the base functor's Traversable and a Monad (`typeclass/Monad`: an
Applicative with `flatMap`), and is the scheme with `map` replaced by
`traverse` and `flatMap`. The runtime has Monads for Option, Identity,
Promise, Task and Effect; `make` in `typeclass/Monad` builds one for
anything else that has a `flatMap`. In Identity each is the scheme without
effects. The order of the effects:

- `cataM` folds the children of a layer left to right, and then runs the
  algebra on the layer.
- `paraM` folds the children left to right, each paired with the child
  itself, and then runs its step on the layer.
- `histoM` folds the children left to right, each to its result and all the
  results below it, and then runs its step on the layer: once for every
  node, as `cataM` does.
- `hyloM` runs the coalgebra at a seed, then the whole of each child from
  left to right, its unfolding and its folding, and then the algebra. The
  effects of the two are interleaved, and no structure is built in between.
- `anaM` runs the coalgebra at a seed, and then unfolds the seeds of the
  layer it gives left to right.
- `apoM` does the same, and has no effect for a position that is a finished
  substructure.
- `futuM` runs the coalgebra at a seed, in one effect for all the layers it
  gives, and then unfolds the seeds in them left to right: in the order of
  the positions of the outermost layer and, within a position, of the
  further layers that it holds.

`hyloM` is the one whose order is a choice. The other reading, every effect
of the unfold and then every effect of the fold, is `cataM` after `anaM`,
and builds the structure. The order here is that of `refoldM` in Haskell's
[data-fix][data_fix] and of `hyloM` in Scala's [Matryoshka][matryoshka].
Matryoshka's `paraM` and `apoM` are defined as the ones here, and it has a
`futuM`; `histoM` is in neither library, and is `cataM` with the results
kept.

The unfolds with effects (`anaM`, `apoM`, `futuM` and `hyloM`) build one
call on another for every layer, so in a monad that runs at once, such as
Identity or Option, a deep enough unfold overflows the stack, as the schemes
without effects do.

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
this directive. This goes through any number of types, as far as it takes
to come back to the one with the directive. The types on the way must all
have the same type parameters and refer to one another at exactly those.

Families of types
-----------------

A family gives every one of its types a layer and a result type of its own.
Declare it as a record that names its types, with `// @family` above it:

```ts
export type Expr =
  | { type: 'Lit'; value: number }
  | { type: 'Var'; name: string }
  | { type: 'Add'; left: Expr; right: Expr }
  | { type: 'Block'; body: Stmt[]; result: Expr }

export type Stmt =
  | { type: 'Let'; name: string; value: Expr }
  | { type: 'Print'; expr: Expr }
  | { type: 'While'; cond: Expr; body: Stmt[] }

// @family
// @derive BaseFunctor, Recursive, Corecursive
export type Syntax = { Expr: Expr; Stmt: Stmt }
```

Each property of the record is a sort: one of the types that the family is
folded at, under the name it has there. The directive is what makes the
record a family, never its shape: without `// @family`, the same lines
derive the base functor of the record itself, as for any type. The sorts
need no directive of their own.

Each sort gets a layer: the sort with every reference to a sort replaced by
a hole for that sort. The holes are the properties of one type parameter,
a record with something for each sort:

```ts
export type SyntaxSorts = { Expr: unknown; Stmt: unknown }

export type SyntaxExprF<R extends SyntaxSorts> =
  | { type: 'Lit'; value: number }
  | { type: 'Var'; name: string }
  | { type: 'Add'; left: R["Expr"]; right: R["Expr"] }
  | { type: 'Block'; body: R["Stmt"][]; result: R["Expr"] }

export type SyntaxStmtF<R extends SyntaxSorts> =
  | { type: 'Let'; name: string; value: R["Expr"] }
  | { type: 'Print'; expr: R["Expr"] }
  | { type: 'While'; cond: R["Expr"]; body: R["Stmt"][] }
```

A sort is its own layer at the family: `Expr` and `SyntaxExprF<Syntax>` are
assignable to each other, with no wrapper and no cast. A layer has the
functions of a type with [a record of holes](types.md#a-record-of-holes),
which take a function for each sort: `mapSyntaxExprF`, `reduceSyntaxExprF`,
`reduceRightLazySyntaxExprF` and `traverseSyntaxExprF`, and the same for
Stmt.

### Folding a family

`cataSyntax` takes an algebra for each sort and gives a fold for each. Say
what each sort folds to, as a record, and everything else is inferred:

```ts
/** An expression is printed on one line, and a statement on one or more. */
type Printed = { Expr: string; Stmt: ReadonlyArray<string> }

const print = cataSyntax<Printed>({
  Expr: layer => {
    switch (layer.type) {
      case 'Lit':
        return String(layer.value)
      case 'Var':
        return layer.name
      case 'Add':
        return `${layer.left} + ${layer.right}`
      case 'Block':
        return `{ ${[...layer.body.flat(), layer.result].join('; ')} }`
    }
  },
  Stmt: layer => {
    switch (layer.type) {
      case 'Let':
        return [`let ${layer.name} = ${layer.value}`]
      case 'Print':
        return [`print(${layer.expr})`]
      case 'While':
        return [`while (${layer.cond}) {`, ...layer.body.flat().map(line => `  ${line}`), '}']
    }
  }
})

print.Expr(expr) // a string
print.Stmt(stmt) // lines
```

In the algebra of Expr, `layer.body` is the lines of each statement and
`layer.left` is a string. The record cannot be left out: the algebras refer
to one another's results, and TypeScript does not work the record out from
what they return. It can also be written on the parameters, as
`(layer: SyntaxExprF<Printed>) => ...` for each algebra. Both forms are
tested on TypeScript 5.6 and 7.

`anaSyntax` is the unfold: a coalgebra for each sort, from a seed to one
layer with seeds in it, and `anaSyntax<{ Expr: number; Stmt: string }>(...)`
says what the seed of each sort is.

`cataSyntax` and `anaSyntax` give a function for each sort, where `cataExpr`
of a single type takes the value first, because a family has several types
to start from.

### The schemes of a family

The runtime has every scheme for a family, in `typeclass/RecursiveFamily`
(`cata`, `para`, `histo`, `hylo`, and `cataM`, `paraM`, `histoM`, `hyloM`)
and `typeclass/CorecursiveFamily` (`ana`, `apo`, `futu`, and `anaM`, `apoM`,
`futuM`). They take the instances that the directive generates, and the
record of result types or of seed types:

```ts
import { para } from '@markandrus/effect-derive-runtime/typeclass/RecursiveFamily'

// The additions whose left side is a literal. layer.left is [Expr, number]: the child and its result.
const count = para(SyntaxInstances.Recursive)<{ Expr: number; Stmt: number }>({
  Expr: layer =>
    layer.type === 'Add' ? (layer.left[0].type === 'Lit' ? 1 : 0) + layer.left[1] + layer.right[1] : 0,
  Stmt: layer => (layer.type === 'Print' ? layer.expr[1] : 0)
})
```

A step of `para` sees a child of each sort paired with the child itself; one
of `histo` sees the result of a child with the layer it was made from, as
`CofreeFamily` in `data/Cofree`; one of `apo` gives `{ seed }` or `{ done }`
with a finished structure of the position's sort; one of `futu` gives a
`FreeFamily` (`data/Free`). The schemes with effects take
`SyntaxFInstances.Traversable` and a Monad, and run their effects in
[the order of the schemes for one type](#folds-and-unfolds-with-effects).
`hylo` and `hyloM` take the instances of the layers alone,
`SyntaxFInstances.Covariant` or `.Traversable`.

`SyntaxFInstances` has a `map` and a `traverse` for each sort. Called on
their own, they do not infer the two records, which are then written out:
`SyntaxFInstances.Covariant.map.Expr<never, never, never, From, To>(layer, f)`.
The generated `mapSyntaxExprF` infers them.

### Even and Odd, both ways

[example/EvenOdd.ts](../example/EvenOdd.ts) has the base functor of Even
alone, and [example/Parity.ts](../example/Parity.ts) declares the two as a
family:

```ts
// @family
// @derive BaseFunctor, Recursive, Corecursive
export type Parity<A> = { Even: Even<A>; Odd: Odd<A> }
```

```ts
// One layer is an Even and the Odd inside it; one result type.
const sum = cataEven<number, number>(even, layer =>
  layer.type === 'Zero' ? 0 : layer.head + layer.tail.head + layer.tail.tail
)

// Each has a layer and a result of its own.
const sums = cataParity<number, { Even: number; Odd: { even: number; odd: number } }>({
  Even: layer => (layer.type === 'Zero' ? 0 : layer.head + layer.tail.even),
  Odd: layer => ({ even: layer.tail, odd: layer.head })
})
```

Use the base functor of one type when the fold is about that type and the
others are only on the way: there is one function to write, and the
instances are the ordinary Recursive and Corecursive. Use a family when the
types fold to different things, when a pass has to start from any of them,
or when a pass handles one sort itself and leaves the others to the `map`
of their layers.

### The rules

- Every property of the record is a sort, and is written as a type alias or
  an interface of yours at the type parameters of the family:
  `{ Expr: Expr<P>; Stmt: Stmt<P> }` in `Syntax<P>`. The sorts have the type
  parameters of the family, and refer to one another at exactly those. The
  layers keep them, before the record: `SqlExprF<P, R>` in
  [example/Sql.ts](../example/Sql.ts), where `P` is a
  [record of holes](types.md#a-record-of-holes).
- A type of yours that is not a sort and leads to one is part of the layers
  that it is in, as it is for a single type: it is copied with the holes in
  it, as `SyntaxF_Body<R>`. To give it a result of its own, make it a sort.
- A sort that no sort refers to is allowed. Its layer has no holes for
  itself, and nothing calls its algebra but its own fold.
- A sort that stands directly in a union next to object types, as in
  `type Table = Named | Select`, cannot be told from them once it is a hole.
  Wrap it in a member with a tag.
- An unlawful position, such as a child that may be absent, is the same
  error as elsewhere, and `// @allow-unlawful` goes above the family.
- Each layer has `reduce`, `reduceRightLazy` and `traverse` when it can. A
  layer that holds a child inside a function that takes parameters, or
  inside a Promise, can be mapped but not folded or traversed, exactly as a
  single type with such a field: that layer has `map` alone, and the other
  layers have everything. `SyntaxFInstances.Traversable` needs the
  `traverse` of every layer, so such a family has `cata` and `ana` but no
  scheme with effects.
- The instances are of `CovariantFamily` and `TraversableFamily`. There is
  no class for the `reduce` of a layer.
- An error is in terms of the family and the sort as you wrote them:
  `In the family Syntax, in Stmt, field "else": ...`.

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

[data_fix]: https://hackage.haskell.org/package/data-fix
[matryoshka]: https://github.com/precog/matryoshka
