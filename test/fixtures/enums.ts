// Tags that are members of an enum, which the generated file imports as a value. The enums are only declared, since
// Node.js does not run one: this file and its output are type-checked, and never loaded.

export declare enum Kind {
  Leaf = 'leaf',
  Node = 'node'
}

/** The tag is a member of an enum, which the generated file imports as a value. */
// @derive Foldable
export type ByEnum<A> = { kind: Kind.Leaf; value: A } | { kind: Kind.Node; children: ByEnum<A>[] }

export declare enum Level {
  Low,
  High
}

/** A function is a value, so its property tells the members apart. */
// @derive Contravariant
export type Handler<A> = { on: (a: A) => void; level?: never } | { level: Level; on?: never }
