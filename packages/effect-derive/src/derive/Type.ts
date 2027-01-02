import type { Identifier, Node } from 'ts-morph'
import type { Declared, TParam } from './lower.ts'

/**
 * The generator's own representation of a TypeScript type. `lower.ts` builds it from the user's syntax, once. From then
 * on the generator works on this tree as data: it substitutes type arguments into it, cuts its recursion for a base
 * functor, and prints it. Every node keeps the syntax node that it was made from, so that an error about the node is
 * reported at the right place in the source.
 *
 * The generator derives the base functor of this type with itself (see `Type.derived.ts`). `lower.ts` builds a type
 * with the generated `anaType`, and the passes over a type are algebras for the generated `cataType`.
 */
// @derive BaseFunctor, Recursive, Corecursive
// @derive Covariant, Foldable for TypeF
export type Type =
  /** A type parameter, written by its name: `A`. */
  | { kind: 'Param'; node: Node; param: TParam }
  /**
   * The type `this` in an interface. It is replaced by the interface itself when the declaration is completed (see
   * `Declared.body` in `lower.ts`).
   */
  | { kind: 'This'; node: Node }
  /**
   * A reference to a type by name, with its type arguments: `Option<A>`.
   *
   * - `decl` is the declaration that the name resolves to.
   * - `target` is set when that declaration is a type alias or an interface. It is also set for a reference to the
   *   copy of a type that the recursion of a base functor goes through, such as `EvenF_Odd<A, X>` (see
   *   `Emitter/cut.ts`). Such a reference has no `decl` and no `id`, because the generated file declares the copy
   *   itself.
   * - `id` is the identifier to import for the name. For a qualified name it is the leftmost one: `O` in `O.Option<A>`.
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
  /** An indexed access type: `P['Column']`. */
  | { kind: 'Indexed'; node: Node; object: Type; index: Type }
  | { kind: 'Paren'; node: Node; type: Type }
  /**
   * A literal type: `null`, `'a'`, `1`, `true`. `text` is its source text. `value` is the string that a string literal
   * stands for, and is undefined for the other literals.
   */
  | { kind: 'Literal'; node: Node; text: string; value: string | undefined }
  /** A keyword type: `string`, `undefined`, `never`, `object` and so on. */
  | { kind: 'Keyword'; node: Node; text: string }
  /**
   * Any other syntax, such as a conditional type or `keyof A`. It is kept as its source text, cut at the types directly
   * inside it. `texts` are the pieces of text and `types` are the types between them, so `texts` has one more entry
   * than `types`: for `keyof A` they are `['keyof ', '']` and `[A]`.
   *
   * `level` is how tightly the whole type binds (see `levelOf` in `lower.ts`): 3 for `keyof A`, so it is written as
   * `(keyof A)[]` in an array. The level is stored here and not read from `node`, because a type that replaces a type
   * parameter gets the `node` of that type parameter.
   *
   * `levels[i]` is how tightly `types[i]` binds as it is written. A type that is put in place of `types[i]` needs
   * parentheses when it binds less tightly than that.
   *
   * `query` is set for a type query, such as `typeof config.port`. It is the identifier of the value that the query
   * starts from: `config`. The generated file imports that value, and may write it under another name (see
   * `queryName` in `Printer/vocabulary.ts`).
   */
  | {
      kind: 'Opaque'
      node: Node
      level: number
      texts: Array<string>
      types: Array<Type>
      levels: Array<number>
      query: Identifier | undefined
    }

export type Member =
  /**
   * A property with a plain name. `name` is the name itself, and `key` is the name as it is written in the source, with
   * its quotes when it has them: `a-b` and `'a-b'`. `allowed` is true when the declaration that declares the property
   * has an `@allow-unlawful` directive. For an inherited property, that is the declaration it is inherited from.
   */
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
  /**
   * Any other member: a method, a call signature, or a property with a computed name. It is kept as text around the
   * types inside it, like the `Opaque` case of {@link Type}.
   */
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
  /** The name as written. For a destructured parameter it is the whole pattern, such as `{ a, b }`. */
  name: string
  /**
   * Whether the generated code can write the parameter out again: its name is an identifier other than `this`, and it
   * has a type.
   */
  plain: boolean
  rest: boolean
  optional: boolean
  /** The type of the parameter. It is `any` for a parameter that is written without a type. */
  type: Type
  typed: boolean
}
