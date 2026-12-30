import { Node, type SourceFile } from 'ts-morph'

/**
 * A location in a source file. It is a node, or a file and a character position for something that has no node, such as
 * a comment.
 */
export type Place = Node | { sourceFile: SourceFile; pos: number }

/**
 * Returns the part of an error message that names the property a node is in, or the empty string when the node is not
 * inside any property. The node may be the property itself. Nested properties are joined with dots: for a node inside
 * `b` in `{ a: { b: string } }`, the result is `, field "a.b"`.
 */
export function fieldPath(node: Node): string {
  const names = [node, ...node.getAncestors()].filter(Node.isPropertySignature).map(field => {
    const name = field.getNameNode()
    return Node.isStringLiteral(name) ? name.getLiteralValue() : field.getName()
  })
  return names.length === 0 ? '' : `, field "${names.reverse().join('.')}"`
}

/** An error in the user's source. It has the location of the error when the error is about a place in a file. */
export class DeriveError extends Error {
  /**
   * The message without the location. `message` is `reason`, followed by a line `    at file:line:column` when the
   * error has a location.
   */
  readonly reason: string
  /**
   * The absolute path of the source file that the error is in. `undefined` when the error is not about a place in a
   * file.
   */
  readonly file: string | undefined
  /** The line of the error, counted from 1. */
  readonly line: number | undefined
  /** The column of the error, counted from 1. */
  readonly column: number | undefined

  /**
   * Pass `within` when `at` is in a type that a base functor is generated from. The message then starts by naming the
   * base functor and the property: `In the base functor of Expr, field "args": ...`.
   */
  constructor(reason: string, at?: Place, within?: { where(at: Node): string }) {
    let file: string | undefined
    let position: { line: number; column: number } | undefined
    if (at != null) {
      if (within != null && Node.isNode(at)) reason = `In ${within.where(at)}${fieldPath(at)}: ${reason}`
      const sourceFile = Node.isNode(at) ? at.getSourceFile() : at.sourceFile
      file = sourceFile.getFilePath()
      position = sourceFile.getLineAndColumnAtPos(Node.isNode(at) ? at.getStart() : at.pos)
    }
    super(position == null ? reason : `${reason}\n    at ${file}:${position.line}:${position.column}`)
    this.name = 'DeriveError'
    this.reason = reason
    this.file = file
    this.line = position?.line
    this.column = position?.column
  }
}

/** Thrown by a run. It holds every error found in the files of the run, and its message lists all of them. */
export class DeriveErrors extends Error {
  readonly errors: ReadonlyArray<DeriveError>

  constructor(errors: ReadonlyArray<DeriveError>) {
    super(errors.map(error => error.message).join('\n'))
    this.name = 'DeriveErrors'
    this.errors = errors
  }
}

/** Thrown when a type can be analysed, but the requested class cannot be derived for it. */
export class Unsupported extends DeriveError {}
