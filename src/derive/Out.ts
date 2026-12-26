import { DeriveError } from './analyze.ts'
import { layout } from './layout.ts'

interface Binding {
  module: string
  kind: 'named' | 'namespace' | 'default'
  exportName: string
  typeOnly: boolean
}

/** Accumulates the imports and declarations of one generated file. */
export class Out {
  private readonly bindings = new Map<string, Binding>()
  /**
   * Names the generated file declares itself. Types and values are separate namespaces, as in TypeScript, except
   * that an exported declaration may not share its name with any import.
   */
  private readonly declared = { type: new Set<string>(), value: new Set<string>(), exported: new Set<string>() }
  readonly chunks: Array<string> = []

  /** Reserve a name that the generated file declares itself. */
  declare(name: string, space: 'type' | 'value', exported = true): void {
    const binding = this.bindings.get(name)
    const imported = binding != null && (exported || space === 'type' || !binding.typeOnly)
    if (this.declared[space].has(name) || imported) {
      throw new DeriveError(
        `The generated file would declare "${name}", which clashes with ${imported ? 'an import' : 'another declaration'} of that name; rename one of them (see "as" in @derive)`
      )
    }
    this.declared[space].add(name)
    if (exported) this.declared.exported.add(name)
  }

  /** An import always names a type; unless it is type-only, it names a value too. */
  private clashes(local: string, typeOnly: boolean): boolean {
    const { type, value, exported } = this.declared
    return exported.has(local) || type.has(local) || (!typeOnly && value.has(local))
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

  /** The text of the generated file. `source` is the file it was made from, as the header names it. */
  toString(source: string): string {
    // Biome has no comment for a whole file that both its 1.x and its 2.x accept, so there is none for it here.
    const header = [`// @generated by effect-derive from ${source}. Do not edit.`, '/* eslint-disable */']
    const imports = this.renderImports()
    return layout(`${header.join('\n')}\n\n${imports === '' ? '' : `${imports}\n\n`}${this.chunks.join('\n\n')}\n`)
  }
}
