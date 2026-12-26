import type { Node } from 'ts-morph'

import type { Decl, Derivation, Target } from '../Shape.ts'
import type { DeriveError } from '../analyze.ts'

export type Class = 'Covariant' | 'Foldable' | 'Traversable'

export const methods = { Covariant: 'map', Foldable: 'reduce', Traversable: 'traverse' } as const

/**
 * Generates the function that maps, reduces or traverses one type. The emitter decides everything else: names,
 * imports, which instance a referenced type resolves to, TypeLambdas, base functors and the exported objects. A
 * backend decides only how the function's body walks the type's {@link Derivation.shape}, and so how it recurses.
 */
export interface Backend {
  /**
   * The source text of the function named `ctx.name`, with these parameters:
   *
   * - Covariant: `(self, f)`
   * - Foldable: `(self, b, f)`
   * - Traversable: `(F)`, returning a function of `(self, f)`
   *
   * It may be followed by other functions it needs, whose names it reserves with `ctx.declare`. For a shape it
   * cannot handle it throws a DeriveError. It never falls back to something with other properties without saying so:
   * where the code it generates falls short of what the backend is for, it says where and why with `ctx.warn`.
   *
   * A backend may also generate a function in other variants, which it asks for by name with `ctx.ensure` and
   * `Derived.variant`; `ctx.variant` then says which one this call is for, and the parameters are the backend's own
   * business. The empty variant is the function described above.
   */
  emit(cls: Class, ctx: Context): string
  /**
   * Members to add to a derived Recursive or Corecursive instance: the base functor's function for `cls`, in the
   * variant named. A member whose class the base functor does not have is left out.
   */
  readonly schemeMembers?: ReadonlyArray<SchemeMember>
}

export interface SchemeMember {
  /** The name of the member, for example `mapKK`. */
  member: string
  on: ReadonlyArray<'Recursive' | 'Corecursive'>
  cls: Class
  variant: string
}

/** What a backend may ask of the emitter while it generates one function. */
export interface Context {
  /** The name of the function to define, for example `mapList`. */
  readonly name: string
  /** Which variant of the function this is; empty for the one the instance holds. */
  readonly variant: string
  /** The type the function is for, and its shape with respect to the type parameter it is over. */
  readonly d: Derivation
  /** A type parameter name that the type's own parameters, and earlier calls, do not use. */
  typeParam(base: string): string
  /** A name for a local variable that nothing else in this function uses. */
  local(base: string): string
  /** The type at `node` as written. Whatever it names is imported. */
  inText(node: Node): string
  /** The type at `node` with the type parameter the function is over replaced by `replacement`. */
  outText(node: Node, replacement: string): string
  /** What stands behind a referenced type. Has no effect on the generated file until `expr` or `ensure` is called. */
  resolve(cls: Class, target: Target, node: Node): Resolved
  /**
   * Generate the function of one of the file's types, unless it exists already, and return its name. With `variant`,
   * the backend is called for that variant of it.
   */
  ensure(cls: Class, d: Derivation, variant?: string): string
  /** Reserve the name of another private function that the returned text defines. */
  declare(name: string): void
  /** Import `name` from `module`. */
  import(module: string, name: string, typeOnly?: boolean): void
  /** The module specifier of a module of this package's runtime, for example of `typeclass/Applicative`. */
  runtime(module: string): string
  /**
   * Report something about the generated code that its user should know, at `node`. The run goes on and returns the
   * warning with the output, unless the `strict` option is set: then this throws it, as a DeriveError.
   */
  warn(message: string, node: Node): void
}

export type Resolved =
  /**
   * An instance object: from an `@instance` directive, from the output of another file of the run, or a built-in
   * one (`builtin` is then `Array`, `ReadonlyArray`, `Record` or `Option`). `expr` imports it and returns an
   * expression for it. `derived` is there for the second of these: the generator wrote that instance, in this run.
   * With neither `builtin` nor `derived`, nothing is known about what the instance does.
   */
  | { kind: 'instance'; builtin: string | undefined; derived?: Derived; expr: () => string }
  /** One of the file's own types, to be derived as a private function. */
  | { kind: 'local'; d: Derivation }
  /** Nothing; `error` says how to supply an instance. */
  | { kind: 'unknown'; error: DeriveError }

/** The functions behind an instance that another file of the run derives, with the same backend. */
export interface Derived {
  /** Whether the type the instance is for refers to `decl`, directly or through other types. */
  refersTo(decl: Decl): boolean
  /**
   * Have that file's output export its function for the type in the variant named, import it here and return the
   * name it has here.
   */
  variant(variant: string): string
}
