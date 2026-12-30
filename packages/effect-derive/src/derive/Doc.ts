/**
 * Generated code before it is laid out: text, and the places where a line may end (Wadler's "A prettier printer",
 * as Prettier has it). A `group` is written on one line when that fits in the width, and otherwise every `line`
 * directly inside it ends one. A `cell` is text that is settled after the code around it is written: the local name
 * of an import, or a variable that turns out to be used once and gives way to its value. What is `late` is the last
 * to have its lines end: a group before it is on one line only when that is so with the late part on that line too.
 * Types are late, so that `f(x) as Kind<F, R>` ends lines between the arguments of `f` before those of `Kind`.
 */
export type Doc = string | ReadonlyArray<Doc> | Cell | Group | Indent | Late | Line

export interface Cell {
  kind: 'cell'
  doc: Doc
}
interface Group {
  kind: 'group'
  doc: Doc
}
interface Indent {
  kind: 'indent'
  doc: Doc
}
interface Late {
  kind: 'late'
  doc: Doc
}
/** `flat` is what stands on one line, and `null` where the line always ends; `broken` is the line break and what is around it. */
interface Line {
  kind: 'line'
  flat: string | null
  broken: string
}

export const cell = (doc: Doc): Cell => ({ kind: 'cell', doc })
export const group = (doc: Doc): Doc => ({ kind: 'group', doc })
export const indent = (doc: Doc): Doc => ({ kind: 'indent', doc })
export const late = (doc: Doc): Doc => ({ kind: 'late', doc })
export const sep = (flat: string | null, broken = '\n'): Doc => ({ kind: 'line', flat, broken })
export const line = sep(' ')
export const soft = sep('')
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
