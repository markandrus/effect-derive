// Unions that involve enums.
//
// The enums are declared with `declare enum`, because Node.js cannot run an enum in a TypeScript file. This file and
// its generated file are therefore type-checked and never loaded.

export declare enum Kind {
  Leaf = 'leaf',
  Node = 'node'
}

/**
 * The tag `kind` is a member of the enum `Kind`. The generated code compares the tag with `Kind.Leaf` and
 * `Kind.Node`, so the generated file imports `Kind` as a value and not only as a type.
 */
// @derive Foldable
export type ByEnum<A> = { kind: Kind.Leaf; value: A } | { kind: Kind.Node; children: ByEnum<A>[] }

export declare enum Level {
  Low,
  High
}

/**
 * The union has no tag. `on` holds a function in the first member and is absent in the second, so the generated code
 * tells the members apart by whether `self.on` is `undefined`.
 */
// @derive Contravariant
export type Handler<A> = { on: (a: A) => void; level?: never } | { level: Level; on?: never }
