import { cataCode, paraCode, reduceCodeF } from './Code.derived.ts'
import { braces, type Cell, type Doc, block as docBlock, group, hard, indent, join, line, list } from './Doc.ts'
import { fit, type Printed, weave } from './lower.ts'

/**
 * The body of a generated function before it is written as a {@link Doc}: its expressions and its statements, as a
 * tree. The printers in `Printer/` build a `Code` from a `Shape`, and {@link written} converts it to a `Doc`.
 *
 * A `Doc` only knows where its lines may end. A `Code` also knows what kind of syntax it is. The functions in this
 * file use that to answer the questions that the printers ask about the code they have built:
 *
 * - {@link written} puts an expression in parentheses where its position needs them. An arrow function gets them as
 *   a branch of a conditional expression, and an object literal gets them as the body of an arrow function.
 * - {@link named} decides whether a value gets a local name or is written in place.
 * - {@link isPath} and {@link mentions} are the facts that {@link named} decides from.
 *
 * The generator derives the base functor of this type with itself (see `Code.derived.ts`). The functions in this file
 * are algebras for the generated `cataCode` and `paraCode`.
 */
// @derive BaseFunctor, Recursive
// @derive Covariant, Foldable for CodeF
export type Code = Expression | Statement

type Expression = Name | Member | Tokens | Call | Arrow | Conditional | List | Let
type Statement = Assign | Declare | Return | Guarded | If | Switch | Block

/** A variable, or a keyword that is written like one: `self`, `x1`, `undefined`. */
export interface Name {
  kind: 'Name'
  name: string
  /**
   * The cell that is written in place of `name`, for a variable whose name is decided when the file is complete (see
   * `Out.parameter`). `name` is then the name that the variable asks for.
   */
  late?: Cell
}

/**
 * A property of an object, or an element of a tuple when `name` is a number: `self.a`, `self["my-field"]`, `self[0]`.
 */
interface Member {
  kind: 'Member'
  object: Code
  name: string | number
}

/**
 * Code that is written from fixed texts with expressions in between, as a template literal is. It is the form for
 * everything that has no case of its own: `typeof x === "string"`, `self.a as Leaf<A>`, `...rest`.
 *
 * `texts` has one more entry than `holes`. `level` is how tightly the whole binds (see {@link levels}).
 */
interface Tokens {
  kind: 'Tokens'
  level: number
  texts: ReadonlyArray<Doc>
  holes: ReadonlyArray<Hole>
}

/** One expression inside a {@link Tokens}. It is put in parentheses when it binds less tightly than `level`. */
interface Hole {
  code: Code
  level: number
}

/** A call: `f(self.a)`. The arguments are on one line when they fit, and otherwise one to a line. */
interface Call {
  kind: 'Call'
  fn: Code
  args: ReadonlyArray<Code>
}

/**
 * An arrow function. `head` is everything before the arrow: `x1`, or `(a: B)`, or `([v1, v2]): Expr<B>`. The body is
 * an expression, or a {@link Block} of statements.
 */
interface Arrow {
  kind: 'Arrow'
  head: Doc
  body: Code
}

/**
 * A chain of conditional expressions, in parentheses: `(test ? then : test ? then : otherwise)`. `thens[i]` is the
 * result for `tests[i]`.
 */
interface Conditional {
  kind: 'Conditional'
  tests: ReadonlyArray<Code>
  thens: ReadonlyArray<Code>
  otherwise: Code
}

/** An object literal (`{ ...self, a: f(self.a) }`) or an array literal (`[v1, ...v2]`). */
interface List {
  kind: 'List'
  of: 'object' | 'array'
  items: ReadonlyArray<Code>
}

/**
 * A value with a local name, for the expression `body` that mentions it. It is written as a function that is called
 * on the spot: `(x1 => body)(value)`. Only {@link named} makes this node, when the value needs the name.
 */
interface Let {
  kind: 'Let'
  name: string
  value: Code
  body: Code
}

/** The statement `name = value`. */
interface Assign {
  kind: 'Assign'
  name: string
  value: Code
}

/** The statement `const name = value`. */
interface Declare {
  kind: 'Declare'
  name: string
  value: Code
}

/** The statement `return value`. */
interface Return {
  kind: 'Return'
  value: Code
}

/**
 * A `for` loop, or an `if` statement without an `else`. `head` is the part before the body: `for (const x1 of
 * self.items)`. A body of one statement that fits on one line is written after the head. Any other body is written
 * between braces.
 *
 *     for (const a of self.items) b = f(b, a)
 */
interface Guarded {
  kind: 'Guarded'
  head: Code
  body: ReadonlyArray<Code>
}

/**
 * An `if` statement whose branches are always written between braces. `otherwise` is the `else` branch, and it is
 * empty when there is none. With `chained`, the `else` branch is one `if` statement, and it is written as `else if`.
 */
interface If {
  kind: 'If'
  test: Code
  then: ReadonlyArray<Code>
  otherwise: ReadonlyArray<Code>
  chained: boolean
}

/** A `switch` statement on `subject`. */
interface Switch {
  kind: 'Switch'
  subject: Code
  clauses: ReadonlyArray<Clause>
}

/** One clause of a {@link Switch}: its `case` labels, each one complete (`case "Lit":`), and its statements. */
interface Clause {
  labels: ReadonlyArray<Doc>
  body: ReadonlyArray<Code>
}

/**
 * Statements between braces. A block that is not `hard` is written on one line when it fits, as in `{ const r1 =
 * self.get(); return f(r1) }`. A `hard` block has every statement on a line of its own.
 */
interface Block {
  kind: 'Block'
  body: ReadonlyArray<Code>
  hard: boolean
}

/**
 * How tightly an expression binds, which decides where it needs parentheses. An arrow function binds least. An
 * expression with an operator at the top, such as `self.a as Leaf<A>`, is next. Everything else is `primary`: a
 * name, a call, a literal, or code that is already in parentheses.
 */
const levels = { arrow: 0, operator: 1, primary: 2 } as const

// Building code -------------------------------------------------------------------------------------------------------
//
// Each function below makes one case of `Code`, which is described on its type above. A function has a comment of its
// own only where it does more than fill in the case.

export const variable = (name: string, late?: Cell): Name =>
  late == null ? { kind: 'Name', name } : { kind: 'Name', name, late }
/** Makes a {@link Member}: `object.name`, or `object[name]` for a number or for a name that is not an identifier. */
export const member = (object: Code, name: string | number): Code => ({ kind: 'Member', object, name })
/** Makes code from a `Doc` that is written as it is, such as the name of an imported function or a type. */
export const raw = (doc: Doc): Code => ({ kind: 'Tokens', level: levels.primary, texts: [doc], holes: [] })
export const call = (fn: Code, args: ReadonlyArray<Code>): Code => ({ kind: 'Call', fn, args })
export const lambda = (head: Doc, body: Code): Code => ({ kind: 'Arrow', head, body })
export const conditional = (tests: ReadonlyArray<Code>, thens: ReadonlyArray<Code>, otherwise: Code): Code => ({
  kind: 'Conditional',
  tests,
  thens,
  otherwise
})
/** Makes an object literal from its entries (see {@link entry}). */
export const objectOf = (items: ReadonlyArray<Code>): Code => ({ kind: 'List', of: 'object', items })
export const arrayOf = (items: ReadonlyArray<Code>): Code => ({ kind: 'List', of: 'array', items })
export const assign = (name: string, value: Code): Code => ({ kind: 'Assign', name, value })
export const declare = (name: string, value: Code): Code => ({ kind: 'Declare', name, value })
export const returns = (value: Code): Code => ({ kind: 'Return', value })
export const guarded = (head: Code, body: ReadonlyArray<Code>): Code => ({ kind: 'Guarded', head, body })
export const ifElse = (
  test: Code,
  then: ReadonlyArray<Code>,
  otherwise: ReadonlyArray<Code> = [],
  chained = false
): Code => ({ kind: 'If', test, then, otherwise, chained })
export const switchOn = (subject: Code, clauses: ReadonlyArray<Clause>): Code => ({ kind: 'Switch', subject, clauses })
export const block = (body: ReadonlyArray<Code>, hard = true): Code => ({ kind: 'Block', body, hard })

/** An expression in a template of {@link code} that is never put in parentheses (see {@link loose}). */
interface Loose {
  loose: Code
}

/**
 * Marks an expression in a template of {@link code} as one that needs no parentheses there, whatever it is: an
 * argument of a call, or the value of a property.
 */
export const loose = (code: Code): Loose => ({ loose: code })

const template =
  (level: number) =>
  (strings: TemplateStringsArray, ...parts: ReadonlyArray<Code | Loose | string>): Code => {
    const texts = [strings[0]]
    const holes: Array<Hole> = []
    parts.forEach((part, i) => {
      if (typeof part === 'string') texts.push(`${texts.pop()}${part}${strings[i + 1]}`)
      else {
        holes.push('loose' in part ? { code: part.loose, level: levels.arrow } : { code: part, level: levels.primary })
        texts.push(strings[i + 1])
      }
    })
    return { kind: 'Tokens', level, texts, holes }
  }

/**
 * Makes {@link Tokens} from a template literal. An expression in the template is put in parentheses unless it is
 * `primary`, or marked with {@link loose}. A string in the template is written as it is.
 *
 *     code`(${x} as Omit<typeof ${x}, "o">)`
 *
 * The code that `code` makes is `primary`: the template has parentheses of its own where it needs them. {@link op} is
 * for a template with an operator at the top.
 */
export const code = template(levels.primary)

/** Does the same as {@link code}, for an expression with an operator at the top: ``op`${x} as ${raw(type)}` ``. */
export const op = template(levels.operator)

/** Writes `codes` with the text `separator` between them, and nothing else: `a || b`. */
export function separated(separator: string, codes: ReadonlyArray<Code>): Code {
  const texts = ['', ...codes.slice(1).map(() => separator), '']
  return { kind: 'Tokens', level: levels.operator, texts, holes: codes.map(code => ({ code, level: levels.arrow })) }
}

const identifier = /^[A-Za-z_$][\w$]*$/

/**
 * Writes a property name for an object literal, quoted when it is not an identifier. `__proto__` is written as the
 * computed name `["__proto__"]`, because a plain `__proto__: x` in an object literal sets the prototype of the object
 * instead of defining a property.
 */
export function key(name: string): string {
  if (name === '__proto__') return '["__proto__"]'
  return identifier.test(name) ? name : JSON.stringify(name)
}

/** Makes an entry of an object literal: `name: value`. */
export const entry = (name: string, value: Code): Code => code`${key(name)}: ${loose(value)}`
/** Makes a spread entry of an object literal, a spread element of an array, or a spread argument: `...value`. */
export const spread = (value: Code): Code => code`...${value}`

// Facts about code ----------------------------------------------------------------------------------------------------

/**
 * Returns whether an expression is a variable, or a path of properties from one: `x1`, `self.a.b`, `self.t[0]` or
 * `self["my-field"]`. After a test of such an expression, TypeScript narrows its type. It does not narrow any other
 * expression, such as a call or a cast.
 */
export function isPath(expr: Code): boolean {
  return expr.kind === 'Name' || (expr.kind === 'Member' && isPath(expr.object))
}

/**
 * Counts how many times code mentions the variable `name`, and tells whether a function mentions it: an arrow
 * function, or the function that a {@link Let} is written as.
 */
function mentions(expr: Code, name: string): { count: number; captured: boolean } {
  return cataCode<{ count: number; captured: boolean }>(expr, layer => {
    if (layer.kind === 'Name') return { count: Number(layer.name === name), captured: false }
    const inside = reduceCodeF(layer, { count: 0, captured: false }, (all, part) => ({
      count: all.count + part.count,
      captured: all.captured || part.captured
    }))
    return layer.kind === 'Arrow' || layer.kind === 'Let' ? { ...inside, captured: inside.count > 0 } : inside
  })
}

/**
 * Puts `value` where `codes` mention it, or gives it a local name there when it needs one. `codes` mention the value as
 * the variable `mark`, which is a placeholder and not a name that is written. Returns the codes with the placeholder
 * replaced, and the local name when the value got one. `fresh` chooses the local name.
 *
 * The value gets a name in two cases. The first is a function in `codes` that mentions the value: TypeScript does not
 * carry the narrowing of `value` into the function, and a function may run later than the code around it. The second
 * is a value that `codes` mention more than once and that is not a property path, so that it is not computed twice.
 */
function placed(mark: string, value: Code, codes: ReadonlyArray<Code>, fresh: () => string) {
  const { count, captured } = mentions(block(codes), mark)
  const name = captured || (count > 1 && !isPath(value)) ? fresh() : undefined
  const mentioned = name == null ? value : variable(name)
  return { name, codes: codes.map(code => replaced(mark, mentioned, code)) }
}

/** Returns `code` with `value` in every place where it mentions the variable `name`. */
export function replaced(name: string, value: Code, code: Code): Code {
  return cataCode<Code>(code, layer => (layer.kind === 'Name' && layer.name === name ? value : layer))
}

/**
 * Puts `value` where the expression `body` mentions the placeholder `mark` (see {@link placed}). A value that needs a
 * name is passed to a function that is called on the spot:
 *
 *     (x1 => F.map(f(x1.a), (v2): T<B> => ({ ...x1, a: v2 })))(self.v)     named
 *     f((self.a as Leaf<A>).value)                                         in place
 */
export function named(mark: string, value: Code, body: Code, fresh: () => string): Code {
  const { name, codes } = placed(mark, value, [body], fresh)
  return name == null ? codes[0] : { kind: 'Let', name, value, body: codes[0] }
}

/**
 * Does the same as {@link named}, for statements. A value that needs a name is stored in a constant before the
 * statements:
 *
 *     const x1 = self.get()
 *     if (Option.isSome(x1)) b = f(b, x1.value)
 */
export function declared(mark: string, value: Code, body: ReadonlyArray<Code>, fresh: () => string): Array<Code> {
  const { name, codes } = placed(mark, value, body, fresh)
  return name == null ? codes : [declare(name, value), ...codes]
}

/**
 * Ends the statements of a fold with the `return` of the accumulator `b`. When the last statement assigns to `b`, the
 * assigned value is returned directly instead:
 *
 *     b = f(b, self.x)             b = f(b, self.x)
 *     b = f(b, self.y)      =>     return f(b, self.y)
 *     return b
 */
export function returning(statements: ReadonlyArray<Code>, b: string): Array<Code> {
  const last = statements.at(-1)
  return last?.kind === 'Assign' && last.name === b
    ? [...statements.slice(0, -1), returns(last.value)]
    : [...statements, returns(variable(b))]
}

// Writing code --------------------------------------------------------------------------------------------------------

/** Code as a `Doc`, with the facts about it that the code around it is written from. */
interface Written extends Printed {
  /** Whether the code contains a line break that is always there, as a `hard` {@link Block} does. */
  breaks: boolean
  /**
   * The code as the body of an arrow function, when that differs from `doc`. An object literal is put in parentheses,
   * so that it is not read as a block. A `return` statement is written as its value.
   */
  body?: Pick<Written, 'doc' | 'breaks'>
}

/**
 * Converts code to a `Doc`. Each expression is put in parentheses where the place that it is written in needs them.
 */
export function written(expr: Code): Written {
  return paraCode<Written>(expr, layer => {
    const breaks = reduceCodeF(layer, false, (found, [, part]) => found || part.breaks)
    const flat = (doc: Doc, level: number = levels.primary): Written => ({ doc, level, breaks })
    const broken = (doc: Doc): Written => ({ doc, level: levels.primary, breaks: true })
    const docs = (parts: ReadonlyArray<[Code, Written]>): Array<Doc> => parts.map(([, part]) => part.doc)
    switch (layer.kind) {
      case 'Name':
        return flat(layer.late ?? layer.name)
      case 'Member': {
        const object = fit(layer.object[1], levels.primary)
        if (typeof layer.name === 'number') return flat([object, `[${layer.name}]`])
        return flat(
          identifier.test(layer.name) ? [object, '.', layer.name] : [object, '[', JSON.stringify(layer.name), ']']
        )
      }
      case 'Tokens':
        return flat(
          weave(
            layer.texts,
            layer.holes.map(hole => fit(hole.code[1], hole.level))
          ),
          layer.level
        )
      case 'Call': {
        // Arguments that already span several lines stay on the line of the call.
        const args = docs(layer.args)
        const spans = layer.args.some(([, arg]) => arg.breaks)
        return flat([fit(layer.fn[1], levels.primary), spans ? ['(', join(', ', args), ')'] : list('(', args, ')')])
      }
      case 'Arrow': {
        const [, part] = layer.body
        const body = part.body ?? part
        return { doc: [layer.head, ' => ', body.doc], level: levels.arrow, breaks: body.breaks }
      }
      case 'Conditional': {
        // An arrow function needs parentheses as a branch.
        const tests = docs(layer.tests)
        const branch = ([, part]: [Code, Written]): Doc => indent(fit(part, levels.operator))
        const branches = layer.thens.map((then, i) => [
          [line, '? ', branch(then)],
          [line, ': ', tests[i + 1] == null ? branch(layer.otherwise) : indent(tests[i + 1])]
        ])
        return flat(group(['(', tests[0], indent(branches), ')']))
      }
      case 'List': {
        if (layer.of === 'array') return flat(list('[', docs(layer.items), ']'))
        const doc = list('{', docs(layer.items), '}', line)
        return { ...flat(doc), body: { doc: ['(', doc, ')'], breaks } }
      }
      case 'Let': {
        const [, body] = layer.body
        return flat(['(', layer.name, ' => ', (body.body ?? body).doc, ')(', layer.value[1].doc, ')'])
      }
      case 'Assign':
        return flat([layer.name, ' = ', layer.value[1].doc])
      case 'Declare':
        return flat(['const ', layer.name, ' = ', layer.value[1].doc])
      case 'Return':
        return { ...flat(['return ', layer.value[1].doc]), body: layer.value[1].body ?? layer.value[1] }
      case 'Guarded': {
        const [, head] = layer.head
        const [only] = layer.body
        if (layer.body.length === 1 && !only[1].breaks) return flat([head.doc, ' ', only[1].doc])
        return broken(docBlock([head.doc, ' {'], docs(layer.body)))
      }
      case 'If': {
        const otherwise = docs(layer.otherwise)
        const close =
          otherwise.length === 0 ? '}' : layer.chained ? ['} else ', otherwise] : docBlock('} else {', otherwise)
        return broken(docBlock(['if (', layer.test[1].doc, ') {'], docs(layer.then), close))
      }
      case 'Switch': {
        // A clause that declares a constant is wrapped in braces. All clauses of a `switch` otherwise share one scope,
        // where two clauses could not declare the same name.
        const clauses = layer.clauses.map(({ labels, body }) => {
          const lines = indent(docs(body).map(statement => [hard, statement]))
          const scoped = body.some(([statement]) => statement.kind === 'Declare')
          return scoped ? [join(hard, labels), ' {', lines, hard, '}'] : [join(hard, labels), lines]
        })
        return broken(docBlock(['switch (', layer.subject[1].doc, ') {'], clauses))
      }
      case 'Block': {
        if (!layer.hard) return flat(braces(docs(layer.body)))
        // As the body of an arrow function, a block that only returns a value on one line is written as that value.
        const [first] = layer.body
        const value =
          layer.body.length === 1 && first[0].kind === 'Return' && !first[1].breaks ? first[1].body : undefined
        return { ...broken(docBlock('{', docs(layer.body))), ...(value == null ? {} : { body: value }) }
      }
    }
  })
}

/** Converts statements to `Doc`s, one for each statement. */
export function statements(codes: ReadonlyArray<Code>): Array<Doc> {
  return codes.map(statement => written(statement).doc)
}
