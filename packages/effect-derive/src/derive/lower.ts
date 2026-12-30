import {
  type EntityName,
  type ExpressionWithTypeArguments,
  type Identifier,
  type InterfaceDeclaration,
  Node,
  type SourceFile,
  SyntaxKind,
  type TypeAliasDeclaration,
  type TypeElementTypes,
  type TypeParameterDeclaration
} from 'ts-morph'
import { braces, type Doc, group, indent, join, late, list, sep, text } from './Doc.ts'
import { readDirectives } from './directives.ts'
import { DeriveError } from './errors.ts'
import { cataType, reduceTypeF, type TypeF_Member } from './Type.derived.ts'
import type { Elem, FnParam, Member, Type } from './Type.ts'

export type Decl = TypeAliasDeclaration | InterfaceDeclaration
export type Ref = Extract<Type, { kind: 'Ref' }>

/** What a base functor, or the base functors of a family, say of themselves in an error message. */
export interface Origin {
  /** What a node of the user's source is part of: `the base functor of Expr`, or `the family Syntax, in Stmt`. */
  where(at: Node): string
  /** What the new type parameter stands in for, as the user wrote it: `Expr<Ann>`; in a family, the sort under `key`. */
  recursion(key: string | undefined): string
  /** The new type parameter: the children, or the record of carriers. */
  param: TParam
  /** The type of the user's that the base functors are made for. */
  owner: Decl
  /** How a message names the place of the owner's `@allow-unlawful` directive: `the type`, or the family by name. */
  directive: string
  /** What is said of one that is not in a covariant position: `such a type has no base functor`. */
  lacks: string
}

/** A type parameter. Two are the same only when they are the same object. */
export class TParam {
  readonly name: string
  readonly node: TypeParameterDeclaration | undefined
  /** The properties of a record parameter that the generator makes up. One of the user's has those of its constraint. */
  readonly keys: ReadonlyArray<string> | undefined
  #constraint: Type | undefined

  constructor(name: string, node?: TypeParameterDeclaration, constraint?: Type, keys?: ReadonlyArray<string>) {
    this.name = name
    this.node = node
    this.keys = keys
    this.#constraint = constraint
  }

  get constraint(): Type | undefined {
    const node = this.node?.getConstraint()
    if (this.#constraint == null && node != null) this.#constraint = lower(node)
    return this.#constraint
  }

  get default(): Type | undefined {
    const node = this.node?.getDefault()
    return node == null ? undefined : lower(node)
  }
}

/**
 * A type alias or an interface, or a copy of one that a base functor makes (which has an `origin`). `raw` is what it
 * is declared as; `body` is that with nothing left out: the members an interface inherits, what `this` stands for,
 * and the type arguments that a reference leaves to defaults which depend on the others.
 */
export class Declared {
  readonly name: string
  /** The user's declaration; for a copy, the one it is a copy of. */
  readonly decl: Decl
  readonly params: ReadonlyArray<TParam>
  readonly origin: Origin | undefined
  readonly isInterface: boolean
  readonly external: boolean
  allowUnlawful: boolean
  discriminator: string | undefined
  readonly #make: (() => Type) | undefined
  #body: Type | undefined
  #raw: Type | undefined

  constructor(name: string, decl: Decl, params: ReadonlyArray<TParam>, origin?: Origin, make?: () => Type) {
    this.name = name
    this.decl = decl
    this.params = params
    this.origin = origin
    this.#make = make
    this.isInterface = make == null && Node.isInterfaceDeclaration(decl)
    this.external = isExternal(decl.getSourceFile())
    this.allowUnlawful = !this.external && readDirectives(decl, 'allow-unlawful').length > 0
    this.discriminator = this.external ? undefined : readDirectives(decl, 'discriminator')[0]
  }

  get raw(): Type {
    if (this.#make != null) return this.body
    const { decl } = this
    this.#raw ??= Node.isInterfaceDeclaration(decl)
      ? { kind: 'Object', node: decl, members: decl.getMembers().map(lowerMember) }
      : lower(decl.getTypeNodeOrThrow())
    return this.#raw
  }

  /** What an interface extends, as written. */
  get bases(): Array<Ref> {
    return Node.isInterfaceDeclaration(this.decl) && this.#make == null ? this.decl.getExtends().map(lowerBase) : []
  }

  get body(): Type {
    this.#body ??= this.#make == null ? complete(this) : this.#make()
    return this.#body
  }
}

const params = new WeakMap<TypeParameterDeclaration, TParam>()
const declared = new WeakMap<Decl, Declared>()

export function paramOf(node: TypeParameterDeclaration): TParam {
  let param = params.get(node)
  if (param == null) {
    param = new TParam(node.getName(), node)
    params.set(node, param)
  }
  return param
}

export function declaredOf(decl: Decl): Declared {
  let found = declared.get(decl)
  if (found == null) {
    found = new Declared(decl.getName(), decl, decl.getTypeParameters().map(paramOf))
    declared.set(decl, found)
  }
  return found
}

// Names ---------------------------------------------------------------------------------------------------------------

export function isExternal(sourceFile: SourceFile): boolean {
  return sourceFile.isInNodeModules() || sourceFile.isFromExternalLibrary() || sourceFile.isDeclarationFile()
}

export function leftmost(name: Node): Identifier | undefined {
  let cur = name
  while (Node.isQualifiedName(cur)) cur = cur.getLeft()
  return Node.isIdentifier(cur) ? cur : undefined
}

/** The declaration that a name stands for: of a type where there is one, following imports. */
export function declarationOf(name: Node): Node | undefined {
  const id = Node.isPropertyAccessExpression(name)
    ? name.getNameNode()
    : Node.isQualifiedName(name)
      ? name.getRight()
      : name
  let symbol = id.getSymbol()
  if (symbol?.isAlias()) symbol = symbol.getAliasedSymbol() ?? symbol
  const decls = symbol?.getDeclarations() ?? []
  return (
    decls.find(
      d => Node.isTypeAliasDeclaration(d) || Node.isInterfaceDeclaration(d) || Node.isTypeParameterDeclaration(d)
    ) ?? decls[0]
  )
}

/** The name of a property or a method, when it is a plain one: an identifier, a number or a string. */
export function memberName(member: Node): string | undefined {
  if (!Node.isPropertySignature(member) && !Node.isMethodSignature(member)) return undefined
  const name = member.getNameNode()
  if (Node.isIdentifier(name) || Node.isNumericLiteral(name)) return name.getText()
  return Node.isStringLiteral(name) ? name.getLiteralValue() : undefined
}

// Syntax to Type ------------------------------------------------------------------------------------------------------

function ref(node: Node, name: EntityName | Node, decl: Node | undefined, args: Array<Type>): Ref {
  const target = Node.isTypeAliasDeclaration(decl) || Node.isInterfaceDeclaration(decl) ? declaredOf(decl) : undefined
  return { kind: 'Ref', node, name: name.getText(), id: leftmost(name), decl, target, args }
}

function lowerBase(base: ExpressionWithTypeArguments): Ref {
  const name = base.getExpression()
  const decl = Node.isIdentifier(name) || Node.isPropertyAccessExpression(name) ? declarationOf(name) : undefined
  return ref(base, name, decl, base.getTypeArguments().map(lower))
}

export function lower(node: Node): Type {
  if (Node.isParenthesizedTypeNode(node)) return { kind: 'Paren', node, type: lower(node.getTypeNode()) }
  if (Node.isThisTypeNode(node)) return { kind: 'This', node }
  if (Node.isTypeReference(node)) {
    const decl = declarationOf(node.getTypeName())
    // The compiler would report it too, but only once the generated file exists and fails to compile.
    if (decl == null && (leftmost(node.getTypeName())?.getSymbol()?.getDeclarations().length ?? 0) === 0) {
      throw new DeriveError(`Cannot find the type ${node.getTypeName().getText()}`, node)
    }
    const args = node.getTypeArguments().map(lower)
    if (Node.isTypeParameterDeclaration(decl) && args.length === 0) return { kind: 'Param', node, param: paramOf(decl) }
    return ref(node, node.getTypeName(), decl, args)
  }
  if (Node.isTypeLiteral(node)) return { kind: 'Object', node, members: node.getMembers().map(lowerMember) }
  if (Node.isUnionTypeNode(node)) return { kind: 'Union', node, types: node.getTypeNodes().map(lower) }
  if (Node.isIntersectionTypeNode(node)) return { kind: 'Intersection', node, types: node.getTypeNodes().map(lower) }
  if (Node.isArrayTypeNode(node)) {
    return { kind: 'Array', node, readonly: false, elem: lower(node.getElementTypeNode()) }
  }
  if (Node.isTupleTypeNode(node)) return { kind: 'Tuple', node, readonly: false, elems: node.getElements().map(elem) }
  if (Node.isTypeOperatorTypeNode(node) && node.getOperator() === SyntaxKind.ReadonlyKeyword) {
    const inner = lower(node.getTypeNode())
    if (inner.kind === 'Array' || inner.kind === 'Tuple') return { ...inner, node, readonly: true }
  }
  if (Node.isFunctionTypeNode(node) && node.getTypeParameters().length === 0) {
    return { kind: 'Fn', node, params: node.getParameters().map(fnParam), ret: lower(node.getReturnTypeNodeOrThrow()) }
  }
  if (Node.isIndexedAccessTypeNode(node)) {
    return { kind: 'Indexed', node, object: lower(node.getObjectTypeNode()), index: lower(node.getIndexTypeNode()) }
  }
  if (Node.isLiteralTypeNode(node)) {
    const literal = node.getLiteral()
    // A template without substitutions is a string literal: `a` is 'a'.
    const isString = Node.isStringLiteral(literal) || Node.isNoSubstitutionTemplateLiteral(literal)
    const value = isString ? literal.getLiteralValue() : undefined
    return { kind: 'Literal', node, text: node.getText(), value }
  }
  if (node.getChildCount() === 0) return { kind: 'Keyword', node, text: node.getText() }
  return { kind: 'Opaque', node, ...pieces(node) }
}

function elem(node: Node): Elem {
  let inner = node
  let label = ''
  let rest = false
  let optional = false
  if (Node.isNamedTupleMember(inner)) {
    label = inner.getName()
    optional = inner.hasQuestionToken()
    rest = inner.getDotDotDotToken() != null
    inner = inner.getTypeNode()
  }
  const optionalType = inner.asKind(SyntaxKind.OptionalType)
  if (optionalType != null) {
    optional = true
    inner = optionalType.getTypeNode()
  }
  if (Node.isRestTypeNode(inner)) {
    rest = true
    inner = inner.getTypeNode()
  }
  return { node, label, rest, optional, type: lower(inner) }
}

function fnParam(node: Node): FnParam {
  if (!Node.isParameterDeclaration(node)) throw new Error(`Not a parameter: ${node.getKindName()}`)
  const name = node.getNameNode()
  const type = node.getTypeNode()
  return {
    node,
    name: name.getText().replace(/\s*\n\s*/g, ' '),
    plain: Node.isIdentifier(name) && name.getText() !== 'this' && type != null,
    rest: node.isRestParameter(),
    optional: node.hasQuestionToken(),
    type: type == null ? { kind: 'Keyword', node, text: 'any' } : lower(type),
    typed: type != null
  }
}

function lowerMember(member: TypeElementTypes): Member {
  const name = memberName(member)
  const type = Node.isPropertySignature(member) ? member.getTypeNode() : undefined
  if (Node.isPropertySignature(member) && name != null && type != null) {
    return {
      kind: 'Property',
      node: member,
      name,
      key: member.getNameNode().getText(),
      readonly: member.isReadonly(),
      optional: member.hasQuestionToken(),
      type: lower(type),
      allowed: false
    }
  }
  if (Node.isIndexSignatureDeclaration(member)) {
    return {
      kind: 'IndexSignature',
      node: member,
      readonly: member.isReadonly(),
      param: member.getKeyName(),
      key: lower(member.getKeyTypeNode()),
      type: lower(member.getReturnTypeNodeOrThrow())
    }
  }
  const { texts, types } = pieces(member)
  texts[texts.length - 1] = texts[texts.length - 1].replace(/[;,]$/, '')
  return { kind: 'Other', node: member, name, texts, types }
}

/** How tightly a type binds: 0 for a function or a conditional type, then a union, an intersection, an operator, and 4 for the rest. */
export function levelOf(type: Type): number {
  switch (type.kind) {
    case 'Fn':
      return 0
    case 'Union':
      return 1
    case 'Intersection':
      return 2
    case 'Array':
    case 'Tuple':
      return type.readonly ? 3 : 4
    case 'Opaque':
      return opaqueLevel(type.node)
    default:
      return 4
  }
}

function opaqueLevel(node: Node): number {
  const kind = node.getKind()
  if (kind === SyntaxKind.ConditionalType || kind === SyntaxKind.FunctionType || kind === SyntaxKind.ConstructorType) {
    return 0
  }
  return kind === SyntaxKind.TypeOperator || kind === SyntaxKind.InferType ? 3 : 4
}

/**
 * The text of `node` on one line and without its comments, cut at the types directly inside it, which are lowered.
 * A parenthesised type is left as text around the type inside.
 */
function pieces(node: Node): { texts: Array<string>; types: Array<Type>; levels: Array<number> } {
  const source = node.getSourceFile().getFullText()
  const texts = ['']
  const types: Array<Type> = []
  const levels: Array<number> = []
  let end = node.getStart()
  const skip = (start: number): void => {
    const between = source.slice(end, start)
    // A comment leaves a space, except where the source would have none: after an opening bracket, or before a
    // closing one or a separator.
    const tight = /[<([]/.test(source[end - 1]) || /[>)\],;]/.test(source[start])
    texts[texts.length - 1] += /\S/.test(between) ? (tight ? '' : ' ') : between.replace(/\s*\n\s*/g, ' ')
  }
  const visit = (n: Node): void => {
    if (Node.isJSDoc(n) || Node.isCommentNode(n)) return
    const parent = n.getParent()
    // In `this is T`, the first `this` is a value.
    const value = Node.isTypePredicate(parent) && parent.getParameterNameNode() === n
    if (n !== node && Node.isTypeNode(n) && !Node.isParenthesizedTypeNode(n) && !value) {
      skip(n.getStart())
      const type = lower(n)
      types.push(type)
      levels.push(levelOf(type))
      texts.push('')
      end = n.getEnd()
      return
    }
    const children = n.getChildren()
    if (children.length > 0) {
      for (const child of children) visit(child)
      return
    }
    skip(n.getStart())
    texts[texts.length - 1] += n.getText()
    end = Math.max(end, n.getEnd())
  }
  visit(node)
  return { texts, types, levels }
}

// Passes over a Type --------------------------------------------------------------------------------------------------

const or = (a: boolean, b: boolean): boolean => a || b

export function bare(type: Type): Type {
  while (type.kind === 'Paren') type = type.type
  return type
}

/** An object type that has one member, for the passes that take a type. */
export function holding(member: Member): Type {
  return { kind: 'Object', node: member.node, members: [member] }
}

/** Whether a type mentions one of the type parameters `among`, or without those, any type parameter. */
export function mentions(type: Type, among?: ReadonlyArray<TParam>): boolean {
  return cataType<boolean>(type, layer =>
    layer.kind === 'Param' ? among == null || among.includes(layer.param) : reduceTypeF(layer, false, or)
  )
}

/** Whether a type mentions a type parameter, `this`, or a type of the user's, which a base functor may replace. */
function isOpen(type: Type): boolean {
  return cataType<boolean>(
    type,
    layer =>
      layer.kind === 'Param' ||
      layer.kind === 'This' ||
      (layer.kind === 'Ref' && layer.target != null && !layer.target.external) ||
      reduceTypeF(layer, false, or)
  )
}

/** `type` with each type parameter that `env` has replaced. What replaces one is reported where that one was. */
export function substitute(type: Type, env: ReadonlyMap<TParam, Type>): Type {
  return cataType<Type>(type, layer => {
    const to = layer.kind === 'Param' ? env.get(layer.param) : undefined
    return to == null ? layer : { ...to, node: layer.node }
  })
}

/**
 * Whether a reference leaves out type arguments that hold something of those it has: `Pair<A>`, for a
 * `Pair<X, Y = X>` of the user's. It says less than it means, so it is analysed as `Pair<A, A>`.
 */
function leavesOut({ target, args }: { target: Declared | undefined; args: ReadonlyArray<Type> }): boolean {
  if (target == null || target.external || args.length === 0 || args.length >= target.params.length) return false
  const open = args.map(isOpen)
  for (const param of target.params.slice(args.length)) {
    const fallback = param.default
    open.push(fallback != null && target.params.some((other, i) => open[i] && mentions(fallback, [other])))
  }
  return open.slice(args.length).includes(true)
}

/** The type arguments `given` to `target` at `at`, followed by the defaults of the type parameters they leave out. */
function withDefaults(target: Declared, given: ReadonlyArray<Type>, at: Node): Array<Type> {
  const all = [...given]
  for (const param of target.params.slice(given.length)) {
    const fallback = param.default
    if (fallback == null) throw new DeriveError(`${at.getText()} is missing a type argument`, at)
    // A default mentions only the type parameters before its own.
    all.push(substitute(fill(fallback), new Map(all.map((arg, i) => [target.params[i], arg]))))
  }
  return all
}

/** `type` with `self` for `this`, and with the type arguments written out that a reference leaves to its defaults. */
function fill(type: Type, self?: Type): Type {
  return cataType<Type>(type, layer => {
    if (layer.kind === 'This' && self != null) return { ...self, node: layer.node }
    if (layer.kind !== 'Ref' || layer.target == null || !leavesOut(layer)) return layer
    return { ...layer, args: withDefaults(layer.target, layer.args, layer.node) }
  })
}

/**
 * The members of an interface, or of an alias of an object type, after those it inherits and in place of the
 * inherited ones of the same name. `env` is what its type parameters stand for.
 */
function membersOf(d: Declared, env: ReadonlyMap<TParam, Type>, seen: ReadonlySet<Declared>): Array<Member> {
  const inherited = d.bases.flatMap(base => {
    const target = base.target
    if (
      target == null ||
      target.external ||
      seen.has(target) ||
      !(target.isInterface || target.raw.kind === 'Object')
    ) {
      throw new DeriveError(
        `${d.name} extends ${base.node.getText()}, whose members cannot be listed: only an interface, or an alias of an object type, that is declared in your own sources can be inherited from. Write the members out`,
        base.node
      )
    }
    const args = withDefaults(
      target,
      base.args.map(arg => substitute(fill(arg), env)),
      base.node
    )
    return membersOf(target, new Map(target.params.map((param, i) => [param, args[i]])), new Set(seen).add(d))
  })
  const raw = substitute(d.raw, env)
  const own = (raw.kind === 'Object' ? raw.members : []).map(
    (member): Member => (member.kind === 'Property' ? { ...member, allowed: d.allowUnlawful } : member)
  )
  const name = (member: Member): string | undefined => (member.kind === 'IndexSignature' ? undefined : member.name)
  const overridden = new Set(own.map(name))
  const kept = inherited.filter(
    (member, i) =>
      name(member) == null ||
      (!overridden.has(name(member)) && inherited.findIndex(other => name(other) === name(member)) === i)
  )
  return [...kept, ...own]
}

function complete(d: Declared): Type {
  const { decl } = d
  const args = d.params.map((param): Type => ({ kind: 'Param', node: decl, param }))
  const self: Ref = { kind: 'Ref', node: decl, name: d.name, id: decl.getNameNode(), decl, target: d, args }
  if (!d.isInterface) return fill(d.raw, self)
  return fill({ kind: 'Object', node: decl, members: membersOf(d, new Map(), new Set()) }, self)
}

/** The type aliases and interfaces in the user's sources that a declaration refers to, directly or through others. */
export function reachable(from: Declared): Set<Declared> {
  const seen = new Set<Declared>()
  const visit = (d: Declared): void => {
    const found: Array<Declared> = []
    cataType<void>(d.body, layer => {
      if (layer.kind === 'Ref' && layer.target != null && !layer.target.external) found.push(layer.target)
    })
    for (const target of found) {
      if (seen.has(target)) continue
      seen.add(target)
      visit(target)
    }
  }
  visit(from)
  return seen
}

// Type to text --------------------------------------------------------------------------------------------------------

/** A type as it is printed, and how tightly it binds ({@link levelOf}). */
export interface Printed {
  doc: Doc
  level: number
}

const atom = (doc: Doc): Printed => ({ doc, level: 4 })

/** In a position that takes types of `level` or tighter. */
const fit = (printed: Printed, level: number): Doc => (printed.level < level ? ['(', printed.doc, ')'] : printed.doc)

function weave(texts: ReadonlyArray<string>, types: ReadonlyArray<Doc>): Doc {
  return texts.flatMap((part, i) => (i === 0 ? [part] : [types[i - 1], part]))
}

function printMember(member: TypeF_Member<Printed>): Doc {
  const readonly = member.kind !== 'Other' && member.readonly ? 'readonly ' : ''
  switch (member.kind) {
    case 'Property':
      return [`${readonly}${member.key}${member.optional ? '?' : ''}: `, member.type.doc]
    case 'IndexSignature':
      return [`${readonly}[${member.param}: `, member.key.doc, ']: ', member.type.doc]
    case 'Other':
      return weave(
        member.texts,
        member.types.map(type => type.doc)
      )
  }
}

/**
 * A type as the user wrote it, but for comments and line breaks. `rename` says what to write for a type parameter in
 * place of its name. A union that does not fit on a line is one member to a line, each after a `|`.
 */
export function typeDoc(type: Type, rename: (param: TParam) => Printed | undefined = () => undefined): Doc {
  const { doc } = cataType<Printed>(type, layer => {
    switch (layer.kind) {
      case 'Param':
        return rename(layer.param) ?? atom(layer.param.name)
      case 'This':
        return atom('this')
      case 'Ref': {
        const args = layer.args.map(arg => arg.doc)
        return atom(args.length === 0 ? layer.name : [layer.name, list('<', args, '>')])
      }
      case 'Object':
        return atom(layer.members.length === 0 ? '{}' : braces(layer.members.map(printMember)))
      case 'Tuple': {
        const elems = layer.elems.map(({ label, rest, optional, type: { doc } }) => {
          const dots = rest ? '...' : ''
          return label === '' ? [dots, doc, optional ? '?' : ''] : [`${dots}${label}${optional ? '?' : ''}: `, doc]
        })
        return { doc: [layer.readonly ? 'readonly ' : '', list('[', elems, ']')], level: layer.readonly ? 3 : 4 }
      }
      case 'Array':
        return { doc: [layer.readonly ? 'readonly ' : '', fit(layer.elem, 4), '[]'], level: layer.readonly ? 3 : 4 }
      case 'Union': {
        const members = layer.types.map(member => fit(member, 2))
        return { doc: group(indent([sep('', '\n| '), join(sep(' | ', '\n| '), members.map(indent))])), level: 1 }
      }
      case 'Intersection': {
        const members = layer.types.map(member => fit(member, 3))
        return { doc: join(' & ', members), level: 2 }
      }
      case 'Fn': {
        const params = layer.params.map(param => [
          `${param.rest ? '...' : ''}${param.name}${param.optional ? '?' : ''}`,
          param.typed ? [': ', param.type.doc] : ''
        ])
        return { doc: [list('(', params, ')'), ' => ', layer.ret.doc], level: 0 }
      }
      case 'Indexed':
        return atom([fit(layer.object, 4), '[', layer.index.doc, ']'])
      case 'Paren':
        return atom(['(', layer.type.doc, ')'])
      case 'Literal':
      case 'Keyword':
        return atom(layer.text)
      case 'Opaque': {
        const types = layer.types.map((inner, i) => fit(inner, layer.levels[i]))
        return { doc: weave(layer.texts, types), level: opaqueLevel(layer.node) }
      }
    }
  })
  return late(doc)
}

/** A type on one line. */
export function typeText(type: Type, rename?: (param: TParam) => Printed | undefined): string {
  return text(typeDoc(type, rename))
}

/** A member of an object type as text, without a separator. */
export function memberText(member: Member): string {
  return typeText(holding(member)).slice(2, -2)
}

/** A type parameter as it is declared, without its default: `K extends string`. */
export function paramText(param: TParam, rename?: (param: TParam) => Printed | undefined): string {
  const constraint = param.constraint
  return constraint == null ? param.name : `${param.name} extends ${typeText(constraint, rename)}`
}
