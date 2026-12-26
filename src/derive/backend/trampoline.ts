import { Node } from 'ts-morph'

import type { Derivation, Shape } from '../Shape.ts'
import { type Backend, type Class, type Context, type Resolved, methods } from './Backend.ts'
import { Recursive, access, body, indent, isIdentifier, key, orUndefined, unchanged } from './recursive.ts'

type Lines = Array<string>

/**
 * The two variants of a step function. `K` takes the same `f` as the function the instance holds, and a
 * continuation `k` for its result. `KK` is for when `f` is itself where the recursion comes back in: there `f` takes
 * a continuation too.
 */
type Form = 'K' | 'KK'

/** The built-in instances that have a `KK` form in the runtime, and the module it is in. Arrays are looped over. */
const builtinKK: Record<string, string> = { Option: 'instances/Option', Record: 'instances/Record' }

/** Put `before` in front of the first line and `after` behind the last. */
function wrap(before: string, lines: Lines, after: string): Lines {
  const last = lines.length - 1
  return lines.map((line, i) => (i === 0 ? before : '') + line + (i === last ? after : ''))
}

/** Join pieces of code that each may span lines: the last line of one continues with the first of the next. */
function glue(...parts: Array<Lines>): Lines {
  return parts.reduce((all, part) => [...all.slice(0, -1), all[all.length - 1] + part[0], ...part.slice(1)])
}

/** The body of an arrow function that runs `lines`: an expression when they are one `return`. */
function arrowBody(lines: Lines): Lines {
  const single = lines.length === 1 ? /^return (.*)$/s.exec(lines[0]) : null
  return single != null ? [body(single[1])] : ['{', ...indent(lines), '}']
}

/**
 * The body of a continuation that runs `lines`: a step, so that whoever calls the continuation gets back to the
 * trampoline before anything is done. Lines that are one step already are that step.
 */
function later(lines: Lines): Lines {
  return lines.length === 1 && lines[0].startsWith('return () => ')
    ? arrowBody(lines)
    : glue(['() => '], arrowBody(lines))
}

function when(condition: string, lines: Lines): Lines {
  return [`if (${condition}) {`, ...indent(lines), '}']
}

/**
 * What to do once a value is known: the statements that take it from there, which end in a `return`. `direct` says
 * that they run right after a suspension, called by the trampoline itself, and not nested inside other generated
 * code. For `reduce` there is no value.
 */
interface K {
  (value: string | null, direct: boolean): Lines
  /** Short enough to repeat in every branch. */
  cheap?: boolean
  /** It does nothing but hand the accumulator of `reduce` to this continuation, so a call before it is a tail call. */
  final?: string
}

/** `k` after `f`. It is as cheap to repeat as `k` is. */
function after(k: K, f: (value: string | null) => string): K {
  return Object.assign((value: string | null, direct: boolean): Lines => k(f(value), direct), { cheap: k.cheap })
}

/** `k`, for code that is known to run right after a suspension. */
function directly(k: K): K {
  return Object.assign((value: string | null): Lines => k(value, true), { cheap: k.cheap, final: k.final })
}

/** One of the values that a struct or tuple is rebuilt from. */
interface Item {
  shape: Shape
  run: (k: K) => Lines
}

/** Whether walking `shape` enters `to`: through the file's own types, what they are applied to, and other files. */
function reaches(cls: Class, ctx: Context, shape: Shape, to: Derivation, seen: Set<Derivation>): boolean {
  const go = (shape: Shape): boolean => {
    switch (shape.kind) {
      case 'Const':
      case 'Hole':
        return false
      case 'Struct':
        return shape.fields.some(field => go(field.shape))
      case 'Tuple':
        return shape.elems.some(elem => go(elem.shape))
      case 'Choice':
        return go(shape.rest) || shape.cases.some(c => go(c.shape))
      case 'Union':
        return shape.cases.some(c => go(c.shape))
      case 'Fn':
        return go(shape.ret)
      case 'App': {
        if (go(shape.arg)) return true
        const resolved = ctx.resolve(cls, shape.target, shape.node)
        if (resolved.kind === 'instance') return resolved.derived?.refersTo(to.decl) === true
        if (resolved.kind !== 'local') return false
        if (resolved.d === to) return true
        if (seen.has(resolved.d)) return false
        seen.add(resolved.d)
        return go(resolved.d.shape)
      }
    }
  }
  return go(shape)
}

/** The property a type node is the type of, and those around it: `Foo.next.items`. */
function pathOf(node: Node, root: string): string {
  const names: Array<string> = []
  for (let cur: Node | undefined = node; cur != null; cur = cur.getParent()) {
    if (Node.isPropertySignature(cur)) names.unshift(cur.getName())
  }
  return [root, ...names].join('.')
}

/**
 * Generates a step function: `map`, `reduce` or `traverse` in continuation-passing style, in which nothing that can
 * come back to the function itself is called. Where the walk gets to such a place, the step function returns a
 * function that makes the call, with a continuation for what is left to do; `run`, from the runtime, calls those one
 * after the other.
 *
 * Only the parts of a shape that lead back are written that way. For every other part it prints what
 * {@link Recursive} generates, bound to a variable where the order of evaluation would otherwise change; all of
 * that goes through {@link Steps.plain}, which refuses a part that leads back.
 *
 * There is one exception, and it is not silent: a part that leads back through an instance the generator did not
 * write is an ordinary call of that instance, on the call stack, and a warning. That is {@link Steps.onStack}.
 */
class Steps {
  private readonly cls: Class
  private readonly ctx: Context
  private readonly form: Form
  private readonly known = new Map<Shape, boolean>()
  private rec!: Recursive
  /** The type that the code being generated returns: `Bounce<T>` in the step function itself. */
  private bounce = ''
  /** The variable that `reduce` accumulates into. */
  private acc = 'b'
  /**
   * The continuations that the code being generated was handed from outside: `k`, the one of a function made for a
   * `KK` form, and `done`. Each of them returns to the trampoline before it does any work, which is what makes it
   * safe to call them from anywhere.
   */
  private readonly given = new Set(['k', 'done'])

  constructor(cls: Class, ctx: Context, form: Form) {
    this.cls = cls
    this.ctx = ctx
    this.form = form
  }

  /**
   * Whether walking `shape` can come back to the function being generated, so that it has to be walked in steps: it
   * holds the type itself, a type that leads to it, or, when `f` takes a continuation, a hole.
   */
  leads(shape: Shape): boolean {
    let known = this.known.get(shape)
    if (known == null) {
      known = this.find(shape)
      this.known.set(shape, known)
    }
    return known
  }

  private find(shape: Shape): boolean {
    switch (shape.kind) {
      case 'Const':
        return false
      case 'Hole':
        return this.form === 'KK'
      case 'Struct':
        return shape.fields.some(field => this.leads(field.shape))
      case 'Tuple':
        return shape.elems.some(elem => this.leads(elem.shape))
      case 'Choice':
        return this.leads(shape.rest) || shape.cases.some(c => this.leads(c.shape))
      case 'Union':
        return shape.cases.some(c => this.leads(c.shape))
      case 'Fn':
        return this.leads(shape.ret)
      case 'App': {
        if (this.leads(shape.arg)) return true
        const { cls, ctx } = this
        const resolved = ctx.resolve(cls, shape.target, shape.node)
        if (resolved.kind === 'instance') return resolved.derived?.refersTo(ctx.d.decl) === true
        if (resolved.kind !== 'local') return false
        return resolved.d === ctx.d || reaches(cls, ctx, resolved.d.shape, ctx.d, new Set([resolved.d]))
      }
    }
  }

  /**
   * The text of {@link Recursive} for a part of the shape, which must be one that does not lead back. The code for
   * {@link onStack} is not that text and does not come through here.
   */
  private plain<T>(shape: Shape, text: (rec: Recursive) => T): T {
    if (this.leads(shape)) {
      throw new Error(`effect-derive: recursive code for a part of ${this.ctx.d.typeName} that leads back to it`)
    }
    return text(this.rec)
  }

  /** The function the instance holds: it runs the step function to its end. */
  driver(): string {
    const { cls, ctx } = this
    const rec = new Recursive(ctx, false)
    const { params, A, input, output } = rec.types()
    const { B } = rec
    const step = ctx.ensure(cls, ctx.d, 'K')
    ctx.import(ctx.runtime('runtime/Trampoline'), 'done')
    ctx.import(ctx.runtime('runtime/Trampoline'), 'run')

    switch (cls) {
      case 'Covariant':
        return [
          `function ${ctx.name}<${params}, ${B}>(self: ${input}, f: (a: ${A}) => ${B}): ${output} {`,
          `  return run(${step}(self, f, done<${output}>))`,
          '}'
        ].join('\n')
      case 'Foldable':
        return [
          `function ${ctx.name}<${params}, ${B}>(self: ${input}, b: ${B}, f: (b: ${B}, a: ${A}) => ${B}): ${B} {`,
          `  return run(${step}(self, b, f, done<${B}>))`,
          '}'
        ].join('\n')
      case 'Traversable': {
        rec.importApplicative()
        const result = rec.kind(output)
        return [
          `function ${ctx.name}<${rec.F} extends TypeLambda>(F: Applicative<${rec.F}>) {`,
          `  return function go<${params}, ${B}, ${rec.R}, ${rec.O}, ${rec.E}>(self: ${input}, f: (a: ${A}) => ${rec.kind(B)}): ${result} {`,
          `    return run(${step}(F, self, f, done<${result}>))`,
          '  }',
          '}'
        ].join('\n')
      }
    }
  }

  /** The step function. */
  step(): string {
    const { cls, ctx, form } = this
    const rec = new Recursive(ctx, false)
    this.rec = rec
    const T = ctx.typeParam('T')
    const bounce = `Bounce<${T}>`
    this.bounce = bounce
    ctx.import(ctx.runtime('runtime/Trampoline'), 'Bounce', true)

    const { params, A, input, output } = rec.types()
    const { B } = rec
    const cont = (result: string): string => `(r: ${result}) => ${bounce}`
    // In the `KK` form `f` is run to more than one kind of end, so it is generic in what the run gives.
    const U = form === 'KK' ? ctx.typeParam('T') : ''
    const callback = (params: string, result: string): string =>
      `<${U}>(${params}, k: (r: ${result}) => Bounce<${U}>) => Bounce<${U}>`
    const end = (value: (v: string | null) => string): K =>
      Object.assign((v: string | null): Lines => [`return k(${value(v)})`], { cheap: true })
    const fn = (head: string, lines: Lines): string => [`${head} {`, ...indent(lines), '}'].join('\n')

    switch (cls) {
      case 'Covariant': {
        const f = form === 'K' ? `(a: ${A}) => ${B}` : callback(`a: ${A}`, B)
        return fn(
          `function ${ctx.name}<${params}, ${B}, ${T}>(self: ${input}, f: ${f}, k: ${cont(output)}): ${bounce}`,
          this.map(
            ctx.d.shape,
            'self',
            end(v => v ?? 'self')
          )
        )
      }
      case 'Foldable': {
        const f = form === 'K' ? `(b: ${B}, a: ${A}) => ${B}` : callback(`b: ${B}, a: ${A}`, B)
        return fn(
          `function ${ctx.name}<${params}, ${B}, ${T}>(self: ${input}, b: ${B}, f: ${f}, k: ${cont(B)}): ${bounce}`,
          this.reduce(
            ctx.d.shape,
            'self',
            Object.assign(
              end(() => 'b'),
              { final: 'k' }
            )
          )
        )
      }
      case 'Traversable': {
        rec.importApplicative()
        const result = rec.kind(output)
        const f = form === 'K' ? `(a: ${A}) => ${rec.kind(B)}` : callback(`a: ${A}`, rec.kind(B))
        const generics = `${rec.F} extends TypeLambda, ${params}, ${B}, ${rec.R}, ${rec.O}, ${rec.E}, ${T}`
        return fn(
          `function ${ctx.name}<${generics}>(F: Applicative<${rec.F}>, self: ${input}, f: ${f}, k: ${cont(result)}): ${bounce}`,
          this.traverse(
            ctx.d.shape,
            'self',
            output,
            end(e => e ?? rec.of(output, 'self'))
          )
        )
      }
    }
  }

  // Building blocks ---------------------------------------------------------------------------------------------------

  /**
   * Statements that suspend: return a function that calls the step function `callee` with `args` and then `fn`,
   * the function for what it is applied to. What `callee` finds goes to `then`: the name of a continuation, or the
   * variable to put it in, its type and the statements that follow.
   */
  private call(callee: string, args: Array<string>, fn: Lines, then: string | [string, string, Lines]): Lines {
    const head = [`return () => ${callee}(${args.map(arg => `${arg}, `).join('')}`]
    if (typeof then === 'string') return glue(head, fn, [`, ${then})`])
    const [param, type, rest] = then
    // When all that follows is to hand the result to the continuation that this code was itself given, that one
    // will do: a tail call. Not so for a continuation that `join` named, which goes on working when it is called.
    const handsOver = rest.length === 1 ? /^return (\w+)\((\w+)\)$/.exec(rest[0]) : null
    if (handsOver != null && handsOver[2] === param && this.given.has(handsOver[1])) {
      return glue(head, fn, [`, ${handsOver[1]})`])
    }
    return glue(head, fn, [`, (${param}: ${type}) => `], later(rest), [')'])
  }

  /** The input and output type of what a type is applied to. */
  private types(arg: Shape): [input: string, output: string] {
    const { d } = this.ctx
    if (arg.kind === 'Hole') return [d.params[d.holeIndex], this.rec.B]
    if (arg.kind === 'Const') throw new Error('effect-derive: a type applied to something without the type parameter')
    return [this.ctx.inText(arg.node), this.rec.outText(arg.node)]
  }

  /**
   * How to go through the type that `shape` applies: `null` for an array, which is looped over in place; the step
   * function to call; or, for an instance that has none, that instance, to be called on the call stack
   * ({@link onStack}). When what the type is applied to leads back, the step function is the `KK` form, which is
   * given a function in continuation-passing style ({@link callback}); when only the type itself does, the `K` form.
   */
  private callee(shape: Extract<Shape, { kind: 'App' }>): { name: string; kk: boolean } | { onStack: string } | null {
    const { cls, ctx } = this
    const kk = this.leads(shape.arg)
    const variant = kk ? 'KK' : 'K'
    const resolved = ctx.resolve(cls, shape.target, shape.node)
    switch (resolved.kind) {
      case 'unknown':
        throw resolved.error
      case 'local':
        return { name: ctx.ensure(cls, resolved.d, variant), kk }
      case 'instance': {
        if (resolved.derived != null) return { name: resolved.derived.variant(variant), kk }
        if (resolved.builtin === 'Array' || resolved.builtin === 'ReadonlyArray') return null
        const module = resolved.builtin == null ? undefined : builtinKK[resolved.builtin]
        if (module != null) {
          ctx.import(ctx.runtime(module), `${resolved.builtin}KK`)
          return { name: `${resolved.builtin}KK.${methods[cls]}`, kk }
        }
        return { onStack: this.onStack(shape, resolved) }
      }
    }
  }

  /**
   * The exception to what this class is for: recursion that goes through an instance the generator did not write,
   * so that there is no step function to call. The instance's own method is called instead, on the call stack, with
   * an ordinary function that comes back into the derived code by starting a run of its own ({@link reentry}); every
   * level of the structure that goes through the instance is one such run inside another. Everything around it stays
   * in steps.
   *
   * This is the only place where a part of a shape that leads back is not walked in steps, and it warns every time,
   * which with the `strict` option is an error. Returns an expression for the instance.
   */
  private onStack(shape: Extract<Shape, { kind: 'App' }>, resolved: Extract<Resolved, { kind: 'instance' }>): string {
    const { cls, ctx, form } = this
    const { typeName } = ctx.d
    const { builtin } = resolved
    const target = shape.target.typeName
    const arg = shape.arg.kind === 'Hole' || shape.arg.kind === 'Const' ? null : shape.arg.node.getText()
    const reason =
      arg == null
        ? `${ctx.name} is the ${methods[cls]} of ${typeName} for when ${typeName} is applied to a type that recurs, or is a base functor: its f is where the recursion goes on, and the instance calls it`
        : `it is applied to ${arg}, which ${form === 'KK' ? 'holds what the recursion goes on in' : `leads back to ${typeName}`}, and the instance calls back into the derived code for it`
    const advice =
      builtin == null
        ? ` To take it off the call stack, remove the @instance directive so that the generator handles ${target} itself, if ${target} can be derived.`
        : ''
    ctx.warn(
      `${pathOf(shape.node, typeName)}: --recursion trampoline does not make ${cls} stack-safe here. ` +
        `${shape.node.getText()} goes through the ${cls} instance of ${target}, ` +
        `which ${builtin == null ? 'an @instance directive supplies' : 'is built in'}; ${reason}. ` +
        `The generator cannot see into that instance, so this recursion stays on the call stack: a structure that is deep through ${target} can overflow it, as with --recursion recursive. ` +
        `Everything else in ${typeName} is stack-safe.${advice}`,
      shape.node
    )
    return resolved.expr()
  }

  /** The continuation that a run of its own ends with: `done`, which is one of those in {@link given}. */
  private finish(value: (v: string | null) => string): K {
    return Object.assign((v: string | null): Lines => [`return done(${value(v)})`], { cheap: true })
  }

  /**
   * The ordinary function to hand to an instance that is called on the call stack ({@link onStack}), for what the
   * type is applied to. Every call of it is a run of its own: of `f`, when `f` is where the recursion goes on, and
   * otherwise of the steps that `walk` generates, which go into a local function that `before` declares. `params`
   * are the function's parameters and their types, and `result` is the type of what it returns.
   */
  private reentry(
    arg: Shape,
    params: Array<[name: string, type: string]>,
    result: string,
    walk: () => Lines
  ): { before: Lines; fn: string } {
    const { ctx } = this
    ctx.import(ctx.runtime('runtime/Trampoline'), 'done')
    ctx.import(ctx.runtime('runtime/Trampoline'), 'run')
    const names = params.map(([name]) => name).join(', ')
    const head = params.length === 1 ? names : `(${names})`
    if (arg.kind === 'Hole') return { before: [], fn: `${head} => run(f(${names}, done<${result}>))` }

    const t = ctx.local('t')
    const bounce = `Bounce<${result}>`
    const outer = { bounce: this.bounce, acc: this.acc }
    this.bounce = bounce
    try {
      const typed = params.map(([name, type]) => `${name}: ${type}`).join(', ')
      return {
        before: [`const ${t} = (${typed}): ${bounce} => {`, ...indent(walk()), '}'],
        fn: `${head} => run(${t}(${names}))`
      }
    } finally {
      this.bounce = outer.bounce
      this.acc = outer.acc
    }
  }

  /**
   * The function to hand to the `KK` form of a type, for what the type is applied to: it takes a continuation, and
   * is in steps like the code around it.
   */
  private callback(arg: Shape): Lines {
    if (arg.kind === 'Hole') return ['f']
    const { cls, ctx, rec } = this
    const [input, output] = this.types(arg)
    const x = ctx.local('x')
    const k = ctx.local('k')
    const T = ctx.typeParam('T')
    const bounce = `Bounce<${T}>`
    const end = (value: (v: string | null) => string): K =>
      Object.assign((v: string | null): Lines => [`return ${k}(${value(v)})`], { cheap: true })
    const outer = { bounce: this.bounce, acc: this.acc }
    this.bounce = bounce
    this.given.add(k)
    try {
      switch (cls) {
        case 'Covariant':
          return glue(
            [`<${T}>(${x}: ${input}, ${k}: (r: ${output}) => ${bounce}): ${bounce} => `],
            arrowBody(
              this.map(
                arg,
                x,
                end(v => v ?? x)
              )
            )
          )
        case 'Foldable': {
          const b = ctx.local('b')
          this.acc = b
          return glue(
            [`<${T}>(${b}: ${rec.B}, ${x}: ${input}, ${k}: (r: ${rec.B}) => ${bounce}): ${bounce} => `],
            arrowBody(
              this.reduce(
                arg,
                x,
                Object.assign(
                  end(() => b),
                  { final: k }
                )
              )
            )
          )
        }
        case 'Traversable':
          return glue(
            [`<${T}>(${x}: ${input}, ${k}: (r: ${rec.kind(output)}) => ${bounce}): ${bounce} => `],
            arrowBody(
              this.traverse(
                arg,
                x,
                null,
                end(e => e ?? rec.of(output, x))
              )
            )
          )
      }
    } finally {
      this.bounce = outer.bounce
      this.acc = outer.acc
    }
  }

  /**
   * Name what comes after a value is known, so that the branches of a union can each continue with it without the
   * code being repeated in every one of them. `type` is the type of the value, or `null` when there is none.
   */
  private join(k: K, type: string | null, branches: (k: K) => Lines): Lines {
    if (k.cheap) return branches(k)
    const name = this.ctx.local('k')
    const v = this.ctx.local('v')
    const param = type == null ? '' : `${v}: ${type}`
    const rest = k(type == null ? null : v, false)
    const call: K = Object.assign((value: string | null): Lines => [`return ${name}(${value ?? ''})`], { cheap: true })
    return [`const ${name} = (${param}): ${this.bounce} => {`, ...indent(rest), '}', ...branches(call)]
  }

  /**
   * A narrowed property path such as `self.a.b` loses its type inside the functions that the generated code is
   * made of, so give its value a name first.
   */
  private narrow(x: string, then: (x: string) => Lines): Lines {
    if (isIdentifier(x)) return then(x)
    const y = this.ctx.local('x')
    return [`const ${y} = ${x}`, ...then(y)]
  }

  /** A `switch` over the members of a tagged union. */
  private cases(x: string, shape: Extract<Shape, { kind: 'Union' }>, each: (shape: Shape, x: string) => Lines): Lines {
    return [
      `switch (${access(x, shape.tag)}) {`,
      ...shape.cases.flatMap(c => [
        ...c.values.map((v, i) => `  case ${v}:${i === c.values.length - 1 ? ' {' : ''}`),
        ...indent(
          this.narrow(x, y => each(c.shape, y)),
          '    '
        ),
        '  }'
      ]),
      '}'
    ]
  }

  /**
   * A loop over the array `xs` that can be suspended inside an element. `each` gets the element and what to do
   * after it; `after` is what follows the loop.
   */
  private loop(xs: string, each: (x: string, next: (direct: boolean) => Lines) => Lines, after: () => Lines): Lines {
    const loop = this.ctx.local('loop')
    const i = this.ctx.local('i')
    const x = this.ctx.local('x')
    const again = `${loop}(${i} + 1)`
    return [
      `const ${loop} = (${i}: number): ${this.bounce} => {`,
      ...indent([
        ...when(`${i} === ${xs}.length`, after()),
        `const ${x} = ${xs}[${i}]`,
        // Called from here an element that did not suspend would nest one call for every element before it.
        ...each(x, direct => [`return ${direct ? again : `() => ${again}`}`])
      ]),
      '}',
      `return ${loop}(0)`
    ]
  }

  /**
   * Evaluate the items from left to right and continue with their values. When something after an item suspends,
   * its value is put in a variable first, so that it is computed where the recursive code computes it.
   */
  private sequence(items: Array<Item>, k: (values: Array<string | null>, direct: boolean) => Lines): Lines {
    const values: Array<string | null> = []
    const next = (i: number, direct: boolean): Lines => {
      if (i === items.length) return k(values, direct)
      const suspendsLater = items.slice(i + 1).some(item => this.leads(item.shape))
      return items[i].run((value, d) => {
        const lines: Lines = []
        if (value != null && suspendsLater && !isIdentifier(value)) {
          const v = this.ctx.local('v')
          lines.push(`const ${v} = ${value}`)
          value = v
        }
        values[i] = value
        return [...lines, ...next(i + 1, direct || d)]
      })
    }
    return next(0, false)
  }

  // map ---------------------------------------------------------------------------------------------------------------

  /** Statements that find `x` with `f` applied at every hole and continue with it, or with `null` when unchanged. */
  private map(shape: Shape, x: string, k: K): Lines {
    const { rec, ctx } = this
    if (!this.leads(shape)) {
      return k(
        this.plain(shape, rec => rec.map(shape, x)),
        false
      )
    }

    switch (shape.kind) {
      case 'Hole': {
        const v = ctx.local('v')
        return glue([`return f(${x}, (${v}: ${rec.B}) => `], later(k(v, true)), [')'])
      }

      case 'Struct': {
        // In the order that the object literal evaluates them: what is spread comes first.
        const fields = shape.fields.toSorted((a, b) => Number(a.name != null) - Number(b.name != null))
        const items = fields.map((field): Item & { part: (v: string) => string } => {
          const { name } = field
          if (name == null) {
            return {
              shape: field.shape,
              run: k =>
                this.map(
                  field.shape,
                  x,
                  after(k, v => v ?? x)
                ),
              part: v => `...${v}`
            }
          }
          const fx = access(x, name)
          if (!field.optional) {
            return { shape: field.shape, run: k => this.map(field.shape, fx, k), part: v => `${key(name)}: ${v}` }
          }
          // An optional field contributes an object to spread, which is empty when the field is absent.
          const run = (k: K): Lines => {
            if (!this.leads(field.shape)) {
              const e = this.plain(field.shape, rec => rec.map(field.shape, fx))
              return k(e == null ? null : `(${fx} === undefined ? {} : { ${key(name)}: ${e} })`, false)
            }
            return this.join(k, `{ ${key(name)}?: ${rec.outText(field.node)} }`, k => [
              ...when(`${fx} === undefined`, k('{}', false)),
              ...this.narrow(fx, y =>
                this.map(
                  field.shape,
                  y,
                  after(k, v => `{ ${key(name)}: ${v} }`)
                )
              )
            ])
          }
          return { shape: field.shape, run, part: v => `...${v}` }
        })
        return this.sequence(items, (values, direct) => {
          const parts = values.flatMap((v, i) => (v == null ? [] : [items[i].part(v)]))
          return k(`{ ...${rec.spread(shape, x)}, ${parts.join(', ')} }`, direct)
        })
      }

      case 'Tuple': {
        const xs = rec.elems(shape, x)
        const items = shape.elems.map((elem, i) => ({
          shape: elem.shape,
          run: (k: K) => this.map(elem.shape, xs[i], k)
        }))
        return this.sequence(items, (values, direct) => {
          const elems = values.map((v, i) => `${shape.elems[i].rest ? '...' : ''}${v ?? xs[i]}`)
          return k(`([${elems.join(', ')}] satisfies ${rec.outText(shape.node)})`, direct)
        })
      }

      case 'Choice': {
        const wide = rec.outText(shape.node)
        const same = rec.same(shape, x, () => wide)
        return this.join(k, wide, k => [
          ...shape.cases.flatMap(c =>
            when(
              rec.is(x, c.kinds),
              this.narrow(x, y =>
                this.map(
                  c.shape,
                  y,
                  after(k, v => v ?? unchanged(same, c.kinds))
                )
              )
            )
          ),
          ...this.narrow(x, y =>
            this.map(
              shape.rest,
              y,
              after(k, v => v ?? y)
            )
          )
        ])
      }

      case 'Union':
        return this.join(k, rec.outText(shape.node), k =>
          this.cases(x, shape, (member, y) =>
            this.map(
              member,
              y,
              after(k, v => v ?? y)
            )
          )
        )

      case 'App': {
        const callee = this.callee(shape)
        if (callee != null && 'onStack' in callee) {
          const [input, output] = this.types(shape.arg)
          const y = ctx.local('x')
          const { before, fn } = this.reentry(shape.arg, [[y, input]], output, () =>
            this.map(
              shape.arg,
              y,
              this.finish(v => v ?? y)
            )
          )
          return [...before, ...k(`${callee.onStack}.map(${x}, ${fn})`, false)]
        }
        if (callee != null) {
          const v = ctx.local('v')
          const fn = callee.kk ? this.callback(shape.arg) : [this.plain(shape.arg, rec => rec.mapper(shape.arg))]
          return this.call(callee.name, [x], fn, [v, rec.outText(shape.node), k(v, true)])
        }
        const xs = ctx.local('xs')
        const out = ctx.local('out')
        return [
          `const ${xs} = ${x}`,
          `const ${out}: Array<(${rec.outText(shape.node)})[number]> = []`,
          ...this.loop(
            xs,
            (x, next) => this.map(shape.arg, x, (v, d) => [`${out}.push(${v ?? x})`, ...next(d)]),
            () => k(out, false)
          )
        ]
      }

      case 'Fn': {
        // The function stays uncalled. Each call of the one that replaces it is a run of its own.
        ctx.import(ctx.runtime('runtime/Trampoline'), 'done')
        ctx.import(ctx.runtime('runtime/Trampoline'), 'run')
        const t = ctx.local('t')
        const r = ctx.local('r')
        const params = shape.thunk ? '' : `...args: Parameters<${ctx.inText(shape.node)}>`
        const args = shape.thunk ? '' : '...args'
        const result = `Bounce<${this.types(shape.ret)[1]}>`
        return this.narrow(x, y => {
          const outer = this.bounce
          this.bounce = result
          const end: K = Object.assign((v: string | null): Lines => [`return done(${v ?? r})`], { cheap: true })
          const lines = this.map(shape.ret, r, end)
          this.bounce = outer
          return [
            `const ${t} = (${params}): ${result} => {`,
            ...indent([`const ${r} = ${y}(${args})`, ...lines]),
            '}',
            ...k(`(${params}) => run(${t}(${args}))`, false)
          ]
        })
      }

      case 'Const':
        throw new Error('effect-derive: unreachable, a type without the type parameter does not lead back')
    }
  }

  // reduce ------------------------------------------------------------------------------------------------------------

  /** Statements that fold every hole in `x` into the accumulator, left to right, and continue. */
  private reduce(shape: Shape, x: string, k: K): Lines {
    const { rec, ctx, acc } = this
    if (!this.leads(shape)) {
      return [...this.plain(shape, rec => rec.reduce(shape, x, acc)), ...k(null, false)]
    }
    /** What a call that leaves its result in the accumulator is followed by. */
    const then = (): string | [string, string, Lines] => {
      if (k.final != null) return k.final
      const b = ctx.local('b')
      return [b, rec.B, [`${acc} = ${b}`, ...k(null, true)]]
    }

    switch (shape.kind) {
      case 'Hole': {
        const next = then()
        if (typeof next === 'string') return [`return f(${acc}, ${x}, ${next})`]
        return glue([`return f(${acc}, ${x}, (${next[0]}: ${next[1]}) => `], later(next[2]), [')'])
      }

      case 'Struct':
      case 'Tuple': {
        const xs = shape.kind === 'Tuple' ? rec.elems(shape, x) : []
        const parts =
          shape.kind === 'Tuple'
            ? shape.elems.map((elem, i) => ({ shape: elem.shape, x: xs[i], optional: false }))
            : shape.fields.map(field => ({ ...field, x: field.name == null ? x : access(x, field.name) }))
        const next = (i: number, direct: boolean): Lines => {
          if (i === parts.length) return k(null, direct)
          const part = parts[i]
          // The last part continues with `k` itself, which may be the end of the function: then a call is a tail call.
          const rest: K = i < parts.length - 1 ? (_, d) => next(i + 1, direct || d) : direct ? directly(k) : k
          if (!part.optional) return this.reduce(part.shape, part.x, rest)
          if (!this.leads(part.shape)) {
            const lines = this.plain(part.shape, rec => rec.reduce(part.shape, part.x, acc))
            return [...(lines.length > 0 ? when(`${part.x} !== undefined`, lines) : []), ...rest(null, false)]
          }
          return this.join(rest, null, k => [
            ...when(
              `${part.x} !== undefined`,
              this.narrow(part.x, y => this.reduce(part.shape, y, k))
            ),
            ...k(null, false)
          ])
        }
        return next(0, false)
      }

      case 'Choice':
        return this.join(k, null, k => [
          ...shape.cases.flatMap(c =>
            when(
              rec.is(x, c.kinds),
              this.narrow(x, y => this.reduce(c.shape, y, k))
            )
          ),
          ...this.narrow(x, y => this.reduce(shape.rest, y, k))
        ])

      case 'Union':
        return this.join(k, null, k => this.cases(x, shape, (member, y) => this.reduce(member, y, k)))

      case 'App': {
        const callee = this.callee(shape)
        if (callee != null && 'onStack' in callee) {
          const b = ctx.local('b')
          const y = ctx.local('x')
          const params: Array<[string, string]> = [
            [b, rec.B],
            [y, this.types(shape.arg)[0]]
          ]
          const { before, fn } = this.reentry(shape.arg, params, rec.B, () => {
            this.acc = b
            const end = Object.assign(
              this.finish(() => b),
              { final: 'done' }
            )
            return this.reduce(shape.arg, y, end)
          })
          return [...before, `${acc} = ${callee.onStack}.reduce(${x}, ${acc}, ${fn})`, ...k(null, false)]
        }
        if (callee != null) {
          const fn = callee.kk ? this.callback(shape.arg) : this.plain(shape.arg, rec => rec.reducer(shape.arg))
          return this.call(callee.name, [x, acc], fn, then())
        }
        const xs = ctx.local('xs')
        return [
          `const ${xs} = ${x}`,
          ...this.loop(
            xs,
            (x, next) => this.reduce(shape.arg, x, (_, d) => next(d)),
            () => k(null, false)
          )
        ]
      }

      case 'Fn': {
        if (!shape.thunk) throw rec.needsArguments('Foldable', shape.node)
        const r = ctx.local('r')
        return [`const ${r} = ${x}()`, ...this.reduce(shape.ret, r, k)]
      }

      case 'Const':
        throw new Error('effect-derive: unreachable, a type without the type parameter does not lead back')
    }
  }

  // traverse ----------------------------------------------------------------------------------------------------------

  /**
   * Combine the effects of the items left to right with `product`, as {@link Recursive} does, and continue with an
   * expression that rebuilds the value from their results. `use` is told the variable each result will be in.
   */
  private product(
    items: Array<Item & { use: (v: string | null) => void }>,
    type: string,
    build: () => string,
    k: K
  ): Lines {
    let acc: string | null = null
    let pattern = ''
    const next = (i: number, direct: boolean): Lines => {
      if (i === items.length) {
        return k(acc == null ? null : `F.map(${acc}, (${pattern}): ${type} => ${body(build())})`, direct)
      }
      const suspendsLater = items.slice(i + 1).some(item => this.leads(item.shape))
      return items[i].run((e, d) => {
        const lines: Lines = []
        if (e == null) {
          items[i].use(null)
        } else {
          const v = this.ctx.local('v')
          items[i].use(v)
          acc = acc == null ? e : `F.product(${acc}, ${e})`
          pattern = pattern === '' ? v : `[${pattern}, ${v}]`
          if (suspendsLater && !isIdentifier(acc)) {
            // The recursive code has called `product` by the time it goes into what follows.
            const p = this.ctx.local('p')
            lines.push(`const ${p} = ${acc}`)
            acc = p
          }
        }
        return [...lines, ...next(i + 1, direct || d)]
      })
    }
    return next(0, false)
  }

  /**
   * Statements that run `f` at every hole in `x` and continue with an expression for the rebuilt value inside the
   * applicative, or with `null` when `x` has no holes. `type` is as for {@link Recursive.traverse}.
   */
  private traverse(shape: Shape, x: string, type: string | null, k: K): Lines {
    const { rec, ctx } = this
    if (!this.leads(shape)) {
      return k(
        this.plain(shape, rec => rec.traverse(shape, x, type)),
        false
      )
    }

    const exact = (e: string): string => {
      if (type == null) return e
      const v = ctx.local('v')
      return `F.map(${e}, (${v}): ${type} => ${v})`
    }

    switch (shape.kind) {
      case 'Hole': {
        const v = ctx.local('v')
        return glue([`return f(${x}, (${v}: ${rec.kind(rec.B)}) => `], later(k(exact(v), true)), [')'])
      }

      case 'Struct': {
        const parts: Array<string> = []
        const items = shape.fields.map(field => {
          const { name } = field
          if (name == null) {
            return {
              shape: field.shape,
              run: (k: K) =>
                this.traverse(
                  field.shape,
                  x,
                  null,
                  after(k, e => e ?? rec.of(rec.outText(field.node), x))
                ),
              // Spread first: it may carry stale copies of the fields that follow.
              use: (v: string | null) => void parts.unshift(`...${v}`)
            }
          }
          const fx = access(x, name)
          if (!field.optional) {
            return {
              shape: field.shape,
              run: (k: K) => this.traverse(field.shape, fx, null, k),
              use: (v: string | null) => void (v != null && parts.push(`${key(name)}: ${v}`))
            }
          }
          const optional = orUndefined(rec.outText(field.node))
          const run = (k: K): Lines => {
            if (!this.leads(field.shape)) {
              const e = this.plain(field.shape, rec => rec.narrowed(fx, y => rec.traverse(field.shape, y, optional)))
              return k(e == null ? null : `(${fx} === undefined ? ${rec.of(optional, 'undefined')} : ${e})`, false)
            }
            return this.join(k, rec.kind(optional), k => [
              ...when(`${fx} === undefined`, k(rec.of(optional, 'undefined'), false)),
              ...this.narrow(fx, y => this.traverse(field.shape, y, optional, k))
            ])
          }
          return {
            shape: field.shape,
            run,
            use: (v: string | null) =>
              void (v != null && parts.push(`...(${v} === undefined ? {} : { ${key(name)}: ${v} })`))
          }
        })
        const build = (): string => `{ ...${rec.spread(shape, x)}, ${parts.join(', ')} }`
        return this.product(items, type ?? rec.outText(shape.node), build, k)
      }

      case 'Tuple': {
        const xs = rec.elems(shape, x)
        const elems: Array<string> = []
        const items = shape.elems.map((elem, i) => ({
          shape: elem.shape,
          run: (k: K) => this.traverse(elem.shape, xs[i], null, k),
          use: (v: string | null) => {
            elems[i] = (elem.rest ? '...' : '') + (v ?? xs[i])
          }
        }))
        return this.product(items, type ?? rec.outText(shape.node), () => `[${elems.join(', ')}]`, k)
      }

      case 'Choice': {
        const wide = type ?? rec.outText(shape.node)
        const same = rec.same(shape, x, () => wide)
        return this.join(k, rec.kind(wide), k => [
          ...shape.cases.flatMap(c => {
            const stays = rec.of(wide, unchanged(same, c.kinds))
            if (c.shape.kind === 'Const') return when(rec.is(x, c.kinds), k(stays, false))
            return when(
              rec.is(x, c.kinds),
              this.narrow(x, y =>
                this.traverse(
                  c.shape,
                  y,
                  wide,
                  after(k, e => e ?? stays)
                )
              )
            )
          }),
          ...this.narrow(x, y =>
            this.traverse(
              shape.rest,
              y,
              wide,
              after(k, e => e ?? rec.of(wide, y))
            )
          )
        ])
      }

      case 'Union': {
        const wide = type ?? rec.outText(shape.node)
        return this.join(k, rec.kind(wide), k =>
          this.cases(x, shape, (member, y) =>
            this.traverse(
              member,
              y,
              wide,
              after(k, e => e ?? rec.of(wide, y))
            )
          )
        )
      }

      case 'App': {
        const result = rec.outText(shape.node)
        const callee = this.callee(shape)
        if (callee != null && 'onStack' in callee) {
          const [input, output] = this.types(shape.arg)
          const y = ctx.local('x')
          const { before, fn } = this.reentry(shape.arg, [[y, input]], rec.kind(output), () =>
            this.traverse(
              shape.arg,
              y,
              null,
              this.finish(e => e ?? rec.of(output, y))
            )
          )
          return [...before, ...k(exact(`${callee.onStack}.traverse(F)(${x}, ${fn})`), false)]
        }
        if (callee != null) {
          const v = ctx.local('v')
          const fn = callee.kk ? this.callback(shape.arg) : [this.plain(shape.arg, rec => rec.traverser(shape))]
          return this.call(callee.name, ['F', x], fn, [v, rec.kind(result), k(exact(v), true)])
        }
        // What the array instance does, with the loop written out: collect into a list that is shared, not copied.
        ctx.import(ctx.runtime('instances/Array'), 'Snoc', true)
        ctx.import(ctx.runtime('instances/Array'), 'fromSnoc')
        const xs = ctx.local('xs')
        const acc = ctx.local('acc')
        const snoc = `Snoc<(${result})[number]>`
        return [
          `const ${xs} = ${x}`,
          `let ${acc} = ${rec.of(snoc, 'null')}`,
          ...this.loop(
            xs,
            (x, next) =>
              this.traverse(shape.arg, x, null, (e, d) => [
                `${acc} = F.map(F.product(${acc}, ${e ?? rec.of(`(${result})[number]`, x)}), (pair): ${snoc} => pair)`,
                ...next(d)
              ]),
            () => k(exact(`F.map(${acc}, (snoc): ${result} => fromSnoc(snoc))`), false)
          )
        ]
      }

      case 'Fn': {
        if (!shape.thunk) throw rec.needsArguments('Traversable', shape.node)
        const r = ctx.local('r')
        const v = ctx.local('v')
        const thunk = type ?? `(${rec.outText(shape.node)})`
        return [
          `const ${r} = ${x}()`,
          ...this.traverse(
            shape.ret,
            r,
            null,
            after(k, e => `F.map(${e}, (${v}): ${thunk} => () => ${v})`)
          )
        ]
      }

      case 'Const':
        throw new Error('effect-derive: unreachable, a type without the type parameter does not lead back')
    }
  }
}

/**
 * A trampoline. The function the instance holds is generated as in recursive mode when nothing in the type leads
 * back to it. Otherwise it runs a step function ({@link Steps}), and so do the recursion schemes: a Recursive or
 * Corecursive instance gets the `KK` forms of its base functor's `map` and `traverse`.
 */
export const trampoline: Backend = {
  emit: (cls, ctx) => {
    if (ctx.variant === 'K' || ctx.variant === 'KK') return new Steps(cls, ctx, ctx.variant).step()
    const steps = new Steps(cls, ctx, 'K')
    return steps.leads(ctx.d.shape) ? steps.driver() : new Recursive(ctx, true).emit(cls)
  },
  schemeMembers: [
    { member: 'mapKK', on: ['Recursive', 'Corecursive'], cls: 'Covariant', variant: 'KK' },
    { member: 'traverseKK', on: ['Recursive'], cls: 'Traversable', variant: 'KK' }
  ]
}
