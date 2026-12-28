import { DeriveError } from './analyze.ts'
import { layout } from './layout.ts'

interface Binding {
  module: string
  kind: 'named' | 'namespace' | 'default'
  exportName: string
  typeOnly: boolean
}

/** Marks a type of the runtime in generated code, which gets its local name when the file is complete. */
const mark = '\uE000'

/** The length of generated code as it will be written. */
export function lengthOf(code: string): number {
  return code.replaceAll(mark, '').length
}

/** Accumulates the imports and declarations of one generated file. */
export class Out {
  private readonly bindings = new Map<string, Binding>()
  /**
   * Names the generated file declares itself. Types and values are separate namespaces, as in TypeScript, except
   * that an exported declaration may not share its name with any import.
   */
  private readonly declared = { type: new Set<string>(), value: new Set<string>(), exported: new Set<string>() }
  /** Names of constants inside generated functions. Several functions may each have one of the same name. */
  private readonly locals = new Set<string>()
  /** Types of the runtime that the file uses, by name, and the module of each. */
  private readonly runtimeTypes = new Map<string, string>()
  readonly chunks: Array<string> = []

  /** Reserve a name that the generated file declares itself. */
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

  /** Export a value that was declared without being exported. */
  export(name: string): void {
    if (this.bindings.has(name)) {
      throw new DeriveError(
        `The generated file would export "${name}", which clashes with an import of that name; rename one of them (see "as" in @derive)`
      )
    }
    this.declared.exported.add(name)
  }

  /**
   * A name for a constant inside a generated function: `base`, or `base` with a number after it when a declaration
   * or an import of the file has that name, or it is `inUse` in the same function. Nothing declared later may take it.
   */
  reserve(base: string, inUse: ReadonlyArray<string> = []): string {
    const taken = (name: string): boolean =>
      inUse.includes(name) || this.declared.value.has(name) || this.bindings.get(name)?.typeOnly === false
    let name = base
    for (let i = 2; taken(name); i++) name = `${base}${i}`
    this.locals.add(name)
    return name
  }

  /** An import always names a type; unless it is type-only, it names a value too. */
  private clashes(local: string, typeOnly: boolean): boolean {
    const { type, value, exported } = this.declared
    return exported.has(local) || type.has(local) || (!typeOnly && (value.has(local) || this.locals.has(local)))
  }

  /** Whether `name` is free to be the local name of the export `name` of `module`. */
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
   * Import a type of the runtime. Returns what to write for it, which {@link toString} replaces by its name, or by
   * another when the file has something of the user's under that name: an enum `Kind`, say.
   */
  addRuntimeType(module: string, name: string): string {
    this.runtimeTypes.set(name, module)
    return mark + name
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

  merge(other: Out): void {
    for (const [local, binding] of other.bindings) this.add(local, { ...binding })
    for (const space of ['type', 'value'] as const) {
      for (const name of other.declared[space]) this.declare(name, space, other.declared.exported.has(name))
    }
    for (const name of other.locals) {
      if (this.declared.value.has(name)) this.declare(name, 'value', false)
      this.locals.add(name)
    }
    for (const [name, module] of other.runtimeTypes) this.runtimeTypes.set(name, module)
    this.chunks.push(...other.chunks)
  }

  renderImports(): string {
    const byModule = new Map<string, Array<[string, Binding]>>()
    for (const entry of this.bindings) {
      const list = byModule.get(entry[1].module) ?? []
      list.push(entry)
      byModule.set(entry[1].module, list)
    }

    const lines: Array<string> = []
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
      lines.push(`import ${allTypes ? 'type ' : ''}{ ${specifiers.join(', ')} } from ${JSON.stringify(module)}`)
    }
    return lines.join('\n')
  }

  /**
   * The text of the generated file. `source` is the file it was made from, as the first line names it; `header` is
   * further lines to put under that one, as given.
   */
  toString(source: string, header: ReadonlyArray<string> = []): string {
    const lines = [`// @generated by effect-derive from ${source}. Do not edit.`, ...header]
    const locals = new Map<string, string>()
    for (const [name, module] of this.runtimeTypes) {
      let local = name
      while (this.bindings.has(local) || this.clashes(local, true)) local += '_'
      this.addNamed(module, name, local, true)
      locals.set(name, local)
    }
    const code = this.chunks
      .join('\n\n')
      .replace(new RegExp(`${mark}(\\w+)`, 'g'), (_, name: string) => locals.get(name) ?? name)
    const imports = this.renderImports()
    return layout(`${lines.join('\n')}\n\n${imports === '' ? '' : `${imports}\n\n`}${code}\n`)
  }
}
