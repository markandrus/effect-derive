import { type InterfaceDeclaration, type SourceFile, SyntaxKind, type TypeAliasDeclaration } from 'ts-morph'
import { DeriveError, type Place } from './errors.ts'

type Decl = TypeAliasDeclaration | InterfaceDeclaration

/** The comments directly above a declaration, last first. A blank line ends the block. */
function commentsAbove(decl: Decl): Array<{ pos: number; text: string }> {
  const out: Array<{ pos: number; text: string }> = []
  const text = decl.getSourceFile().getFullText()
  let next = decl.getStart()
  for (const range of decl.getLeadingCommentRanges().toReversed()) {
    if (text.slice(range.getEnd(), next).split('\n').length > 2) break
    next = range.getPos()
    out.push({ pos: next, text: range.getText() })
  }
  return out
}

/**
 * What follows `// @tag` in each such line of the comments directly above a declaration, in order. JSDoc and other
 * block comments among them are skipped.
 */
export function readDirectives(decl: Decl, tag: string): Array<string> {
  const re = new RegExp(`^//\\s*@${tag}\\b(.*)$`)
  return commentsAbove(decl)
    .flatMap(comment => re.exec(comment.text)?.[1].trim() ?? [])
    .reverse()
}

/**
 * The classes over one type parameter, those of them that can also be derived over several at once, the
 * classes over two type parameters, and those of a recursive type.
 */
export const singleClasses = ['TypeLambda', 'Covariant', 'Contravariant', 'Invariant', 'Foldable', 'Traversable']
export const instanceClasses = singleClasses.filter(cls => cls !== 'TypeLambda')
export const keyedClasses = ['Covariant', 'Foldable', 'Traversable']
export const pairClasses = ['Bicovariant', 'Profunctor']
export const baseClasses = ['BaseFunctor', 'Recursive', 'Corecursive']
/** The classes that `for` can ask of a base functor: the first three over its children, the last over them and the type's own parameters. */
export const forClasses = ['Covariant', 'Foldable', 'Traversable', 'Bicovariant']

/** Other names a class may be asked for by. */
const aliases: Record<string, string> = { Functor: 'Covariant', Bifunctor: 'Bicovariant' }

/** The directive that says a record is a family of types: each of its properties is a sort. */
export const familyTag = 'family'

const tags = ['derive', 'instance', 'discriminator', 'allow-unlawful', familyTag]

const literals = new Set<SyntaxKind | undefined>([
  SyntaxKind.StringLiteral,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.TemplateHead,
  SyntaxKind.TemplateMiddle,
  SyntaxKind.TemplateTail
])

export interface DeriveTag {
  classes: Array<string>
  /** The generated type that the classes are for, in place of the declaration below: its base functor. */
  for: string | undefined
  /** One type parameter, two for the classes that are over two, or several to derive over at once. */
  over: Array<string> | undefined
  as: string | undefined
}

/** One class of an `@instance` directive. A directive that names several classes gives one of these for each. */
export interface InstanceTag {
  cls: string
  typeName: string
  over: string | undefined
  module: string
  exportName: string
}

/** `text` is what follows `@derive`. */
export function parseDeriveTag(text: string, at: Place): DeriveTag {
  const match =
    /^([\w$]+(?:\s*,\s*[\w$]+)*)(?:\s+for\s+([\w$]+))?(?:\s+over\s+([\w$]+(?:\s*,\s*[\w$]+)*))?(?:\s+as\s+([\w$]+))?$/.exec(
      text
    )
  if (match == null) {
    throw new DeriveError(
      `Cannot parse "${`// @derive ${text}`.trim()}"; expected: // @derive <Class>, ... [for <Name>] [over <Param>, ...] [as <Name>]`,
      at
    )
  }
  const known = [...singleClasses, ...pairClasses, ...baseClasses]
  const classes = match[1].split(/\s*,\s*/).map(cls => aliases[cls] ?? cls)
  for (const cls of classes) {
    if (known.includes(cls)) continue
    const meant = [...known, ...Object.keys(aliases)].find(name => distance(cls.toLowerCase(), name.toLowerCase()) <= 2)
    throw new DeriveError(
      `Unknown class "${cls}" in @derive${meant == null ? '.' : `; did you mean ${meant}?`} The classes are Covariant (or Functor), Contravariant, Invariant, Foldable, Traversable, TypeLambda, Bicovariant (or Bifunctor), Profunctor, BaseFunctor, Recursive and Corecursive`,
      at
    )
  }
  return { classes, for: match[2], over: match[3]?.split(/\s*,\s*/), as: match[4] }
}

/**
 * `text` is what follows `@instance`. The export is an instance of every class the directive names: an object that
 * has the methods of each.
 */
export function parseInstanceTag(text: string, at: Place): Array<InstanceTag> {
  const match =
    /^(\w+(?:\s*,\s*\w+)*)\s+([\w$]+)(?:\s+over\s+([\w$]+))?\s+from\s+["']([^"'#]+)#([\w$]+(?:\.[\w$]+)*)["']$/.exec(
      text
    )
  if (match == null) {
    throw new DeriveError(
      `Cannot parse "${`// @instance ${text}`.trim()}"; expected: // @instance <Class>, ... <Type> [over <Param>] from "<module>#<export>"`,
      at
    )
  }
  return match[1].split(/\s*,\s*/).map(name => {
    const cls = aliases[name] ?? name
    if (!instanceClasses.includes(cls)) {
      throw new DeriveError(
        `Unknown class "${name}" in @instance. An instance can be supplied for ${instanceClasses.join(', ')}`,
        at
      )
    }
    return { cls, typeName: match[2], over: match[3], module: match[4], exportName: match[5] }
  })
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    row = next
  }
  return row[b.length]
}

/**
 * The directives of a file that would otherwise be passed over in silence: one that is not where directives are
 * read, one that cannot be parsed, and a tag that is nearly the name of one.
 */
export function checkDirectives(sourceFile: SourceFile, decls: ReadonlyArray<Decl>): Array<DeriveError> {
  const errors: Array<DeriveError> = []
  const attempt = (run: () => void): void => {
    try {
      run()
    } catch (error) {
      if (!(error instanceof DeriveError)) throw error
      errors.push(error)
    }
  }

  const read = new Set<number>()
  for (const decl of decls) {
    let family: Place | undefined
    let base = false
    for (const { pos, text } of commentsAbove(decl)) {
      read.add(pos)
      const match = /^\/\/\s*@([\w-]+)(.*)$/.exec(text)
      if (match == null) continue
      const [, tag, rest] = match
      const at = { sourceFile, pos }
      if (tag === 'derive') {
        attempt(() => {
          if (parseDeriveTag(rest.trim(), at).classes.includes('BaseFunctor')) base = true
        })
      } else if (tag === familyTag) {
        family = at
        if (rest.trim() !== '') {
          errors.push(new DeriveError(`Cannot parse "${text}"; expected: // @${familyTag}, with nothing after it`, at))
        }
      } else if (tag === 'instance') attempt(() => parseInstanceTag(rest.trim(), at))
      else if (tag === 'discriminator') {
        if (!/^\s+\S+$/.test(rest)) {
          errors.push(new DeriveError(`Cannot parse "${text}"; expected: // @discriminator <property>`, at))
        }
      } else if (tag === 'allow-unlawful') {
        if (rest.trim() !== '') {
          errors.push(
            new DeriveError(`Cannot parse "${text}"; expected: // @allow-unlawful, with nothing after it`, at)
          )
        }
      } else {
        const meant = tags.find(known => distance(tag, known) <= 2)
        if (meant != null) errors.push(new DeriveError(`Unknown directive "@${tag}"; did you mean "@${meant}"?`, at))
      }
    }
    if (family != null && !base) {
      errors.push(
        new DeriveError(
          `"// @${familyTag}" above ${decl.getName()} does nothing by itself. It tells the line "// @derive BaseFunctor" (with Recursive and Corecursive, if wanted) that the record is a family, and that line is missing`,
          family
        )
      )
    }
  }

  const source = sourceFile.getFullText()
  const inLiteral = (pos: number): boolean => literals.has(sourceFile.getDescendantAtPos(pos)?.getKind())
  const known = tags.join('|')
  for (const match of source.matchAll(new RegExp(`^[ \\t]*(//[ \\t]*@(?:${known})(?![\\w-]).*)$`, 'gm'))) {
    const pos = match.index + match[0].indexOf('//')
    if (read.has(pos) || inLiteral(pos)) continue
    errors.push(
      new DeriveError(
        `"${match[1].trim()}" is not read: a directive goes on the lines directly above a type alias or an interface at the top level of the file, with no blank line in between`,
        { sourceFile, pos }
      )
    )
  }
  for (const match of source.matchAll(/\/\*[\s\S]*?\*\//g)) {
    const tag = new RegExp(`(?:^/\\*+|\\n[ \\t]*\\*?)[ \\t]*@(${known})(?![\\w-])`).exec(match[0])
    if (tag == null || inLiteral(match.index)) continue
    errors.push(
      new DeriveError(
        `@${tag[1]} in a block comment is not read; write the directive as a line comment: // @${tag[1]} ...`,
        { sourceFile, pos: match.index + tag.index + tag[0].indexOf('@') }
      )
    )
  }
  return errors
}
