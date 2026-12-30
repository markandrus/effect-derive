/**
 * The Profunctor type class: a type that takes values of one parameter in and gives values of another out, like a
 * function. `dimap` adapts both ends at once.
 *
 * Effect has no Profunctor class. The name comes from Haskell.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'

/**
 * A type class for types that take values of one type parameter in and give values of another out, like a function.
 * `dimap(self, f, g)` converts each input with `f` before `self` receives it, and converts each output of `self`
 * with `g`.
 *
 *     // `handler` is a Handler<string, number>, and `adapted` is a Handler<Request, string>.
 *     const adapted = HandlerInstances.Profunctor.dimap(handler, (request: Request) => request.body, n => String(n))
 *
 * The input parameter is the `In` of the TypeLambda, and the output parameter is the `Target`.
 *
 * Laws:
 *
 * - Identity: `dimap(x, a => a, b => b)` equals `x`.
 * - Composition: `dimap(dimap(x, f1, g1), f2, g2)` equals `dimap(x, c => f1(f2(c)), b => g2(g1(b)))`. `f` composes
 *   as in `contramap`, and `g` as in `map`.
 */
export interface Profunctor<F extends TypeLambda> extends TypeClass<F> {
  readonly dimap: {
    <C, A, B, D>(f: (c: C) => A, g: (b: B) => D): <O, E>(self: Kind<F, A, O, E, B>) => Kind<F, C, O, E, D>
    <A, O, E, B, C, D>(self: Kind<F, A, O, E, B>, f: (c: C) => A, g: (b: B) => D): Kind<F, C, O, E, D>
  }
}

type DataFirst<F extends TypeLambda> = <A, O, E, B, C, D>(
  self: Kind<F, A, O, E, B>,
  f: (c: C) => A,
  g: (b: B) => D
) => Kind<F, C, O, E, D>

/**
 * Builds a {@link Profunctor} from a `dimap` that takes the structure first. Use this to write an instance by hand:
 *
 *     const FnProfunctor = make<FnTypeLambda>((self, f, g) => ({ run: c => g(self.run(f(c))) }))
 */
export const make = <F extends TypeLambda>(dimap: DataFirst<F>): Profunctor<F> => ({ dimap: dual(3, dimap) })

/**
 * Builds a {@link Profunctor} for generated code. Use {@link make} for an instance that you write by hand.
 *
 * `makeAt` takes a `dimap` whose type arguments are already filled in with placeholder types. A placeholder type is a
 * string literal type that stands for any type. Generated code fills them in like this:
 *
 *     makeAt<HandlerProfunctorTypeLambda>(dimapHandler<"In", "Target", "NewIn", "NewTarget">)
 *
 * With the placeholders in place, the compiler compares two concrete function types and has nothing to infer. That
 * keeps large generated files quick to type-check. See "Generated files" in the README.
 *
 * `"In"`, `"Out2"`, `"Out1"` and `"Target"` stand for the TypeLambda's parameters of the same names.
 * `"NewIn"` stands for the type that `f` takes, and `"NewTarget"` for the type that `g` returns.
 *
 * @internal
 */
export const makeAt = <F extends TypeLambda>(
  dimap: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    f: (r: 'NewIn') => 'In',
    g: (a: 'Target') => 'NewTarget'
  ) => Kind<F, 'NewIn', 'Out2', 'Out1', 'NewTarget'>
): Profunctor<F> =>
  // The cast is safe. Generated code passes a generic function with the placeholder types filled in, and a generic
  // function works the same way for every choice of type arguments.
  make<F>(dimap as DataFirst<F>)
