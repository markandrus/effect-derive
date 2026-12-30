import { type Cell, cell, type Doc, hard, join, line, list, render } from './Doc.ts'
import { DeriveError } from './errors.ts'

/** What one local name of the generated file imports. */
interface Binding {
  module: string
  kind: 'named' | 'namespace' | 'default'
  exportName: string
  typeOnly: boolean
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
   * The names of the constants that are declared inside generated functions. Two functions can each declare a constant
   * of the same name.
   */
  private readonly locals = new Set<string>()
  /**
   * The types and functions that the file imports from the runtime, by their exported name. `local` is a cell for the
   * local name of the import, which {@link Out.toString} decides.
   */
  private readonly runtime = new Map<string, { module: string; typeOnly: boolean; local: Cell }>()
  /**
   * The modules of other packages that the file imports as a namespace, by module specifier (see {@link Out.addModule}).
   */
  private readonly modules = new Map<string, { name: string; root: string; local: Cell }>()
  readonly chunks: Array<Doc> = []

  /**
   * Reserves a name for a declaration of the generated file. Throws when an import or another declaration already has
   * the name.
   */
  declare(name: string, space: 'type' | 'value', exported = true): void {
    const binding = this.bindings.get(name)
    const imported = binding != null && (exported || space === 'type' || !binding.typeOnly)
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
   * Returns a name for a constant inside a generated function. The name is `base` when that is free. It is not free
   * when a value that the file declares or imports has that name, or when it is in `inUse`, the names already taken in
   * the same function. A number is then added to make it free: `go2`, `go3`. A later declaration of the file cannot
   * take the returned name.
   */
  reserve(base: string, inUse: ReadonlyArray<string> = []): string {
    const taken = (name: string): boolean =>
      inUse.includes(name) || this.declared.value.has(name) || this.bindings.get(name)?.typeOnly === false
    let name = base
    for (let i = 2; taken(name); i++) name = `${base}${i}`
    this.locals.add(name)
    return name
  }

  /**
   * Returns whether an import under the name `local` would clash with a declaration of the file. Every import names a
   * type. An import that is not type-only names a value as well.
   */
  private clashes(local: string, typeOnly: boolean): boolean {
    const { type, value, exported } = this.declared
    return exported.has(local) || type.has(local) || (!typeOnly && (value.has(local) || this.locals.has(local)))
  }

  /**
   * Returns whether the export `name` of `module` can be imported under its own name. It can when nothing else in the
   * file has that name, or when the file already has this very import.
   */
  canImport(module: string, name: string): boolean {
    const existing = this.bindings.get(name)
    if (this.clashes(name, false)) return false
    return existing == null || (existing.kind === 'named' && existing.module === module && existing.exportName === name)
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
   * the local name of the import. That is `name`, unless the finished file has something else called `name`: an enum
   * `Kind` of the user's, for example, or a constant `traverseArray` inside a generated function. The import then gets
   * a `_` added to its local name, as in `import { type Kind as Kind_ }`. {@link Out.toString} decides this, when the
   * file is complete.
   */
  addRuntime(module: string, name: string, typeOnly = true): Cell {
    const entry = this.runtime.get(name) ?? { module, typeOnly, local: cell(name) }
    entry.typeOnly &&= typeOnly
    this.runtime.set(name, entry)
    return entry.local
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
   *   and keeps its local name. It is either a namespace import of `module` (`import type * as O from "effect/Option"`),
   *   or an import of `name` from `root`, the main module of the package, which exports the same namespace under that
   *   name (`import type { Option } from "effect"`). A type such as `Option.Option<A>` means the same through either
   *   import.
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
      local.doc = free
    }
  }

  private add(local: string, binding: Binding): void {
    if (this.clashes(local, binding.typeOnly)) {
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
    this.importModules()
    for (const [name, { module, typeOnly, local }] of this.runtime) {
      let free = name
      while (this.bindings.has(free) || this.clashes(free, typeOnly)) free += '_'
      this.addNamed(module, name, free, typeOnly)
      local.doc = free
    }
    const lines = [`// @generated by effect-derive from ${source}. Do not edit.`, ...header]
    const imports = this.imports()
    const parts = [join(hard, lines), ...(imports.length === 0 ? [] : [join(hard, imports)]), ...this.chunks]
    return render([join([hard, hard], parts), hard])
  }
}
