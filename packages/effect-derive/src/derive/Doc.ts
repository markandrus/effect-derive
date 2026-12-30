/**
 * Generated code before it is laid out. A `Doc` is text together with the places where a line may end, and
 * {@link render} decides which of those lines do end so that the code fits the width. The design is Wadler's
 * "A prettier printer", in the form that Prettier uses.
 *
 * A string is text that is written as it is, and an array is its documents one after the other. The other cases are
 * described on {@link Cell}, {@link Group}, {@link Indent}, {@link Late} and {@link Line}.
 */
export type Doc = string | ReadonlyArray<Doc> | Cell | Group | Indent | Late | Line

/**
 * Text that is decided after the code around it has been written. Assigning to `doc` changes what is rendered. The
 * generator uses a cell for the local name of an import, and for a variable that turns out to be used only once and
 * is then replaced by its value.
 */
export interface Cell {
  kind: 'cell'
  doc: Doc
}

/**
 * A part of the code that is written on one line when it fits in the width. When it does not fit, every {@link Line}
 * directly inside the group ends its line. A line inside a nested group is decided by that group.
 */
interface Group {
  kind: 'group'
  doc: Doc
}

/** A part of the code whose lines, after the first, start two columns further in. */
interface Indent {
  kind: 'indent'
  doc: Doc
}

/**
 * A part of the code that breaks its lines only after the code before it has broken its own. When {@link render}
 * checks whether a group fits on one line, it measures the late part that follows the group as if it were on that
 * line too.
 *
 * Types are late. In `f(x) as Kind<F, R>`, the lines end between the arguments of `f` before they end between the
 * arguments of `Kind`.
 */
interface Late {
  kind: 'late'
  doc: Doc
}

/**
 * A place where a line may end. `flat` is the text that is written when the line does not end there, and it is `null`
 * for a line that always ends. `broken` is the text that is written when the line does end: the line break, with
 * whatever comes before and after it.
 */
interface Line {
  kind: 'line'
  flat: string | null
  broken: string
}

/** A {@link Cell} that starts out as `doc`. */
export const cell = (doc: Doc): Cell => ({ kind: 'cell', doc })
/** A {@link Group}: `doc` on one line when it fits. */
export const group = (doc: Doc): Doc => ({ kind: 'group', doc })
/** An {@link Indent}: `doc` with its later lines indented by two columns. */
export const indent = (doc: Doc): Doc => ({ kind: 'indent', doc })
/** A {@link Late} part: `doc` breaks its lines after the code before it does. */
export const late = (doc: Doc): Doc => ({ kind: 'late', doc })
/** A {@link Line} that is written as `flat` when the line does not end, and as `broken` when it does. */
export const sep = (flat: string | null, broken = '\n'): Doc => ({ kind: 'line', flat, broken })
/** A space, or a line break. */
export const line = sep(' ')
/** Nothing, or a line break. */
export const soft = sep('')
/** A line break, always. */
export const hard = sep(null)
/** Between the members of an object type and the statements of a block: a line break separates as well as a `;`. */
export const semi = sep('; ')

export function join(separator: Doc, docs: ReadonlyArray<Doc>): Array<Doc> {
  return docs.flatMap((doc, i) => (i === 0 ? [doc] : [separator, doc]))
}

/** Items between brackets, separated by commas: on one line, or one to a line. `pad` is the space inside braces. */
export function list(open: Doc, items: ReadonlyArray<Doc>, close: Doc, pad: Doc = soft): Doc {
  if (items.length === 0) return [open, close]
  return group([open, indent([pad, join([',', line], items)]), pad, close])
}

/** The members of an object type between braces: on one line, or one to a line. */
export function braces(members: ReadonlyArray<Doc>): Doc {
  return group(['{', indent([line, join(semi, members)]), line, '}'])
}

/** A call. Its arguments are one to a line when they do not fit on one, unless one of them is a block already. */
export function call(fn: Doc, args: ReadonlyArray<Doc>): Doc {
  return args.some(breaks) ? [fn, '(', join(', ', args), ')'] : [fn, list('(', args, ')')]
}

/** `(test ? then : test ? then : otherwise)`, which has one `then` for each test. */
export function cond(tests: ReadonlyArray<Doc>, thens: ReadonlyArray<Doc>, otherwise: Doc): Doc {
  const branches = tests.map((_, i) => [line, '? ', indent(thens[i]), line, ': ', indent(tests[i + 1] ?? otherwise)])
  return group(['(', tests[0], indent(branches), ')'])
}

/**
 * A function from its type parameters to the brace that opens its body. The parameters are one to a line when the
 * whole, with the type of the result, does not fit on one.
 */
export function signature(typeParams: ReadonlyArray<Doc>, params: ReadonlyArray<Doc>, result: Doc): Doc {
  const inside = group(['(', indent([soft, join([',', line], params)]), soft, '): ', result, ' {'])
  return [list('<', typeParams, '>'), inside]
}

/** Each of `items` followed by a comma, but for the last. */
export function commas(items: ReadonlyArray<Doc>): Array<Doc> {
  return items.map((item, i) => (i === items.length - 1 ? item : [item, ',']))
}

/** Lines between braces, each on its own. */
export function block(head: Doc, lines: ReadonlyArray<Doc>, close: Doc = '}'): Doc {
  return [head, indent(lines.map(statement => [hard, statement])), hard, close]
}

export function isArray(doc: Doc): doc is ReadonlyArray<Doc> {
  return Array.isArray(doc)
}

/** The document on one line. A line that always ends is a line break. */
export function text(doc: Doc): string {
  if (typeof doc === 'string') return doc
  if (isArray(doc)) return doc.map(text).join('')
  return doc.kind === 'line' ? (doc.flat ?? '\n') : text(doc.doc)
}

/** How often a cell occurs in a document. */
export function count(doc: Doc, target: Cell): number {
  if (typeof doc === 'string' || (!isArray(doc) && doc.kind === 'line')) return 0
  if (isArray(doc)) return doc.reduce((n: number, inner) => n + count(inner, target), 0)
  return (doc === target ? 1 : 0) + count(doc.doc, target)
}

/** Whether a document has a line that always ends, and so cannot be written on one line. */
export function breaks(doc: Doc): boolean {
  return text(doc).includes('\n')
}

type Item = [indent: number, flat: boolean, doc: Doc]

/** Whether `next`, and what follows it up to the next line break, fits in `room` columns. */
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

/** Lays a document out as text. A group is written on one line when that fits in `width` columns. */
export function render(doc: Doc, width = 120): string {
  let out = ''
  let column = 0
  const stack: Array<Item> = [[0, false, doc]]
  for (let item = stack.pop(); item != null; item = stack.pop()) {
    const [by, flat, doc] = item
    if (typeof doc === 'string') {
      out += doc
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
      out += doc.flat
      column += doc.flat.length
    } else {
      const [before, after] = doc.broken.split('\n')
      // A space before the line break is left out.
      let end = out.length
      while (out[end - 1] === ' ') end--
      out = `${out.slice(0, end)}${before}\n${' '.repeat(by)}${after}`
      column = by + after.length
    }
  }
  return out
}
