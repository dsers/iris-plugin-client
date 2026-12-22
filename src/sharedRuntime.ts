export type SharedField = "react" | "reactDOM" | "jsxRuntime" | "assistantUI"

const identifier = /^[A-Za-z_$][A-Za-z0-9_$]*$/

const UI_SPEC_PREFIX = "@baojiliu/iris-plugin-ui/"

export function isIrisUiSpecifier(id: string): boolean {
  return id.startsWith(UI_SPEC_PREFIX) && id.length > UI_SPEC_PREFIX.length && !id.slice(UI_SPEC_PREFIX.length).includes("/")
}

export function irisUiComponentKey(id: string): string {
  return id.slice(UI_SPEC_PREFIX.length)
}

/** Collect runtime value export names from a TS/JS module source (best-effort). */
export function exportNamesFromSource(source: string): string[] {
  const names = new Set<string>()

  for (const match of source.matchAll(
    /export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g,
  )) {
    names.add(match[1]!)
  }

  for (const match of source.matchAll(/export\s*\{([^}]+)\}/g)) {
    const body = match[1]!
    for (const part of body.split(",")) {
      const cleaned = part.trim()
      if (!cleaned || cleaned.startsWith("type ")) continue
      const asMatch = cleaned.match(/^(?:type\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)$/)
      if (asMatch) {
        names.add(asMatch[2]!)
        continue
      }
      const plain = cleaned.match(/^(?:type\s+)?([A-Za-z_$][A-Za-z0-9_$]*)$/)
      if (plain && !cleaned.startsWith("type ")) names.add(plain[1]!)
    }
  }

  return [...names].filter((name) => identifier.test(name))
}

export function sharedModuleSource(field: SharedField, exportNames: readonly string[]): string {
  const named = exportNames
    .filter((name) => name !== "default" && name !== "__esModule" && identifier.test(name))
    .map((name) => `export const ${name} = api.${name}`)
    .join("\n")
  return [
    "const runtime = globalThis.__IRIS_PLUGIN_SHARED__",
    `if (!runtime || runtime.${field} == null) {`,
    '  throw new Error("iris plugin shared runtime missing")',
    "}",
    `const api = runtime.${field}`,
    named,
    "export default api",
    "",
  ].join("\n")
}

/**
 * Host provides `runtime.loadUi(name)` (lazy). Plugin modules use top-level await
 * so only imported `@baojiliu/iris-plugin-ui/<name>` chunks are fetched.
 */
export function sharedUiModuleSource(
  componentKey: string,
  exportNames: readonly string[],
): string {
  const named = exportNames
    .filter((name) => name !== "default" && name !== "__esModule" && identifier.test(name))
    .map((name) => `export const ${name} = api.${name}`)
    .join("\n")
  const keyLiteral = JSON.stringify(componentKey)
  return [
    "const runtime = globalThis.__IRIS_PLUGIN_SHARED__",
    "if (!runtime || typeof runtime.loadUi !== \"function\") {",
    '  throw new Error("iris plugin shared ui runtime missing")',
    "}",
    `const api = await runtime.loadUi(${keyLiteral})`,
    named,
    "export default api",
    "",
  ].join("\n")
}


export function peersExportSource(peerDependencies: unknown): string | null {
  if (peerDependencies == null) return null
  if (typeof peerDependencies !== "object" || Array.isArray(peerDependencies)) return null
  const peers: Record<string, string> = {}
  for (const [key, value] of Object.entries(peerDependencies)) {
    if (typeof value === "string") peers[key] = value
  }
  return `export const peers = ${JSON.stringify(peers)}`
}

export function appendPeersExport(code: string, peersSource: string): string {
  return `${code.trimEnd()}\n${peersSource}\n`
}

export function sourceExportsPeers(code: string): boolean {
  return (
    /export\s+(?:const|let|var|function|class)\s+peers\b/.test(code) ||
    /export\s*\{[^}]*\bpeers\b/.test(code)
  )
}
