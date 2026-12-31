import { cataDoc, type DocF, paraDoc, reduceDocF } from './Doc.derived.ts'

/**
 * Generated code before it is laid out. A `Doc` is text plus the places where a line may end. {@link render} chooses
 * which of those places become line breaks, so that the code fits the width. The design is Wadler's "A prettier
 * printer", in the form that Prettier uses.
 *
 * A string is written as it is. An array is its documents, one after the other. The other cases are {@link Cell},
 * {@link Group}, {@link Indent}, {@link Late} and {@link Line}.
 *
 * The generator derives the base functor of this type with itself (see `Doc.derived.ts`). {@link text} and
 * {@link count} are algebras for the generated `cataDoc` and `paraDoc`.
 */
// @derive BaseFunctor, Recursive
// @derive Covariant, Foldable for DocF
export type Doc = string | ReadonlyArray<Doc> | Cell | Group | Indent | Late | Line

/**
 * A placeholder whose text can be set after the code around it has been written. Assigning to `doc` changes what is
 * rendered. The generator uses a cell for the local name of an import, which is only known when the file is complete.
 * It also uses one for a variable: when the variable turns out to be used only once, its value replaces it.
 */
export interface Cell {
  kind: 'cell'
  doc: Doc
}

/**
 * A part of the code that is written on one line when it fits in the width. When it does not fit, every {@link Line}
 * directly inside the group becomes a line break. A line inside a nested group is decided by that nested group.
 *
 * For example, `list('(', ['a', 'b'], ')')` is a group. It is rendered as `(a, b)` when that fits, and otherwise as
 *
 *     (
 *       a,
 *       b
 *     )
 */
interface Group {
  kind: 'group'
  doc: Doc
}

/** Indents the line breaks inside `doc` by two more columns. The text before the first line break stays where it is. */
interface Indent {
  kind: 'indent'
  doc: Doc
}

/**
 * A part of the code that breaks its lines only after the code before it has broken its own. When {@link render} checks
 * whether a group fits on one line, it measures a late part that follows the group as if that part stayed on the same
 * line.
 *
 * Types are late. In `f(x) as Kind<F, R>`, the line breaks go between the arguments of `f` before they go between the
 * arguments of `Kind`.
 */
interface Late {
  kind: 'late'
  doc: Doc
}

/**
 * A place where a line may end. The {@link Group} around it decides whether the line ends there.
 *
 * - `flat` is the text that is written when the line does not end here. It is `null` for a line that always ends (see
 *   {@link hard}).
 * - `broken` is the text that is written when the line does end here. It contains the line break, `\n`, and may have
 *   text before or after it. The text after the line break comes after the indentation of the new line.
 *
 * {@link line} is `{ flat: ' ', broken: '\n' }`: a space, or a line break. Between the members of a union the generator
 * uses `{ flat: ' | ', broken: '\n| ' }`. A union is then `A | B` on one line, and has a `|` at the start of each line
 * when it does not fit:
 *
 *     | A
 *     | B
 */
export interface Line {
  kind: 'line'
  flat: string | null
  broken: string
}

/** Makes a {@link Cell} whose text is `doc` to begin with. */
export const cell = (doc: Doc): Cell => ({ kind: 'cell', doc })
/** Makes a {@link Group}: `doc` is written on one line when it fits. */
export const group = (doc: Doc): Doc => ({ kind: 'group', doc })
/** Makes an {@link Indent}: the line breaks inside `doc` are indented by two more columns. */
export const indent = (doc: Doc): Doc => ({ kind: 'indent', doc })
/** Makes a {@link Late} part: `doc` breaks its lines only after the code before it has. */
export const late = (doc: Doc): Doc => ({ kind: 'late', doc })
/** Makes a {@link Line}. It is written as `flat` when the line does not end there, and as `broken` when it does. */
export const sep = (flat: string | null, broken = '\n'): Doc => ({ kind: 'line', flat, broken })
/** A {@link Line} that is a space, or a line break. */
export const line = sep(' ')
/** A {@link Line} that is nothing, or a line break. */
export const soft = sep('')
/** A {@link Line} that is always a line break. */
export const hard = sep(null)
/**
 * Separates the members of an object type, or the statements of a block, when they are written between braces: `; ` on
 * one line, or a line break. No `;` is written before a line break, because the line break separates them already.
 */
export const semi = sep('; ')

/** Returns `docs` with `separator` between every two of them. */
export function join(separator: Doc, docs: ReadonlyArray<Doc>): Array<Doc> {
  return docs.flatMap((doc, i) => (i === 0 ? [doc] : [separator, doc]))
}

/**
 * Writes `items` between the brackets `open` and `close`, separated by commas. The items are on one line when they fit,
 * and otherwise one to a line. `pad` goes just inside each bracket: pass {@link line} to get `{ a, b }` instead of
 * `{a, b}`.
 */
export function list(open: Doc, items: ReadonlyArray<Doc>, close: Doc, pad: Doc = soft): Doc {
  if (items.length === 0) return [open, close]
  return group([open, indent([pad, join([',', line], items)]), pad, close])
}

/**
 * Writes the members of an object type between braces: `{ a: A; b: B }` on one line when they fit, and otherwise one
 * member to a line.
 */
export function braces(members: ReadonlyArray<Doc>): Doc {
  return group(['{', indent([line, join(semi, members)]), line, '}'])
}

/**
 * Writes the call `fn(args)`. Arguments that do not fit on one line are written one to a line. When an argument already
 * spans several lines (a block, for example), the arguments stay on the line of the call instead.
 */
export function call(fn: Doc, args: ReadonlyArray<Doc>): Doc {
  return args.some(breaks) ? [fn, '(', join(', ', args), ')'] : [fn, list('(', args, ')')]
}

/**
 * Writes a chain of conditional expressions in parentheses: `(test ? then : test ? then : otherwise)`. `thens[i]` is
 * the result for `tests[i]`.
 */
export function cond(tests: ReadonlyArray<Doc>, thens: ReadonlyArray<Doc>, otherwise: Doc): Doc {
  const branches = tests.map((_, i) => [line, '? ', indent(thens[i]), line, ': ', indent(tests[i + 1] ?? otherwise)])
  return group(['(', tests[0], indent(branches), ')'])
}

/**
 * Writes the signature of a function, from its type parameters to the `{` that opens its body:
 * `<A, B>(self: List<A>, f: (a: A) => B): List<B> {`. When the parameters and the result type do not fit on one line,
 * the parameters are written one to a line.
 */
export function signature(typeParams: ReadonlyArray<Doc>, params: ReadonlyArray<Doc>, result: Doc): Doc {
  const inside = group(['(', indent([soft, join([',', line], params)]), soft, '): ', result, ' {'])
  return [list('<', typeParams, '>'), inside]
}

/** Adds a comma after each of `items` except the last. */
export function commas(items: ReadonlyArray<Doc>): Array<Doc> {
  return items.map((item, i) => (i === items.length - 1 ? item : [item, ',']))
}

/** Writes a block: `head`, then each of `lines` on a line of its own, indented, then `close` on its own line. */
export function block(head: Doc, lines: ReadonlyArray<Doc>, close: Doc = '}'): Doc {
  return [head, indent(lines.map(statement => [hard, statement])), hard, close]
}

/** Returns whether a document, or one layer of a document, is an array. */
export function isArray<X>(doc: DocF<X>): doc is ReadonlyArray<X> {
  return Array.isArray(doc)
}

/** Returns a document as text on one line, whatever its width. A {@link hard} line is still a line break. */
export function text(doc: Doc): string {
  return cataDoc<string>(doc, layer => {
    if (typeof layer === 'string') return layer
    if (isArray(layer)) return layer.join('')
    return layer.kind === 'line' ? (layer.flat ?? '\n') : layer.doc
  })
}

/** Counts how many times a cell occurs in a document. */
export function count(doc: Doc, target: Cell): number {
  // The algebra compares each child of a layer with the cell, and adds the count from inside the child. The document
  // is put in an array so that the document itself is a child too.
  return paraDoc<number>([doc], layer =>
    reduceDocF(layer, 0, (n, [child, inside]) => n + (child === target ? 1 : 0) + inside)
  )
}

/** Returns whether a document contains a {@link hard} line. Such a document cannot be written on one line. */
export function breaks(doc: Doc): boolean {
  return text(doc).includes('\n')
}

/**
 * An entry of the stack that {@link render} works through: the indentation in columns, whether the group around the
 * document is on one line, and the document.
 */
type Item = [indent: number, flat: boolean, doc: Doc]

/**
 * Returns whether `next` fits in `room` columns, together with the text that follows it up to the next place where a
 * line ends. `rest` is the stack of items that follow `next`, with the nearest one last.
 */
function fits(next: Item, rest: ReadonlyArray<Item>, room: number): boolean {
  const stack = [next]
  for (let at = rest.length; room >= 0; ) {
    const item = stack.pop() ?? rest[--at]
    if (item == null) return true
    const [by, flat, doc] = item
    if (typeof doc === 'string') room -= doc.length
    else if (isArray(doc)) for (let i = doc.length - 1; i >= 0; i--) stack.push([by, flat, doc[i]])
    else if (doc.kind !== 'line') stack.push([by, flat || doc.kind === 'late', doc.doc])
    else if (!flat || doc.flat == null) return true
    else room -= doc.flat.length
  }
  return false
}

/**
 * Lays a document out as text. A group is written on one line when it fits in `width` columns.
 *
 * The text is kept as the lines that are finished and the line that is being written. A line break reads and cuts the
 * end of the text, and on one string for a whole file that would copy the file at every line break.
 */
export function render(doc: Doc, width = 120): string {
  const finished: Array<string> = []
  let current = ''
  let column = 0
  const stack: Array<Item> = [[0, false, doc]]
  for (let item = stack.pop(); item != null; item = stack.pop()) {
    const [by, flat, doc] = item
    if (typeof doc === 'string') {
      current += doc
      column += doc.length
    } else if (isArray(doc)) {
      for (let i = doc.length - 1; i >= 0; i--) stack.push([by, flat, doc[i]])
    } else if (doc.kind === 'cell' || doc.kind === 'late') {
      stack.push([by, flat, doc.doc])
    } else if (doc.kind === 'indent') {
      stack.push([by + 2, flat, doc.doc])
    } else if (doc.kind === 'group') {
      stack.push([by, flat || (!breaks(doc.doc) && fits([by, true, doc.doc], stack, width - column)), doc.doc])
    } else if (flat && doc.flat != null) {
      current += doc.flat
      column += doc.flat.length
    } else {
      const [before, after] = doc.broken.split('\n')
      // Drop the spaces that would end up at the end of the line.
      let end = current.length
      while (current[end - 1] === ' ') end--
      finished.push(`${current.slice(0, end)}${before}\n`)
      current = `${' '.repeat(by)}${after}`
      column = by + after.length
    }
  }
  return finished.join('') + current
}
