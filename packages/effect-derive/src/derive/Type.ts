import type { Identifier, Node } from 'ts-morph'
import type { Declared, TParam } from './lower.ts'

/**
 * A type as the generator reads it: lowered once from the user's syntax (`lower.ts`), then substituted into, cut and
 * printed as data. Every node keeps the syntax node it was made from, which is where an error about it is reported.
 *
 * The generator derives the base functor of this type with itself (`Type.derived.ts`), and writes its passes over a
 * type as algebras for `cataType`.
 */
// @derive BaseFunctor, Recursive
export type Type =
  | { kind: 'Param'; node: Node; param: TParam }
  /** `this` in an interface, until the interface is completed for a derivation. */
  | { kind: 'This'; node: Node }
  /**
   * A reference by name. `decl` is what the name resolves to; `target` is set when that is a type alias or an
   * interface, and for a copy that a base functor makes. `id` is the name to import for it.
   */
  | {
      kind: 'Ref'
      node: Node
      name: string
      id: Identifier | undefined
      decl: Node | undefined
      target: Declared | undefined
      args: Array<Type>
    }
  | { kind: 'Object'; node: Node; members: Array<Member> }
  | { kind: 'Tuple'; node: Node; readonly: boolean; elems: Array<Elem> }
  | { kind: 'Array'; node: Node; readonly: boolean; elem: Type }
  | { kind: 'Union'; node: Node; types: Array<Type> }
  | { kind: 'Intersection'; node: Node; types: Array<Type> }
  /** A function type without type parameters of its own. */
  | { kind: 'Fn'; node: Node; params: Array<FnParam>; ret: Type }
  /** `P['K']` */
  | { kind: 'Indexed'; node: Node; object: Type; index: Type }
  | { kind: 'Paren'; node: Node; type: Type }
  /** `null`, `'a'`, `1`, `true`: `value` is what a string literal says. */
  | { kind: 'Literal'; node: Node; text: string; value: string | undefined }
  /** `string`, `undefined`, `never`, `object` and the like. */
  | { kind: 'Keyword'; node: Node; text: string }
  /**
   * Any other syntax: its text, cut at the types directly inside it, so `texts` has one more entry than `types`.
   * `levels` is how tightly each of those binds as written, which is what a type put in its place must match to go
   * without parentheses.
   */
  | { kind: 'Opaque'; node: Node; texts: Array<string>; types: Array<Type>; levels: Array<number> }

export type Member =
  /** `key` is the name as written, with its quotes. `allowed`: an `@allow-unlawful` directive is above its interface. */
  | {
      kind: 'Property'
      node: Node
      name: string
      key: string
      readonly: boolean
      optional: boolean
      type: Type
      allowed: boolean
    }
  | { kind: 'IndexSignature'; node: Node; readonly: boolean; param: string; key: Type; type: Type }
  /** A method, a call signature, a property with a computed name: text around types, as for {@link Type} `Opaque`. */
  | { kind: 'Other'; node: Node; name: string | undefined; texts: Array<string>; types: Array<Type> }

export interface Elem {
  node: Node
  /** The name of a named element, or the empty string. */
  label: string
  rest: boolean
  optional: boolean
  type: Type
}

export interface FnParam {
  node: Node
  /** The name as written, which is a pattern when the parameter is destructured. */
  name: string
  /** The name is an identifier other than `this`, and the parameter has a type. */
  plain: boolean
  rest: boolean
  optional: boolean
  /** `any` for a parameter that is written without a type. */
  type: Type
  typed: boolean
}
