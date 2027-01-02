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
 * Builds a {@link Profunctor} for generated code, from a `dimap` whose type arguments are placeholder types. See
 * `makeAt` in `Covariant.ts` for what a placeholder type is and why generated code uses one.
 *
 *     makeAt<HandlerProfunctorTypeLambda>(dimapHandler<"In", "Target", "NewIn", "NewTarget">)
 *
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
  // See the comment on the cast in `makeAt` of `Covariant.ts`.
  make<F>(dimap as DataFirst<F>)
