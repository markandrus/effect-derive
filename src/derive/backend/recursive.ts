import type { Node } from 'ts-morph'

import type { RuntimeKind, Shape, Target } from '../Shape.ts'
import { Unsupported } from '../analyze.ts'
import { type Backend, type Class, type Context, methods } from './Backend.ts'

const identifier = /^[A-Za-z_$][\w$]*$/

export function isIdentifier(x: string): boolean {
  return identifier.test(x)
}

export function access(x: string, name: string): string {
  return identifier.test(name) ? `${x}.${name}` : `${x}[${JSON.stringify(name)}]`
}

export function key(name: string): string {
  return identifier.test(name) ? name : JSON.stringify(name)
}

export function body(expr: string): string {
  return expr.startsWith('{') ? `(${expr})` : expr
}

export function indent(lines: Array<string>, by = '  '): Array<string> {
  return lines.map(line => by + line)
}

/** A union with `undefined`, parenthesising types that would otherwise swallow it. */
export function orUndefined(type: string): string {
  return /=>|\?/.test(type) ? `(${type}) | undefined` : `${type} | undefined`
}

/** A value known to be one of `kinds`, as an expression: the literal when there is only one, otherwise `x`. */
export function unchanged(x: string, kinds: Array<RuntimeKind>): string {
  return kinds.length === 1 && (kinds[0] === 'null' || kinds[0] === 'undefined') ? kinds[0] : x
}

/**
 * Generates code that recurses on the call stack: `map` and `traverse` as one expression, `reduce` as statements
 * that update an accumulator. The trampoline backend uses it for every part of a type that does not lead back to
 * the type.
 */
export class Recursive {
  readonly ctx: Context
  /** The output type parameter, and the applicative's parameters in `traverse`. */
  readonly B: string
  readonly R: string
  readonly O: string
  readonly E: string
  readonly F: string
  /** Whether the code is inside the function `go` that `traverse` returns, which is then how it calls itself. */
  private readonly go: boolean

  constructor(ctx: Context, go: boolean) {
    this.ctx = ctx
    this.B = ctx.typeParam('B')
    this.R = ctx.typeParam('R')
    this.O = ctx.typeParam('O')
    this.E = ctx.typeParam('E')
    this.F = ctx.typeParam('F')
    this.go = go
  }

  /** The type at `node` after mapping: the hole replaced by the output type parameter. */
  outText(node: Node): string {
    return this.ctx.outText(node, this.B)
  }

  /** The input type, the output type and the type parameter the function is over. */
  types(): { params: string; A: string; input: string; output: string } {
    const { d } = this.ctx
    return {
      params: d.params.join(', '),
      A: d.params[d.holeIndex],
      input: `${d.typeName}<${d.params.join(', ')}>`,
      output: `${d.typeName}<${d.params.map((p, i) => (i === d.holeIndex ? this.B : p)).join(', ')}>`
    }
  }

  kind(target: string): string {
    return `Kind<${this.F}, ${this.R}, ${this.O}, ${this.E}, ${target}>`
  }

  /** Import what the signature of `traverse` mentions. */
  importApplicative(): void {
    this.ctx.import(this.ctx.runtime('typeclass/Applicative'), 'Applicative', true)
    this.ctx.import('effect/HKT', 'Kind', true)
    this.ctx.import('effect/HKT', 'TypeLambda', true)
  }

  emit(cls: Class): string {
    const { ctx, B } = this
    const { params, A, input, output } = this.types()

    switch (cls) {
      case 'Covariant': {
        const lines = this.root(ctx.d.shape, shape => `return ${this.map(shape, 'self') ?? 'self'}`)
        return [
          `function ${ctx.name}<${params}, ${B}>(self: ${input}, f: (a: ${A}) => ${B}): ${output} {`,
          ...indent(lines),
          '}'
        ].join('\n')
      }
      case 'Foldable': {
        const lines = this.reduce(ctx.d.shape, 'self', 'b')
        return [
          `function ${ctx.name}<${params}, ${B}>(self: ${input}, b: ${B}, f: (b: ${B}, a: ${A}) => ${B}): ${B} {`,
          ...indent([...lines, 'return b']),
          '}'
        ].join('\n')
      }
      case 'Traversable': {
        this.importApplicative()
        const lines = this.root(
          ctx.d.shape,
          shape => `return ${this.traverse(shape, 'self', output) ?? this.of(output, 'self')}`
        )
        return [
          `function ${ctx.name}<${this.F} extends TypeLambda>(F: Applicative<${this.F}>) {`,
          `  return function go<${params}, ${B}, ${this.R}, ${this.O}, ${this.E}>(self: ${input}, f: (a: ${A}) => ${this.kind(B)}): ${this.kind(output)} {`,
          ...indent(lines, '    '),
          '  }',
          '}'
        ].join('\n')
      }
    }
  }

  /** An expression for the function that maps, reduces or traverses through `target`. */
  callee(cls: Class, target: Target, node: Node): string {
    const resolved = this.ctx.resolve(cls, target, node)
    switch (resolved.kind) {
      case 'instance':
        return cls === 'Traversable' ? `${resolved.expr()}.traverse(F)` : `${resolved.expr()}.${methods[cls]}`
      case 'local': {
        const name = this.ctx.ensure(cls, resolved.d)
        if (cls === 'Traversable') return this.go && resolved.d === this.ctx.d ? 'go' : `${name}(F)`
        return name
      }
      case 'unknown':
        throw resolved.error
    }
  }

  /** A function body: a `switch` when the type is a union at the top, one statement otherwise. */
  private root(shape: Shape, statement: (shape: Shape) => string): Array<string> {
    if (shape.kind !== 'Union') return [statement(shape)]
    return [
      `switch (${access('self', shape.tag)}) {`,
      ...shape.cases.flatMap(c => [...c.values.map(v => `  case ${v}:`), `    ${statement(c.shape)}`]),
      '}'
    ]
  }

  condition(x: string, tag: string, values: Array<string>): string {
    const tests = values.map(v => `${access(x, tag)} === ${v}`)
    return tests.length === 1 ? tests[0] : `(${tests.join(' || ')})`
  }

  private chain(x: string, shape: Extract<Shape, { kind: 'Union' }>, branches: Array<string>): string {
    const last = branches.length - 1
    const head = branches
      .slice(0, last)
      .map((e, i) => `${this.condition(x, shape.tag, shape.cases[i].values)} ? ${e} : `)
    return `(${head.join('')}${branches[last]})`
  }

  /**
   * The value to spread when rebuilding a struct. Optional fields that are rebuilt are hidden from its type first, as
   * are those of an intersection member that is rebuilt whole: otherwise the result would be typed as possibly
   * keeping the old value.
   */
  spread(shape: Extract<Shape, { kind: 'Struct' }>, x: string): string {
    const rebuilt = shape.fields.flatMap(field => {
      if (field.name == null) return [`keyof ${this.ctx.inText(field.node)}`]
      return field.optional && field.shape.kind !== 'Const' ? [JSON.stringify(field.name)] : []
    })
    return rebuilt.length === 0 ? x : `(${x} as Omit<typeof ${x}, ${rebuilt.join(' | ')}>)`
  }

  /**
   * Narrowing a property path such as `self.a.b` does not carry into closures, so hand the narrowed value to a
   * function parameter when the continuation needs it.
   */
  narrowed(x: string, k: (x: string) => string | null): string | null {
    if (identifier.test(x)) return k(x)
    const v = this.ctx.local('x')
    const e = k(v)
    return e == null ? null : `(${v} => ${body(e)})(${x})`
  }

  /** A test for `x` being one of `kinds` at runtime, or with `negate` none of them. */
  is(x: string, kinds: Array<RuntimeKind>, negate = false): string {
    const eq = negate ? '!==' : '==='
    const tests = kinds.map(kind => {
      if (kind === 'null' || kind === 'undefined') return `${x} ${eq} ${kind}`
      if (kind !== 'array') return `typeof ${x} ${eq} ${JSON.stringify(kind)}`
      // Array.isArray does not narrow readonly arrays; this is the same function, typed so that it does.
      this.ctx.import(this.ctx.runtime('instances/Array'), 'isArray')
      return `${negate ? '!' : ''}isArray(${x})`
    })
    return negate ? tests.join(' && ') : tests.length === 1 ? tests[0] : `(${tests.join(' || ')})`
  }

  /**
   * A value that a test has found to be a member that stays as it is. Next to the hole itself (only with `allowUnlawful`),
   * TypeScript narrows the hole as well, to `A & string` for one, which a literal type such as `'none'` does not
   * accept; so say what it is.
   */
  same(shape: Extract<Shape, { kind: 'Choice' }>, x: string, type: () => string): string {
    return shape.rest.kind === 'Hole' ? `(${x} as ${type()})` : x
  }

  /**
   * An expression for each element of a tuple. From a rest element on they are counted from the end, and TypeScript
   * needs to be told their types again.
   */
  elems(shape: Extract<Shape, { kind: 'Tuple' }>, x: string): Array<string> {
    const n = shape.elems.length
    const rest = shape.elems.findIndex(elem => elem.rest)
    return shape.elems.map((elem, i) => {
      if (rest < 0 || i < rest) return `${x}[${i}]`
      const from =
        i === rest
          ? `${x}.slice(${[rest, ...(i === n - 1 ? [] : [i + 1 - n])].join(', ')})`
          : `${x}[${x}.length - ${n - i}]`
      return `(${from} as ${this.ctx.inText(elem.node)})`
    })
  }

  // map ---------------------------------------------------------------------------------------------------------------

  /** An expression for `x` with `f` applied at every hole, or `null` when `x` would be returned unchanged. */
  map(shape: Shape, x: string): string | null {
    switch (shape.kind) {
      case 'Const':
        return null

      case 'Hole':
        return `f(${x})`

      case 'Struct': {
        const parts: Array<string> = []
        for (const field of shape.fields) {
          if (field.name == null) {
            // Spread first: it may carry stale copies of the fields that follow.
            parts.unshift(`...${this.map(field.shape, x) ?? x}`)
            continue
          }
          const fx = access(x, field.name)
          const e = this.map(field.shape, fx)
          if (e == null) continue
          parts.push(
            field.optional ? `...(${fx} === undefined ? {} : { ${key(field.name)}: ${e} })` : `${key(field.name)}: ${e}`
          )
        }
        return parts.length === 0 ? null : `{ ...${this.spread(shape, x)}, ${parts.join(', ')} }`
      }

      case 'Tuple': {
        const xs = this.elems(shape, x)
        const elems = shape.elems.map((elem, i) => this.map(elem.shape, xs[i]))
        if (elems.every(e => e == null)) return null
        const items = elems.map((e, i) => `${shape.elems[i].rest ? '...' : ''}${e ?? xs[i]}`)
        return `([${items.join(', ')}] satisfies ${this.outText(shape.node)})`
      }

      case 'Choice': {
        const rest = this.map(shape.rest, x)
        const branches = shape.cases.map(c => this.map(c.shape, x))
        if (rest == null && branches.every(e => e == null)) return null
        const same = this.same(shape, x, () => this.outText(shape.node))
        const head = shape.cases.map((c, i) => `${this.is(x, c.kinds)} ? ${branches[i] ?? unchanged(same, c.kinds)} : `)
        return `(${head.join('')}${rest ?? x})`
      }

      case 'Union': {
        const branches = shape.cases.map(c => this.map(c.shape, x))
        if (branches.every(e => e == null)) return null
        return this.chain(
          x,
          shape,
          branches.map(e => e ?? x)
        )
      }

      case 'App':
        return `${this.callee('Covariant', shape.target, shape.node)}(${x}, ${this.mapper(shape.arg)})`

      case 'Fn': {
        const r = this.ctx.local('r')
        const e = this.map(shape.ret, r) ?? r
        const params = shape.thunk ? '' : `...args: Parameters<${this.ctx.inText(shape.node)}>`
        const call = shape.thunk ? '()' : '(...args)'
        return this.narrowed(x, y => `(${params}) => { const ${r} = ${y}${call}; return ${e} }`)
      }
    }
  }

  /** The function to hand to another type's `map`: `f` itself, or one that maps what that type is applied to. */
  mapper(arg: Shape): string {
    if (arg.kind === 'Hole') return 'f'
    const v = this.ctx.local('x')
    return `${v} => ${body(this.map(arg, v) ?? v)}`
  }

  // reduce ------------------------------------------------------------------------------------------------------------

  /** Statements that fold every hole in `x` into the accumulator variable `b`, left to right. */
  reduce(shape: Shape, x: string, b: string): Array<string> {
    switch (shape.kind) {
      case 'Const':
        return []

      case 'Hole':
        return [`${b} = f(${b}, ${x})`]

      case 'Struct':
        return shape.fields.flatMap(field => {
          const fx = field.name == null ? x : access(x, field.name)
          const lines = this.reduce(field.shape, fx, b)
          return field.optional && lines.length > 0 ? [`if (${fx} !== undefined) {`, ...indent(lines), '}'] : lines
        })

      case 'Tuple': {
        const xs = this.elems(shape, x)
        return shape.elems.flatMap((elem, i) => this.reduce(elem.shape, xs[i], b))
      }

      case 'Choice': {
        let lines = this.reduce(shape.rest, x, b)
        for (const c of shape.cases.toReversed()) {
          const inner = this.reduce(c.shape, x, b)
          if (inner.length > 0) {
            const otherwise = lines.length === 0 ? ['}'] : ['} else {', ...indent(lines), '}']
            lines = [`if (${this.is(x, c.kinds)}) {`, ...indent(inner), ...otherwise]
          } else if (lines.length > 0) {
            lines = [`if (${this.is(x, c.kinds, true)}) {`, ...indent(lines), '}']
          }
        }
        return lines
      }

      case 'Union': {
        const cases = shape.cases.flatMap(c => {
          const lines = this.reduce(c.shape, x, b)
          if (lines.length === 0) return []
          return [...c.values.map(v => `  case ${v}:`), ...indent(lines, '    '), '    break']
        })
        return cases.length === 0 ? [] : [`switch (${access(x, shape.tag)}) {`, ...cases, '}']
      }

      case 'App': {
        const fn = this.callee('Foldable', shape.target, shape.node)
        const [first, ...rest] = this.reducer(shape.arg)
        return [`${b} = ${fn}(${x}, ${b}, ${first}`, ...rest].map((line, i, all) =>
          i === all.length - 1 ? `${line})` : line
        )
      }

      case 'Fn': {
        if (!shape.thunk) throw this.needsArguments('Foldable', shape.node)
        const r = this.ctx.local('r')
        const lines = this.reduce(shape.ret, r, b)
        return lines.length === 0 ? [] : ['{', ...indent([`const ${r} = ${x}()`, ...lines]), '}']
      }
    }
  }

  /** The function to hand to another type's `reduce`, as lines: `f` itself, or one that folds what it is applied to. */
  reducer(arg: Shape): Array<string> {
    if (arg.kind === 'Hole') return ['f']
    const b1 = this.ctx.local('b')
    const x1 = this.ctx.local('x')
    return [`(${b1}, ${x1}) => {`, ...indent([...this.reduce(arg, x1, b1), `return ${b1}`]), '}']
  }

  needsArguments(cls: Class, node: Node): Unsupported {
    return new Unsupported(
      `${this.ctx.d.hole.getName()} occurs in the result of a function that takes parameters; ${cls} cannot be derived`,
      node
    )
  }

  // traverse ----------------------------------------------------------------------------------------------------------

  of(type: string, x: string): string {
    return `F.of<${type}, ${this.R}, ${this.O}, ${this.E}>(${x})`
  }

  /** Combine effects left to right with `product`, then rebuild the value from their results. */
  private combine(effects: Array<string>, vars: Array<string>, type: string, build: string): string {
    let acc = effects[0]
    let pattern = vars[0]
    for (let i = 1; i < effects.length; i++) {
      acc = `F.product(${acc}, ${effects[i]})`
      pattern = `[${pattern}, ${vars[i]}]`
    }
    return `F.map(${acc}, (${pattern}): ${type} => ${body(build)})`
  }

  /**
   * An expression that runs `f` at every hole in `x` and rebuilds it inside the applicative, or `null` when `x` has
   * no holes.
   *
   * `Kind<F, ...>` is invariant in its last argument for an abstract `F`, so the expression's type must be exact:
   * `type` when given, otherwise the mapped type of the shape's own syntax node.
   */
  traverse(shape: Shape, x: string, type: string | null): string | null {
    switch (shape.kind) {
      case 'Const':
        return null

      case 'Hole': {
        if (type == null) return `f(${x})`
        const v = this.ctx.local('v')
        return `F.map(f(${x}), (${v}): ${type} => ${v})`
      }

      case 'Struct': {
        const effects: Array<string> = []
        const vars: Array<string> = []
        const parts: Array<string> = []
        for (const field of shape.fields) {
          if (field.name == null) {
            const v = this.ctx.local('v')
            effects.push(this.traverse(field.shape, x, null) ?? this.of(this.outText(field.node), x))
            vars.push(v)
            // Spread first: it may carry stale copies of the fields that follow.
            parts.unshift(`...${v}`)
            continue
          }
          const fx = access(x, field.name)
          if (!field.optional) {
            const e = this.traverse(field.shape, fx, null)
            if (e == null) continue
            const v = this.ctx.local('v')
            effects.push(e)
            vars.push(v)
            parts.push(`${key(field.name)}: ${v}`)
            continue
          }
          const optional = orUndefined(this.outText(field.node))
          const e = this.narrowed(fx, y => this.traverse(field.shape, y, optional))
          if (e == null) continue
          const v = this.ctx.local('v')
          effects.push(`(${fx} === undefined ? ${this.of(optional, 'undefined')} : ${e})`)
          vars.push(v)
          parts.push(`...(${v} === undefined ? {} : { ${key(field.name)}: ${v} })`)
        }
        if (effects.length === 0) return null
        return this.combine(
          effects,
          vars,
          type ?? this.outText(shape.node),
          `{ ...${this.spread(shape, x)}, ${parts.join(', ')} }`
        )
      }

      case 'Tuple': {
        const effects: Array<string> = []
        const vars: Array<string> = []
        const xs = this.elems(shape, x)
        const elems = shape.elems.map((elem, i) => {
          const spread = elem.rest ? '...' : ''
          const e = this.traverse(elem.shape, xs[i], null)
          if (e == null) return spread + xs[i]
          const v = this.ctx.local('v')
          effects.push(e)
          vars.push(v)
          return spread + v
        })
        if (effects.length === 0) return null
        return this.combine(effects, vars, type ?? this.outText(shape.node), `[${elems.join(', ')}]`)
      }

      case 'Choice': {
        const wide = type ?? this.outText(shape.node)
        const rest = this.narrowed(x, y => this.traverse(shape.rest, y, wide))
        const branches = shape.cases.map(c =>
          c.shape.kind === 'Const' ? null : this.narrowed(x, y => this.traverse(c.shape, y, wide))
        )
        if (rest == null && branches.every(e => e == null)) return null
        const same = this.same(shape, x, () => wide)
        const head = shape.cases.map(
          (c, i) => `${this.is(x, c.kinds)} ? ${branches[i] ?? this.of(wide, unchanged(same, c.kinds))} : `
        )
        return `(${head.join('')}${rest ?? this.of(wide, x)})`
      }

      case 'Union': {
        const wide = type ?? this.outText(shape.node)
        const branches = shape.cases.map(c => this.narrowed(x, y => this.traverse(c.shape, y, wide)))
        if (branches.every(e => e == null)) return null
        return this.chain(
          x,
          shape,
          branches.map(e => e ?? this.of(wide, x))
        )
      }

      case 'App': {
        const fn = this.callee('Traversable', shape.target, shape.node)
        const e = `${fn}(${x}, ${this.traverser(shape)})`
        if (type == null) return e
        const v = this.ctx.local('v')
        return `F.map(${e}, (${v}): ${type} => ${v})`
      }

      case 'Fn': {
        if (!shape.thunk) throw this.needsArguments('Traversable', shape.node)
        const r = this.ctx.local('r')
        const e = this.traverse(shape.ret, r, null)
        if (e == null) return null
        // Run the function now, and hand back one that returns the traversed result.
        const v = this.ctx.local('v')
        return `(${r} => F.map(${e}, (${v}): ${type ?? `(${this.outText(shape.node)})`} => () => ${v}))(${x}())`
      }
    }
  }

  /** The function to hand to another type's `traverse`: `f` itself, or one that traverses what it is applied to. */
  traverser(shape: Extract<Shape, { kind: 'App' }>): string {
    if (shape.arg.kind === 'Hole') return 'f'
    const v = this.ctx.local('x')
    return `${v} => ${this.traverse(shape.arg, v, null) ?? this.of(this.outText(shape.node), v)}`
  }
}

/** Recursion on the call stack. */
export const recursive: Backend = {
  emit: (cls, ctx) => new Recursive(ctx, true).emit(cls)
}
