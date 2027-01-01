import { type Cell, cell, type Doc, hard, join, line, list, render } from './Doc.ts'
import { DeriveError } from './errors.ts'
import { parameterNames } from './Printer/vocabulary.ts'

/** The module and the export that one local name of the generated file is bound to. */
interface Binding {
  module: string
  kind: 'named' | 'namespace' | 'default'
  exportName: string
  typeOnly: boolean
}

/**
 * An import whose local name {@link Out.toString} decides, when the file is complete. `name` is the local name that it
 * gets when that name is free, and `local` is the cell that is written wherever the import is used.
 */
interface Deferred {
  name: string
  binding: Binding
  local: Cell
}

/** Collects the imports and declarations of one generated file, and keeps their names from clashing. */
export class Out {
  private readonly bindings = new Map<string, Binding>()
  /**
   * The names that the generated file declares. Types and values are separate namespaces, as in TypeScript. An exported
   * declaration is stricter: it cannot share its name with any import.
   */
  private readonly declared = { type: new Set<string>(), value: new Set<string>(), exported: new Set<string>() }
  /**
   * The names that generated functions give to their parameters, constants and local variables. Two functions can each
   * use the same name. The file cannot declare a value with one of these names, or import one under it: inside the
   * function, the name would refer to the parameter or the local variable.
   */
  private readonly locals = new Set<string>(parameterNames)
  /**
   * The user's values that the bodies of generated functions mention: enums and supplied instances. The key is the
   * module and the exported name. See {@link Out.addValue}.
   */
  private readonly values = new Map<string, Deferred>()
  /**
   * The local names under which the file imports the values that its types mention in a type query. The import of
   * such a value is type-only, but its local name is written where a value is expected, as in `typeof config`. So the
   * file cannot declare another value of that name, and a parameter that asks for that name gets another (see
   * {@link Out.parameter}). See {@link Out.query}.
   */
  private readonly queried = new Set<string>()
  /**
   * The constants that generated functions declare for the traversals that they use, by the name that each asks for
   * (see {@link Out.constant}).
   */
  private readonly constants = new Map<string, Cell>()
  /** The parameters that generated functions take over from function fields, by name (see {@link Out.parameter}). */
  private readonly parameters = new Map<string, Cell>()
  /** The types and functions that the file imports from the runtime, by the local name that they ask for. */
  private readonly runtime = new Map<string, Deferred>()
  /**
   * The modules of other packages that the file imports as a namespace, by module specifier (see
   * {@link Out.addModule}).
   */
  private readonly modules = new Map<string, { name: string; root: string; local: Cell }>()
  readonly chunks: Array<Doc> = []

  /**
   * Reserves a name for a declaration of the generated file. Throws when an import or another declaration already has
   * the name.
   */
  declare(name: string, space: 'type' | 'value', exported = true): void {
    const imported = this.bindings.has(name) && (exported || space === 'type' || this.importsValue(name))
    if (this.declared[space].has(name) || imported || (space === 'value' && this.locals.has(name))) {
      throw new DeriveError(
        `The generated file would declare "${name}", which clashes with ${imported ? 'an import' : 'another declaration'} of that name; rename one of them (see "as" in @derive)`
      )
    }
    this.declared[space].add(name)
    if (exported) this.declared.exported.add(name)
  }

  /**
   * Marks a value as exported that was declared with `exported` set to false. Throws when an import has the same name.
   */
  export(name: string): void {
    if (this.bindings.has(name)) {
      throw new DeriveError(
        `The generated file would export "${name}", which clashes with an import of that name; rename one of them (see "as" in @derive)`
      )
    }
    this.declared.exported.add(name)
  }

  /**
   * Returns a cell for the name of a parameter of a function that a generated function writes in place of a function
   * field. The cell holds `name`, unless the finished file declares a value called `name`, or imports one. An import
   * for a type query counts as well. Inside the new function, `name` would then be the parameter, so the parameter
   * gets a `_` added to its name. {@link Out.finish} decides this, so the name does not depend on the order in which
   * the functions of the file are written. For a field `on: (mapLate: number) => Late<A>`, in a file that also
   * generates `mapLate`:
   *
   *     on: (mapLate_: number) => mapLate<A, B>(self.on(mapLate_), f)
   *
   * Two functions that ask for the same name get the same cell.
   */
  parameter(name: string): Cell {
    const local = this.parameters.get(name) ?? cell(name)
    this.parameters.set(name, local)
    return local
  }

  /**
   * Records `name` as a local variable of a generated function, and returns it. A value that the file imports under
   * that name gets another local name (see {@link Out.addValue}).
   */
  local(name: string): string {
    this.locals.add(name)
    return name
  }

  /**
   * Records that a type of the file mentions a value in a type query, and that the file imports the value as `local`.
   * Call it before the import is added.
   */
  query(local: string): void {
    this.queried.add(local)
  }

  /**
   * Returns a cell for the name of a constant that a generated function declares outside its inner function `go`.
   * The cell holds `name`, unless the finished file declares or imports a value called `name`. The constant then gets
   * a `_` added to its name. {@link Out.finish} decides this, so the name does not depend on the order in which the
   * functions of the file are written. For a type of the user's that is named `ArrayF`:
   *
   *     export function traverseArrayF<F extends TypeLambda>(F: Applicative<F>) {
   *       const traverseArrayF_ = traverseArray(F)
   *
   * Two functions that ask for the same name get the same cell.
   */
  constant(name: string): Cell {
    const local = this.constants.get(name) ?? cell(name)
    this.constants.set(name, local)
    return local
  }

  /**
   * Decides the names that depend on the whole file, and checks them. Call it when every function and every other
   * declaration of the file has been written.
   *
   * Each parameter from {@link Out.parameter} and each constant from {@link Out.constant} gets its name.
   */
  finish(): void {
    for (const [name, local] of this.parameters) {
      // A parameter is not given the name that another parameter asks for: the two can be in one function.
      const taken = (free: string): boolean =>
        this.declared.value.has(free) || this.importsValue(free) || (free !== name && this.parameters.has(free))
      let free = name
      while (taken(free)) free += '_'
      local.text = this.local(free)
    }
    for (const [name, local] of this.constants) {
      let free = name
      while (this.declared.value.has(free) || this.importsValue(free) || this.locals.has(free)) free += '_'
      local.text = this.local(free)
    }
  }

  /**
   * Returns whether the file imports a value under the name `local`: with an import that is not type-only, or for a
   * type query.
   */
  private importsValue(local: string): boolean {
    return this.bindings.get(local)?.typeOnly === false || (this.bindings.has(local) && this.queried.has(local))
  }

  /**
   * Returns whether an import under the name `local` would clash with a declaration of the file. Every import names a
   * type. An import that is not type-only names a value as well.
   */
  private clashes(local: string, typeOnly: boolean): boolean {
    const { type, value, exported } = this.declared
    return exported.has(local) || type.has(local) || (!typeOnly && (value.has(local) || this.locals.has(local)))
  }

  addNamed(module: string, exportName: string, local = exportName, typeOnly = false): void {
    this.add(local, { module, kind: 'named', exportName, typeOnly })
  }

  addNamespace(module: string, local: string, typeOnly = false): void {
    this.add(local, { module, kind: 'namespace', exportName: '*', typeOnly })
  }

  addDefault(module: string, local: string, typeOnly = false): void {
    this.add(local, { module, kind: 'default', exportName: 'default', typeOnly })
  }

  /**
   * Imports a type or a function of the runtime. Returns a cell to write wherever the import is used. The cell holds
   * the local name of the import. That is `local`, unless the finished file has something else called `local`: an enum
   * `Kind` of the user's, for example. The import then gets a `_` added to its local name, as in
   * `import { type Kind as Kind_ }`. {@link Out.toString} decides this, when the file is complete.
   *
   * `local` is `name` unless two modules of the runtime export the same name. The schemes of a family have the names of
   * the schemes of a single type, so they are imported as `import { cata as cataFamily }`.
   */
  addRuntime(module: string, name: string, typeOnly = true, local = name): Cell {
    const binding: Binding = { module, kind: 'named', exportName: name, typeOnly }
    const entry = this.runtime.get(local) ?? { name: local, binding, local: cell(local) }
    entry.binding.typeOnly &&= typeOnly
    this.runtime.set(local, entry)
    return entry.local
  }

  /**
   * Imports one of the user's values that the body of a generated function mentions: an enum, for the `case` labels of
   * a `switch`, or a supplied instance. Returns a cell to write wherever the value is used. The cell holds the local
   * name of the import, which {@link Out.toString} decides when the file is complete.
   *
   * The local name is `name`, unless a generated function uses `name` for a parameter or a local variable, or the file
   * has something else called `name`. The import then gets a `_` added to its local name. For an enum `F` that is the
   * tag of a type with a `traverse`, whose applicative is the parameter `F`:
   *
   *     import { type F, F as F_ } from "./source.ts"
   *
   *     export function traverseT<F1 extends TypeLambda>(F: Applicative<F1>) {
   *       ...
   *         case F_.A:
   */
  addValue(module: string, exportName: string, name: string): Cell {
    const kind = exportName === 'default' ? 'default' : 'named'
    const key = `${module}#${exportName}`
    const binding: Binding = { module, kind, exportName, typeOnly: false }
    const entry = this.values.get(key) ?? { name, binding, local: cell(name) }
    this.values.set(key, entry)
    return entry.local
  }

  /**
   * Decides the local name of each import in `deferred`, and adds the imports. A name is free for an import when
   * nothing else in the file has it. The file may already have the same import under that name, for a type.
   */
  private importDeferred(deferred: Iterable<Deferred>): void {
    for (const { name, binding, local } of deferred) {
      const other = (as: string): boolean => {
        const existing = this.bindings.get(as)
        return (
          existing != null &&
          (existing.module !== binding.module ||
            existing.kind !== binding.kind ||
            existing.exportName !== binding.exportName)
        )
      }
      let free = name
      while (other(free) || this.clashes(free, binding.typeOnly)) free += '_'
      this.add(free, binding)
      local.text = free
    }
  }

  /**
   * Imports a module of another package as a namespace, so that generated code can call its functions:
   *
   *     import * as Option from "effect/Option"
   *
   * Returns a cell to write wherever the namespace is used. The cell holds the local name of the namespace, which
   * {@link Out.toString} decides when the file is complete:
   *
   * - When the file already imports the same namespace for its types, that import becomes the import of the module,
   *   and keeps its local name. It is either a namespace import of `module`
   *   (`import type * as O from "effect/Option"`), or an import of `name` from `root`, the main module of the package,
   *   which exports the same namespace under that name (`import type { Option } from "effect"`). A type such as
   *   `Option.Option<A>` means the same through either import.
   * - Otherwise the namespace is imported as `name`. When something else in the file is called `name`, the import
   *   gets a `_` added to its local name: `Option_`.
   *
   * The module is always imported by its own path, and never through `root`. A bundler that does not remove unused
   * code, and Node.js itself, would otherwise load the whole package.
   */
  addModule(module: string, name: string, root: string): Cell {
    const entry = this.modules.get(module) ?? { name, root, local: cell(name) }
    this.modules.set(module, entry)
    return entry.local
  }

  /** Decides the local name of each namespace from {@link Out.addModule}, and adds the import that it needs. */
  private importModules(): void {
    for (const [module, { name, root, local }] of this.modules) {
      const same = (binding: Binding): boolean =>
        (binding.kind === 'namespace' && binding.module === module) ||
        (binding.kind === 'named' && binding.module === root && binding.exportName === name)
      // An import for types can only become an import of values when nothing else in the file has its local name as a
      // value.
      const existing = [...this.bindings].find(([as, binding]) => same(binding) && !this.clashes(as, false))
      let free = existing?.[0] ?? name
      if (existing == null) while (this.bindings.has(free) || this.clashes(free, false)) free += '_'
      this.bindings.set(free, { module, kind: 'namespace', exportName: '*', typeOnly: false })
      local.text = free
    }
  }

  private add(local: string, binding: Binding): void {
    // The value of a type query may not have the name of a value that the file declares.
    const queried = this.queried.has(local) && this.declared.value.has(local)
    if (queried || this.clashes(local, binding.typeOnly)) {
      throw new DeriveError(
        `The generated file would import "${local}" from "${binding.module}", which clashes with its own declaration of that name`
      )
    }
    const existing = this.bindings.get(local)
    if (existing == null) {
      this.bindings.set(local, binding)
      return
    }
    if (
      existing.module !== binding.module ||
      existing.kind !== binding.kind ||
      existing.exportName !== binding.exportName
    ) {
      throw new DeriveError(
        `The generated file would import two different things as "${local}" (from "${existing.module}" and "${binding.module}")`
      )
    }
    existing.typeOnly &&= binding.typeOnly
  }

  /** Returns the specifier of every module that the file imports. It is complete once {@link Out.toString} has run. */
  modulesImported(): Array<string> {
    return [...new Set([...this.bindings.values()].map(binding => binding.module))]
  }

  private imports(): Array<Doc> {
    const byModule = new Map<string, Array<[string, Binding]>>()
    for (const entry of this.bindings) {
      const entries = byModule.get(entry[1].module) ?? []
      entries.push(entry)
      byModule.set(entry[1].module, entries)
    }

    const lines: Array<Doc> = []
    for (const module of [...byModule.keys()].sort()) {
      const entries = byModule.get(module)!
      for (const [local, binding] of entries) {
        const type = binding.typeOnly ? 'type ' : ''
        if (binding.kind === 'namespace') lines.push(`import ${type}* as ${local} from ${JSON.stringify(module)}`)
        if (binding.kind === 'default') lines.push(`import ${type}${local} from ${JSON.stringify(module)}`)
      }

      const named = entries.filter(([, binding]) => binding.kind === 'named').sort(([a], [b]) => a.localeCompare(b))
      if (named.length === 0) continue
      const allTypes = named.every(([, binding]) => binding.typeOnly)
      const specifiers = named.map(([local, binding]) => {
        const type = !allTypes && binding.typeOnly ? 'type ' : ''
        return `${type}${binding.exportName === local ? local : `${binding.exportName} as ${local}`}`
      })
      lines.push([
        `import ${allTypes ? 'type ' : ''}`,
        list('{', specifiers, '}', line),
        ` from ${JSON.stringify(module)}`
      ])
    }
    return lines
  }

  /**
   * Returns the text of the generated file. `source` is the path of the source file, which the first line names:
   * `// @generated by effect-derive from ./Expr.ts. Do not edit.` The lines of `header` go below that line.
   */
  toString(source: string, header: ReadonlyArray<string> = []): string {
    this.importDeferred(this.values.values())
    this.importModules()
    this.importDeferred(this.runtime.values())
    const lines = [`// @generated by effect-derive from ${source}. Do not edit.`, ...header]
    const imports = this.imports()
    const parts = [join(hard, lines), ...(imports.length === 0 ? [] : [join(hard, imports)]), ...this.chunks]
    return render([join([hard, hard], parts), hard])
  }
}
