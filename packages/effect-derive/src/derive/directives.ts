import { type InterfaceDeclaration, type SourceFile, SyntaxKind, type TypeAliasDeclaration } from 'ts-morph'
import { DeriveError, type Place } from './errors.ts'

type Decl = TypeAliasDeclaration | InterfaceDeclaration

/**
 * Returns the comments directly above a declaration, starting with the one nearest to it. A blank line ends the block:
 * the comments above the blank line are not returned.
 */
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
 * Returns the text after `// @tag` for each line comment with that tag directly above a declaration, in the order
 * written. For the line `// @derive Covariant over A` and the tag `derive`, the text is `Covariant over A`. Block
 * comments, JSDoc included, are skipped.
 */
export function readDirectives(decl: Decl, tag: string): Array<string> {
  const re = new RegExp(`^//\\s*@${tag}\\b(.*)$`)
  return commentsAbove(decl)
    .flatMap(comment => re.exec(comment.text)?.[1].trim() ?? [])
    .reverse()
}

/** The classes that are over one type parameter. */
export const singleClasses = ['TypeLambda', 'Covariant', 'Contravariant', 'Invariant', 'Foldable', 'Traversable']
/**
 * The classes that an `@instance` directive can supply an instance for: the classes over one type parameter, except
 * `TypeLambda`.
 */
export const instanceClasses = singleClasses.filter(cls => cls !== 'TypeLambda')
/** The classes that can also be derived over several type parameters at once: `// @derive Covariant over A, B`. */
export const keyedClasses = ['Covariant', 'Foldable', 'Traversable']
/** The classes that are over two type parameters. */
export const pairClasses = ['Bicovariant', 'Profunctor', 'Bifoldable', 'Bitraversable'] as const
export type PairClass = (typeof pairClasses)[number]
/** The classes of a recursive type: its base functor, and the recursion schemes that fold and unfold it. */
export const baseClasses = ['BaseFunctor', 'Recursive', 'Corecursive']
/**
 * The classes that a directive with `for` can derive for a base functor over two things at once: type parameters of
 * the type itself, and the children. `// @derive Bifoldable for ExprF` gives `bireduceExprF`.
 */
export const forPairClasses = ['Bicovariant', 'Bifoldable', 'Bitraversable'] as const
export type ForPairClass = (typeof forPairClasses)[number]
/**
 * The classes that a directive with `for` can derive for a base functor: `// @derive Traversable for SplitF`.
 * Covariant, Foldable and Traversable are over the children of the base functor, or with `over`, over type parameters
 * of the type itself.
 */
export const forClasses = [...keyedClasses, ...forPairClasses]

/** Other names that a directive may use for a class. */
const aliases: Record<string, string> = { Functor: 'Covariant', Bifunctor: 'Bicovariant' }

/** The directive that marks a record type as a family of types. Each property of the record is a sort. */
export const familyTag = 'family'

const tags = ['derive', 'instance', 'discriminator', 'allow-unlawful', familyTag]

/**
 * The syntax kinds of string and template literals. A line inside one of them that looks like a directive is text, not
 * a directive.
 */
const literals = new Set<SyntaxKind | undefined>([
  SyntaxKind.StringLiteral,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.TemplateHead,
  SyntaxKind.TemplateMiddle,
  SyntaxKind.TemplateTail
])

/**
 * A parsed `@derive` directive. For `// @derive Bifunctor for EntriesF over A, B`, `classes` is `['Bicovariant']`,
 * `for` is `EntriesF`, `over` is `['A', 'B']` and `as` is undefined.
 */
export interface DeriveTag {
  /** The classes, by their own names: `Functor` is listed as `Covariant`. */
  classes: Array<string>
  /**
   * The name after `for`: the generated type that the classes are derived for, which is the base functor of the
   * declaration. For a family, it is the record of the base functors of its sorts. Without `for`, the classes are
   * derived for the declaration itself.
   */
  for: string | undefined
  /**
   * The names of the type parameters after `over`. There is one name, two names for a class that is over two type
   * parameters, or several names to derive over all of them at once.
   */
  over: Array<string> | undefined
  /**
   * The name after `as`. It replaces the name of the type in the exported names: with `as TheseLeft`, the instances are
   * `TheseLeftInstances`.
   */
  as: string | undefined
}

/**
 * One class of an `@instance` directive. A directive that names several classes gives one `InstanceTag` for each. For
 * `// @instance Covariant Pair over X from "./boxes.ts#First"`, `cls` is `Covariant`, `typeName` is `Pair`, `over` is
 * `X`, `module` is `./boxes.ts` and `exportName` is `First`.
 */
export interface InstanceTag {
  cls: string
  typeName: string
  over: string | undefined
  module: string
  exportName: string
}

/**
 * Parses the text after `// @derive`. Throws when the text does not have the form of a directive, or names a class that
 * does not exist.
 */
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
      `Unknown class "${cls}" in @derive${meant == null ? '.' : `; did you mean ${meant}?`} The classes are Covariant (or Functor), Contravariant, Invariant, Foldable, Traversable, TypeLambda, Bicovariant (or Bifunctor), Bifoldable, Bitraversable, Profunctor, BaseFunctor, Recursive and Corecursive`,
      at
    )
  }
  return { classes, for: match[2], over: match[3]?.split(/\s*,\s*/), as: match[4] }
}

/**
 * Parses the text after `// @instance`, and returns one tag for each class that it names. The export that the directive
 * names has to be an instance of every one of those classes: one object with the methods of each.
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

/**
 * Returns the edit distance between two strings. It is used to suggest the name that a misspelled one was meant to be.
 */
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
 * Returns an error for every directive of a file that would otherwise be ignored without a word:
 *
 * - a directive that cannot be parsed
 * - a tag that is nearly the name of a known one, such as `@dervie`
 * - `// @family` above a declaration that has no `// @derive BaseFunctor`
 * - a directive that is not directly above a type alias or an interface at the top level of the file
 * - a directive in a block comment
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
