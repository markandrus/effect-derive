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
import { queryName } from './Printer/vocabulary.ts'
import {
  anaType,
  cataType,
  mapTypeF_Member,
  reduceTypeF,
  type TypeF,
  type TypeF_Elem,
  type TypeF_FnParam,
  type TypeF_Member
} from './Type.derived.ts'
import type { Member, Type } from './Type.ts'

export type Decl = TypeAliasDeclaration | InterfaceDeclaration
export type Ref = Extract<Type, { kind: 'Ref' }>

/**
 * Describes the base functor, or the base functors of a family, that a copy of a declaration is made for. Error
 * messages use it to describe a place in the copy in terms of what the user wrote.
 */
export interface Origin {
  /**
   * Returns a description of what a node of the user's source is part of: `the base functor of Expr`, or
   * `the family Syntax, in Stmt`.
   */
  where(at: Node): string
  /**
   * Returns the recursive reference that the new type parameter replaces, as the user wrote it: `Expr<Ann>`. In a
   * family, `key` says which sort is meant.
   */
  recursion(key: string | undefined): string
  /**
   * The new type parameter of the base functor. It stands for the children, or in a family for the record of carriers.
   */
  param: TParam
  /** The user's declaration that the base functors are generated for. */
  owner: Decl
  /**
   * How an error message refers to the place where the owner's `@allow-unlawful` directive goes: `the type`, or the
   * family by its name.
   */
  directive: string
  /**
   * The end of the error message for a child that is not in a covariant position: `such a type has no base functor`.
   */
  lacks: string
}

/**
 * A type parameter. Type parameters are compared by identity: two objects with the same name are two different type
 * parameters.
 */
export class TParam {
  readonly name: string
  readonly node: TypeParameterDeclaration | undefined
  /**
   * The property names of a record parameter that the generator creates for a family. It is undefined for a type
   * parameter of the user's: the properties of a user's record parameter are read from its constraint.
   */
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
 * A type alias or an interface. It can also be a copy of one that is made for a base functor, and such a copy has an
 * `origin`.
 */
export class Declared {
  readonly name: string
  /** The user's declaration. For a copy, it is the declaration that the copy is made from. */
  readonly decl: Decl
  readonly params: ReadonlyArray<TParam>
  /** Set for a copy that is made for a base functor. It is undefined for a declaration of the user's. */
  readonly origin: Origin | undefined
  readonly isInterface: boolean
  /** Whether the declaration is outside the user's sources: in a package or in a declaration file. */
  readonly external: boolean
  allowUnlawful: boolean
  /** The property that the declaration's `@discriminator` directive names, when it has one. */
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

  /** The type as it is declared. For an interface, it is an object type with the interface's own members only. */
  get raw(): Type {
    if (this.#make != null) return this.body
    const { decl } = this
    this.#raw ??= lower(Node.isInterfaceDeclaration(decl) ? decl : decl.getTypeNodeOrThrow())
    return this.#raw
  }

  /** The types that an interface extends, as written. It is empty for a type alias and for a copy. */
  get bases(): Array<Ref> {
    return Node.isInterfaceDeclaration(this.decl) && this.#make == null ? this.decl.getExtends().map(lowerBase) : []
  }

  /**
   * The type with everything filled in that the declaration leaves out:
   *
   * - the members that an interface inherits
   * - the interface itself in place of `this`
   * - the type arguments that a reference leaves to defaults, when those defaults depend on the arguments that it does
   *   give (see {@link leavesOut})
   */
  get body(): Type {
    this.#body ??= this.#make == null ? complete(this) : this.#make()
    return this.#body
  }
}

const params = new WeakMap<TypeParameterDeclaration, TParam>()
const declared = new WeakMap<Decl, Declared>()

/** Returns the {@link TParam} of a type parameter declaration. The same declaration always gives the same object. */
export function paramOf(node: TypeParameterDeclaration): TParam {
  let param = params.get(node)
  if (param == null) {
    param = new TParam(node.getName(), node)
    params.set(node, param)
  }
  return param
}

/** Returns the {@link Declared} of a type alias or an interface. The same declaration always gives the same object. */
export function declaredOf(decl: Decl): Declared {
  let found = declared.get(decl)
  if (found == null) {
    found = new Declared(decl.getName(), decl, decl.getTypeParameters().map(paramOf))
    declared.set(decl, found)
  }
  return found
}

// Names ---------------------------------------------------------------------------------------------------------------

/** Returns whether a source file is outside the user's sources: in a package, or a declaration file. */
export function isExternal(sourceFile: SourceFile): boolean {
  return sourceFile.isInNodeModules() || sourceFile.isFromExternalLibrary() || sourceFile.isDeclarationFile()
}

/** Returns the first identifier of a qualified name: `O` in `O.Option`. */
export function leftmost(name: Node): Identifier | undefined {
  let cur = name
  while (Node.isQualifiedName(cur)) cur = cur.getLeft()
  return Node.isIdentifier(cur) ? cur : undefined
}

/**
 * Returns the declaration that a name refers to, following imports. When the name has several declarations, the
 * declaration of a type alias, an interface or a type parameter is preferred.
 */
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

/**
 * Returns the name of a property or a method when the name is plain: an identifier, a number or a string. Returns
 * `undefined` for a computed name, and for any other kind of member.
 */
export function memberName(member: Node): string | undefined {
  if (!Node.isPropertySignature(member) && !Node.isMethodSignature(member)) return undefined
  const name = member.getNameNode()
  if (Node.isIdentifier(name) || Node.isNumericLiteral(name)) return name.getText()
  return Node.isStringLiteral(name) ? name.getLiteralValue() : undefined
}

// Syntax to Type ------------------------------------------------------------------------------------------------------

/** One layer of a {@link Type}. Its children are syntax nodes that are still to be converted. */
type Layer = TypeF<Node>

function ref<X>(
  node: Node,
  name: EntityName | Node,
  decl: Node | undefined,
  args: Array<X>
): Extract<TypeF<X>, { kind: 'Ref' }> {
  const target = Node.isTypeAliasDeclaration(decl) || Node.isInterfaceDeclaration(decl) ? declaredOf(decl) : undefined
  return { kind: 'Ref', node, name: name.getText(), id: leftmost(name), decl, target, args }
}

/**
 * Converts one type that an interface extends, such as `Base<A>` in `interface I<A> extends Base<A>`.
 *
 * This is the same unfold as {@link lower}, with its first step written out. The first layer is built here, because it
 * is always a `Ref` and the caller needs that in the type: `anaType` returns a `Type` of any case. The type arguments
 * are converted by `lower`.
 */
function lowerBase(base: ExpressionWithTypeArguments): Ref {
  const name = base.getExpression()
  const decl = Node.isIdentifier(name) || Node.isPropertyAccessExpression(name) ? declarationOf(name) : undefined
  return ref(base, name, decl, base.getTypeArguments().map(lower))
}

/**
 * Converts syntax into a {@link Type}. Syntax that has no case of its own becomes `Opaque`.
 *
 * The syntax is the node of a type. It can also be an interface declaration, which becomes an object type with the
 * interface's own members.
 *
 * `lower` is an unfold: {@link layerOf} converts one node and returns its children as syntax, and the generated
 * `anaType` converts the children in the same way.
 */
export function lower(node: Node): Type {
  return anaType(node, layerOf)
}

/**
 * Converts one syntax node into one layer of a {@link Type}. The children of the layer are the syntax nodes of the
 * types inside it, which {@link lower} converts next. For `Option<A>[]`, the layer is an `Array` whose `elem` is the
 * node of `Option<A>`.
 */
function layerOf(node: Node): Layer {
  if (Node.isParenthesizedTypeNode(node)) return { kind: 'Paren', node, type: node.getTypeNode() }
  if (Node.isThisTypeNode(node)) return { kind: 'This', node }
  if (Node.isTypeReference(node)) {
    const decl = declarationOf(node.getTypeName())
    // Report an unknown type here. The compiler would report it too, but only later, when the generated file fails to
    // compile.
    if (decl == null && (leftmost(node.getTypeName())?.getSymbol()?.getDeclarations().length ?? 0) === 0) {
      throw new DeriveError(`Cannot find the type ${node.getTypeName().getText()}`, node)
    }
    const args = node.getTypeArguments()
    if (Node.isTypeParameterDeclaration(decl) && args.length === 0) return { kind: 'Param', node, param: paramOf(decl) }
    return ref(node, node.getTypeName(), decl, args)
  }
  if (Node.isTypeLiteral(node) || Node.isInterfaceDeclaration(node)) {
    return { kind: 'Object', node, members: node.getMembers().map(memberLayer) }
  }
  if (Node.isUnionTypeNode(node)) return { kind: 'Union', node, types: node.getTypeNodes() }
  if (Node.isIntersectionTypeNode(node)) return { kind: 'Intersection', node, types: node.getTypeNodes() }
  if (Node.isArrayTypeNode(node)) return { kind: 'Array', node, readonly: false, elem: node.getElementTypeNode() }
  if (Node.isTupleTypeNode(node)) {
    return { kind: 'Tuple', node, readonly: false, elems: node.getElements().map(elemLayer) }
  }
  if (Node.isTypeOperatorTypeNode(node) && node.getOperator() === SyntaxKind.ReadonlyKeyword) {
    // `readonly A[]` is the layer of `A[]` with `readonly` set. `readonly` before any other type is `Opaque`.
    const inner = layerOf(node.getTypeNode())
    if (inner.kind === 'Array' || inner.kind === 'Tuple') return { ...inner, node, readonly: true }
  }
  if (Node.isFunctionTypeNode(node) && node.getTypeParameters().length === 0) {
    return { kind: 'Fn', node, params: node.getParameters().map(fnParamLayer), ret: node.getReturnTypeNodeOrThrow() }
  }
  if (Node.isIndexedAccessTypeNode(node)) {
    return { kind: 'Indexed', node, object: node.getObjectTypeNode(), index: node.getIndexTypeNode() }
  }
  if (Node.isLiteralTypeNode(node)) {
    const literal = node.getLiteral()
    // A template without substitutions is a string literal: `a` is 'a'.
    const isString = Node.isStringLiteral(literal) || Node.isNoSubstitutionTemplateLiteral(literal)
    const value = isString ? literal.getLiteralValue() : undefined
    return { kind: 'Literal', node, text: node.getText(), value }
  }
  // A parameter is the child of a function type when it is written without a type (see `fnParamLayer`).
  if (Node.isParameterDeclaration(node)) return { kind: 'Keyword', node, text: 'any' }
  if (node.getChildCount() === 0) return { kind: 'Keyword', node, text: node.getText() }
  const query = Node.isTypeQuery(node) ? leftmost(node.getExprName()) : undefined
  return { kind: 'Opaque', node, level: syntaxLevel(node), ...pieces(node), query }
}

function elemLayer(node: Node): TypeF_Elem<Node> {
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
  return { node, label, rest, optional, type: inner }
}

function fnParamLayer(node: Node): TypeF_FnParam<Node> {
  if (!Node.isParameterDeclaration(node)) throw new Error(`Not a parameter: ${node.getKindName()}`)
  const name = node.getNameNode()
  const type = node.getTypeNode()
  return {
    node,
    name: name.getText().replace(/\s*\n\s*/g, ' '),
    plain: Node.isIdentifier(name) && name.getText() !== 'this' && type != null,
    rest: node.isRestParameter(),
    optional: node.hasQuestionToken(),
    // A parameter without a type has the type `any`. There is no syntax node for that `any`, so the child is the
    // parameter itself, which `layerOf` converts to `any`.
    type: type ?? node,
    typed: type != null
  }
}

function memberLayer(member: TypeElementTypes): TypeF_Member<Node> {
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
      type,
      allowed: false
    }
  }
  if (Node.isIndexSignatureDeclaration(member)) {
    return {
      kind: 'IndexSignature',
      node: member,
      readonly: member.isReadonly(),
      param: member.getKeyName(),
      key: member.getKeyTypeNode(),
      type: member.getReturnTypeNodeOrThrow()
    }
  }
  const { texts, types } = pieces(member)
  texts[texts.length - 1] = texts[texts.length - 1].replace(/[;,]$/, '')
  return { kind: 'Other', node: member, name, texts, types }
}

/**
 * Returns how tightly a type binds, which decides where it needs parentheses: 0 for a function type or a conditional
 * type, 1 for a union, 2 for an intersection, 3 for a type with an operator such as `readonly A[]` or `keyof A`, and 4
 * for everything else.
 */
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
      return type.level
    default:
      return 4
  }
}

/**
 * Returns how tightly the syntax of a type binds. It is the same number that {@link levelOf} returns for the type that
 * the syntax is converted to.
 */
function syntaxLevel(node: Node): number {
  switch (node.getKind()) {
    case SyntaxKind.ConditionalType:
    case SyntaxKind.FunctionType:
    case SyntaxKind.ConstructorType:
      return 0
    case SyntaxKind.UnionType:
      return 1
    case SyntaxKind.IntersectionType:
      return 2
    case SyntaxKind.TypeOperator:
    case SyntaxKind.InferType:
      return 3
    default:
      return 4
  }
}

/**
 * Splits the source text of `node` at the types directly inside it. Returns the pieces of text between those types
 * (`texts`), the syntax nodes of the types themselves (`types`), and how tightly each of them binds (`levels`). The
 * text is put on one line, and its comments are removed. For `keyof A`, `texts` is `['keyof ', '']` and `types` is the
 * node of `A`.
 *
 * Parentheses around a type stay in the text, and the type inside them is one of `types`.
 */
function pieces(node: Node): { texts: Array<string>; types: Array<Node>; levels: Array<number> } {
  const source = node.getSourceFile().getFullText()
  const texts = ['']
  const types: Array<Node> = []
  const levels: Array<number> = []
  let end = node.getStart()
  const skip = (start: number): void => {
    const between = source.slice(end, start)
    // A comment that is removed leaves one space. It leaves nothing after an opening bracket, and nothing before a
    // closing bracket or a separator, where the source would have no space.
    const tight = /[<([]/.test(source[end - 1]) || /[>)\],;]/.test(source[start])
    texts[texts.length - 1] += /\S/.test(between) ? (tight ? '' : ' ') : between.replace(/\s*\n\s*/g, ' ')
  }
  const visit = (n: Node): void => {
    if (Node.isJSDoc(n) || Node.isCommentNode(n)) return
    const parent = n.getParent()
    // In the type predicate `this is T`, the first `this` is a value and not a type.
    const value = Node.isTypePredicate(parent) && parent.getParameterNameNode() === n
    if (n !== node && Node.isTypeNode(n) && !Node.isParenthesizedTypeNode(n) && !value) {
      skip(n.getStart())
      types.push(n)
      levels.push(syntaxLevel(n))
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

export function withoutParens(type: Type): Type {
  while (type.kind === 'Paren') type = type.type
  return type
}

/** The set for a type that mentions no type parameter. Every such type has this one set. */
const noTypeParams: ReadonlySet<TParam> = new Set()

/** The result of {@link mentioned} for every type that it was asked for, and for every type below those. */
const mentionedBy = new WeakMap<Type, ReadonlySet<TParam>>()

/**
 * Returns the type parameters that are written in a type or anywhere below it. It is a fold over the type, and the
 * result is kept for every node, so a second question about the type or about a part of it is a lookup.
 *
 *     A                {A}
 *     string           {}
 *     Map<K, A[]>      {K, A}
 */
export function mentioned(type: Type): ReadonlySet<TParam> {
  let all = mentionedBy.get(type)
  if (all == null) {
    all =
      type.kind === 'Param'
        ? new Set([type.param])
        : reduceTypeF<Type, ReadonlySet<TParam>>(type, noTypeParams, (some, child) => {
            const more = mentioned(child)
            // Most types have at most one child that mentions a type parameter, and they share the set of that child.
            if (more.size === 0) return some
            return some.size === 0 ? more : new Set([...some, ...more])
          })
    mentionedBy.set(type, all)
  }
  return all
}

/**
 * Returns whether a type mentions one of the type parameters in `among`. Without `among`, returns whether it mentions
 * any type parameter at all.
 */
export function mentions(type: Type, among?: ReadonlyArray<TParam>): boolean {
  const all = mentioned(type)
  return among == null ? all.size > 0 : among.some(typeParam => all.has(typeParam))
}

/**
 * Returns whether a type mentions something that a base functor may replace: a type parameter, `this`, or a type from
 * the user's sources.
 */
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

/**
 * Returns `type` with every type parameter that is a key of `env` replaced by its value. A replacement gets the syntax
 * node of the type parameter that it replaces, so an error about it is reported where the type parameter was written.
 */
export function substitute(type: Type, env: ReadonlyMap<TParam, Type>): Type {
  return cataType<Type>(type, layer => {
    const to = layer.kind === 'Param' ? env.get(layer.param) : undefined
    return to == null ? layer : { ...to, node: layer.node }
  })
}

/**
 * Returns whether a reference leaves out a type argument whose default depends on a type argument that it does give. An
 * example is `Pair<A>` for a `type Pair<X, Y = X>` of the user's: the second argument is `A` as well. The reference is
 * then analysed as `Pair<A, A>` (see {@link fill}).
 *
 * Only arguments that a derivation can be about count: those that mention a type parameter, `this`, or a type from the
 * user's sources.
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

/**
 * Returns the type arguments `given` to `target`, followed by the default of every type parameter that they leave out.
 * `at` is the reference, which the error is reported at when a type parameter has no default.
 */
function withDefaults(target: Declared, given: ReadonlyArray<Type>, at: Node): Array<Type> {
  const all = [...given]
  for (const param of target.params.slice(given.length)) {
    const fallback = param.default
    if (fallback == null) throw new DeriveError(`${at.getText()} is missing a type argument`, at)
    // A default can only mention the type parameters before its own, so the arguments collected so far are all that it
    // needs.
    all.push(substitute(fill(fallback), new Map(all.map((arg, i) => [target.params[i], arg]))))
  }
  return all
}

/**
 * Returns `type` with `this` replaced by `self`, and with the type arguments written out that a reference leaves to its
 * defaults, where {@link leavesOut} says that they matter.
 */
function fill(type: Type, self?: Type): Type {
  return cataType<Type>(type, layer => {
    if (layer.kind === 'This' && self != null) return { ...self, node: layer.node }
    if (layer.kind !== 'Ref' || layer.target == null || !leavesOut(layer)) return layer
    return { ...layer, args: withDefaults(layer.target, layer.args, layer.node) }
  })
}

/**
 * Returns the members of an interface, or of an alias of an object type, with the members that it inherits. The
 * inherited members come first. A member of the declaration itself replaces an inherited member of the same name. `env`
 * maps the type parameters of the declaration to the type arguments that it is given.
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

/** Builds the type that {@link Declared.body} returns. */
function complete(d: Declared): Type {
  const { decl } = d
  const args = d.params.map((param): Type => ({ kind: 'Param', node: decl, param }))
  const self: Ref = { kind: 'Ref', node: decl, name: d.name, id: decl.getNameNode(), decl, target: d, args }
  if (!d.isInterface) return fill(d.raw, self)
  return fill({ kind: 'Object', node: decl, members: membersOf(d, new Map(), new Set()) }, self)
}

/**
 * Returns the type aliases and interfaces of the user's sources that a declaration refers to, directly or through other
 * declarations.
 */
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

/**
 * A printed type, with how tightly it binds (see {@link levelOf}). `Code.ts` uses the same form for a printed
 * expression, with levels of its own.
 */
export interface Printed {
  doc: Doc
  level: number
}

const atom = (doc: Doc): Printed => ({ doc, level: 4 })

/**
 * Returns a printed type or expression for a position that takes one of `level` or tighter. One that binds less
 * tightly is put in parentheses.
 */
export const fit = (printed: Printed, level: number): Doc =>
  printed.level < level ? ['(', printed.doc, ')'] : printed.doc

/** Puts each of `types` between two of `texts`: `texts[0]`, `types[0]`, `texts[1]` and so on. */
export function weave(texts: ReadonlyArray<Doc>, types: ReadonlyArray<Doc>): Doc {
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
 * Prints a type for a generated file: as the user wrote it, without its comments and with line breaks of the
 * generator's own. `rename` can return what to write for a type parameter in place of its name. A union that does not
 * fit on one line is written with one member to a line, each after a `|`.
 *
 * The value of a type query is written under the name that the generated file imports it by (see `queryName` in
 * `Printer/vocabulary.ts`): `typeof self` becomes `typeof self_`.
 */
export function typeDoc(type: Type, rename?: (param: TParam) => Printed | undefined): Doc {
  return late(printType(type, rename, true).doc)
}

/**
 * Prints a type, and returns it with how tightly it binds. See {@link typeDoc} for `rename`. With `generated`, the
 * type is printed for a generated file, and otherwise for a message.
 */
function printType(
  type: Type,
  rename: (param: TParam) => Printed | undefined = () => undefined,
  generated = false
): Printed {
  return cataType<Printed>(type, layer => {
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
        const elems = layer.elems.map(({ label, rest, optional, type }) => {
          const dots = rest ? '...' : ''
          if (label !== '') return [`${dots}${label}${optional ? '?' : ''}: `, type.doc]
          // The `?` of an optional element binds tightly: `[(A | B)?]`.
          return optional ? [dots, fit(type, 4), '?'] : [dots, type.doc]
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
        const name = layer.query?.getText()
        if (!generated || name == null || queryName(name) === name) {
          return { doc: weave(layer.texts, types), level: layer.level }
        }
        // The text of a type query starts with `typeof` and the name of the value: `typeof self.n`.
        const [first, ...rest] = layer.texts
        const renamed = `typeof ${queryName(name)}${first.replace(/^typeof\s+/, '').slice(name.length)}`
        return { doc: weave([renamed, ...rest], types), level: layer.level }
      }
    }
  })
}

/** Returns the text of a type as the user wrote it, on one line. The text is for a message. */
export function typeText(type: Type, rename?: (param: TParam) => Printed | undefined): string {
  return text(late(printType(type, rename).doc))
}

/** Prints a member of an object type on one line, without a separator after it. */
export function memberText(member: Member): string {
  return text(printMember(mapTypeF_Member(member, type => printType(type))))
}

/** Prints a type parameter as it is declared, without its default: `K extends string`. */
export function paramText(param: TParam, rename?: (param: TParam) => Printed | undefined): string {
  const constraint = param.constraint
  return constraint == null ? param.name : `${param.name} extends ${typeText(constraint, rename)}`
}
