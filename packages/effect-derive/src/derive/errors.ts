import { Node, type SourceFile } from 'ts-morph'

/** A place in a source file: a node, or a position, for what is not a node, such as a comment. */
export type Place = Node | { sourceFile: SourceFile; pos: number }

/** `, field "a.b"` for a node that is, or is inside, the field `b` of the field `a`; nothing outside of any field. */
export function fieldPath(node: Node): string {
  const names = [node, ...node.getAncestors()].filter(Node.isPropertySignature).map(field => {
    const name = field.getNameNode()
    return Node.isStringLiteral(name) ? name.getLiteralValue() : field.getName()
  })
  return names.length === 0 ? '' : `, field "${names.reverse().join('.')}"`
}

export class DeriveError extends Error {
  /** The message without the location that `message` ends with. */
  readonly reason: string
  /** The absolute path of the source file the error is in, when it is about a place in one. */
  readonly file: string | undefined
  /** The line the error is at, counted from 1. */
  readonly line: number | undefined
  /** The column the error is at, counted from 1. */
  readonly column: number | undefined

  /** `within` is the base functor that the place is in a copy of, which the message then begins with. */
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

/** What a run throws: every error found in the files given, which is also what its message lists. */
export class DeriveErrors extends Error {
  readonly errors: ReadonlyArray<DeriveError>

  constructor(errors: ReadonlyArray<DeriveError>) {
    super(errors.map(error => error.message).join('\n'))
    this.name = 'DeriveErrors'
    this.errors = errors
  }
}

/** The type has a legal shape, but the requested class cannot be derived for it. */
export class Unsupported extends DeriveError {}
