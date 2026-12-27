export const width = 120

const closers: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>' }

interface Group {
  open: number
  close: number
  /** Positions of the `,` and `;` directly inside the brackets. */
  separators: Array<number>
  /** Positions of the ` ? ` and ` : ` of a conditional expression directly inside the brackets. */
  branches: Array<number>
  inner: Array<Group>
}

/**
 * The bracket pairs of one line of code that are closed on that line, outermost first, and the positions of the
 * ` | ` outside them all. `undefined` when the brackets do not match up, which is the sign to leave the line alone.
 */
function groups(line: string): { top: Array<Group>; bars: Array<number> } | undefined {
  const top: Array<Group> = []
  const bars: Array<number> = []
  const stack: Array<Group> = []
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    const current = stack.at(-1)
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < line.length && line[i] !== c; i++) if (line[i] === '\\') i++
    } else if (c in closers) {
      stack.push({ open: i, close: -1, separators: [], branches: [], inner: [] })
    } else if (c === '>' && line[i - 1] === '=') {
      // The arrow of a function.
    } else if (c === ')' || c === ']' || c === '}' || c === '>') {
      // A closing bracket whose opening one is on an earlier line.
      if (current == null) continue
      if (closers[line[current.open]] !== c) return undefined
      current.close = i
      stack.pop()
      ;(stack.at(-1)?.inner ?? top).push(current)
    } else if (c === ',' || c === ';') {
      current?.separators.push(i)
    } else if (line.startsWith(' ? ', i) || line.startsWith(' : ', i)) {
      current?.branches.push(i)
    } else if (line.startsWith(' | ', i) && current == null) {
      bars.push(i)
    }
  }
  return { top, bars }
}

/**
 * The group to break: the longest one that there is a way to break, looking inside the others only when there is
 * none. Angle brackets are the last resort.
 */
function breakable(all: Array<Group>, line: string): Group | undefined {
  const rank = (group: Group): number => (line[group.open] === '<' ? 0 : line.length) + group.close - group.open
  const candidates = all.toSorted((a, b) => rank(b) - rank(a))
  return (
    candidates.find(group => group.separators.length > 0 || (line[group.open] === '(' && group.branches.length > 0)) ??
    candidates.map(group => breakable(group.inner, line)).find(found => found != null)
  )
}

function split(text: string, at: Array<number>, keep: number): Array<string> {
  const parts: Array<string> = []
  let from = 0
  for (const i of at) {
    parts.push(text.slice(from, i + keep).trim())
    from = i + keep
  }
  parts.push(text.slice(from).trim())
  return parts.filter(part => part !== '')
}

/**
 * Break a line that is too long: a union type into one member per line, and otherwise the longest brackets with
 * something to break at into one item per line, or one branch of a conditional expression per line. Only spaces
 * become line breaks, and only inside brackets or before a `|`, so what the code means stays the same.
 */
function fit(line: string): Array<string> {
  if (line.length <= width) return [line]
  const text = line.trimStart()
  // What is broken inside a branch of a conditional or a member of a union lines up with it, not with its `?` or `|`.
  const indent = ' '.repeat(line.length - text.length + (/^[?:|] /.test(text) ? 2 : 0))
  const start = line.slice(0, line.length - text.length)
  const found = groups(text)
  if (found == null) return [line]

  const alias = /^(export )?type [^=]+= /.exec(text)?.[0]
  const bars = alias == null ? [] : found.bars.map(i => i - alias.length).filter(i => i >= 0)
  if (alias != null && bars.length > 0) {
    const members = split(text.slice(alias.length), bars, 0).map(member => member.replace(/^\| ?/, ''))
    return [
      start + alias.trimEnd(),
      ...members.filter(member => member !== '').flatMap(member => fit(`${indent}  | ${member}`))
    ]
  }

  const group = breakable(found.top, text)
  if (group == null) return [line]
  const head = start + text.slice(0, group.open + 1)
  const inside = text.slice(group.open + 1, group.close)
  const tail = text.slice(group.close)
  const at = (positions: Array<number>): Array<number> => positions.map(i => i - group.open - 1)

  if (group.separators.length === 0) {
    const [test, ...branches] = split(inside, at(group.branches), 0)
    const lines = branches.flatMap(branch => fit(`${indent}  ${branch}`))
    lines[lines.length - 1] += tail
    return [...fit(head + test), ...lines]
  }
  const items = split(inside, at(group.separators), 1)
  // In a type or a block, a line break separates as well as a `;` does, unless the next line starts with a bracket.
  const tidy = (item: string, i: number): string =>
    item.endsWith(';') && /^[\w$'"]/.test(items[i + 1] ?? '') ? item.slice(0, -1) : item
  return [...fit(head), ...items.flatMap((item, i) => fit(`${indent}  ${tidy(item, i)}`)), ...fit(indent + tail)]
}

/** Lay out generated code so that no line is longer than it has to be. */
export function layout(code: string): string {
  return code
    .split('\n')
    .flatMap(line => fit(line))
    .join('\n')
}
