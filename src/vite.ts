import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

import {
  appendPeersExport,
  exportNamesFromSource,
  irisUiComponentKey,
  isIrisUiSpecifier,
  peersExportSource,
  sharedModuleSource,
  sharedUiModuleSource,
  sourceExportsPeers,
  type SharedField,
} from "./sharedRuntime.ts"

const sharedFields = {
  react: "react",
  "react-dom": "reactDOM",
  "react/jsx-runtime": "jsxRuntime",
  "@assistant-ui/react": "assistantUI",
} as const satisfies Record<string, SharedField>

const prefix = "\0iris-shared:"

export type IrisPluginOptions = {
  /**
   * Host `components/ui` directory. When set, export names for
   * `@baojiliu/iris-plugin-ui/<name>` are read from `<uiRoot>/<name>.tsx`.
   */
  uiRoot?: string
}

type ResolveFn = (
  source: string,
  importer?: string,
  options?: { skipSelf?: boolean },
) => Promise<{ id: string } | null>

export function irisPlugin(options: IrisPluginOptions = {}) {
  let entryFile = ""
  let peersSource: string | null = null
  let pluginRoot = ""
  const uiRoot = options.uiRoot ? path.resolve(options.uiRoot) : null

  return {
    name: "iris-shared-runtime",
    enforce: "pre" as const,
    /** UI remaps use top-level await (`loadUi`); need es2022+. */
    config() {
      return {
        publicDir: false,
        build: {
          target: "es2022",
          rollupOptions: {
            output: {
              entryFileNames: "js/index.js",
              chunkFileNames: "js/chunk-[name].js",
              assetFileNames: "js/[name][extname]",
            },
          },
        },
      }
    },
    configResolved(config: {
      root: string
      build: { rollupOptions: { input?: unknown } }
    }) {
      pluginRoot = config.root
      const input = config.build.rollupOptions.input
      if (typeof input !== "string") {
        throw new Error("irisPlugin requires rollupOptions.input to be a string")
      }
      entryFile = input
      const pkgPath = path.join(config.root, "package.json")
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
        peerDependencies?: unknown
      }
      peersSource = peersExportSource(pkg.peerDependencies)
    },

    resolveId(id: string) {
      if (Object.prototype.hasOwnProperty.call(sharedFields, id)) return prefix + id
      if (isIrisUiSpecifier(id)) return prefix + id
      return null
    },
    async load(this: { resolve: ResolveFn }, id: string) {
      if (!id.startsWith(prefix)) return null
      const specifier = id.slice(prefix.length)

      if (isIrisUiSpecifier(specifier)) {
        const key = irisUiComponentKey(specifier)
        const names = resolveUiExportNames(key, uiRoot, async () => {
          const resolved = await this.resolve(specifier, entryFile, { skipSelf: true })
          if (!resolved) {
            throw new Error(`iris plugin cannot resolve shared module ${specifier}`)
          }
          const nested = (
            resolved as { meta?: { commonjs?: { resolved?: { id?: string } } } }
          ).meta?.commonjs?.resolved?.id
          const fileId = (nested ?? resolved.id).replace(/^\0/, "").split("?")[0]
          const mod = (await import(pathToFileURL(fileId).href)) as Record<string, unknown>
          return Object.keys(mod)
        })
        return sharedUiModuleSource(key, await names)
      }

      const field = sharedFields[specifier as keyof typeof sharedFields]
      if (!field) return null
      const resolved = await this.resolve(specifier, entryFile, { skipSelf: true })
      if (!resolved) {
        throw new Error(`iris plugin cannot resolve shared module ${specifier}`)
      }
      const nested = (
        resolved as { meta?: { commonjs?: { resolved?: { id?: string } } } }
      ).meta?.commonjs?.resolved?.id
      const fileId = (nested ?? resolved.id).replace(/^\0/, "").split("?")[0]
      const mod = (await import(pathToFileURL(fileId).href)) as Record<string, unknown>
      const names = Object.keys(mod)
      return sharedModuleSource(field, names)
    },
    transform(this: { error: (message: string) => never }, code: string, id: string) {
      const clean = id.split("?")[0]
      if (!entryFile || path.resolve(clean) !== path.resolve(entryFile)) return null
      if (sourceExportsPeers(code)) {
        this.error("plugin source already exports peers")
      }
      if (!peersSource) return null
      return appendPeersExport(code, peersSource)
    },
    async writeBundle(options: { dir?: string }) {
      const outDir = options.dir
      if (!outDir) {
        throw new Error("irisPlugin requires an output directory")
      }
      await copyPluginAssets(pluginRoot, outDir)
    },
  }
}

async function resolveUiExportNames(
  key: string,
  uiRoot: string | null,
  fallbackKeys: () => Promise<string[]>,
): Promise<string[]> {
  if (uiRoot) {
    const candidates = [`${key}.tsx`, `${key}.ts`, `${key}.jsx`, `${key}.js`]
    for (const file of candidates) {
      const full = path.join(uiRoot, file)
      if (!fs.existsSync(full)) continue
      const source = fs.readFileSync(full, "utf8")
      const names = exportNamesFromSource(source)
      if (names.length > 0) return names
    }
  }
  return fallbackKeys()
}

async function copyPluginAssets(pluginRoot: string, outDir: string): Promise<void> {
  const realRoot = await fs.promises.realpath(pluginRoot)
  const skillsSrc = path.join(pluginRoot, "skills")
  const mcpSrc = path.join(pluginRoot, "mcp.json")
  const publicSrc = path.join(pluginRoot, "public")
  const skillsStat = await statIfExists(skillsSrc)
  const mcpStat = await statIfExists(mcpSrc)
  const publicStat = await statIfExists(publicSrc)

  if (skillsStat && !skillsStat.isDirectory()) {
    throw new Error("irisPlugin expected skills to be a directory")
  }
  if (mcpStat && !mcpStat.isFile()) {
    throw new Error("irisPlugin expected mcp.json to be a file")
  }
  if (publicStat && !publicStat.isDirectory()) {
    throw new Error("irisPlugin expected public to be a directory")
  }
  if (skillsStat) {
    await copyTree(skillsSrc, path.join(outDir, "skills"), realRoot, outDir, new Set())
  }
  if (mcpStat) {
    const realMcp = await fs.promises.realpath(mcpSrc)
    assertInside(realRoot, realMcp)
    const dest = path.join(outDir, "mcp.json")
    await assertDestInside(outDir, dest)
    await fs.promises.copyFile(mcpSrc, dest)
  }
  if (publicStat) {
    await copyTree(publicSrc, path.join(outDir, "assets"), realRoot, outDir, new Set())
  }
}

async function statIfExists(target: string): Promise<fs.Stats | null> {
  try {
    return await fs.promises.lstat(target)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null
    throw err
  }
}

async function copyTree(
  srcDir: string,
  destDir: string,
  realRoot: string,
  outDir: string,
  stack: Set<string>,
): Promise<void> {
  const canonical = await fs.promises.realpath(srcDir)
  assertInside(realRoot, canonical)
  // A symlink onto outDir would otherwise write new directories into the tree being read.
  const realDest = await realDestination(outDir, destDir)
  if (isSameOrInside(canonical, realDest)) {
    throw new Error(`irisPlugin refused to copy ${destDir}`)
  }
  const canonicalStat = await fs.promises.stat(canonical, { bigint: true })
  const dirId = `${canonicalStat.dev}:${canonicalStat.ino}`
  if (stack.has(dirId)) {
    throw new Error(`irisPlugin refused to copy ${srcDir}`)
  }
  stack.add(dirId)
  try {
    await assertDestInside(outDir, destDir)
    await fs.promises.mkdir(destDir, { recursive: true })
    const entries = await fs.promises.readdir(canonical, { withFileTypes: true })
    for (const entry of entries) {
      const src = path.join(canonical, entry.name)
      const dest = path.join(destDir, entry.name)
      assertInside(realRoot, src)
      await assertDestInside(outDir, dest)
      if (entry.isSymbolicLink()) {
        const real = await fs.promises.realpath(src)
        assertInside(realRoot, real)
        const realStat = await fs.promises.stat(real)
        if (realStat.isDirectory()) {
          await copyTree(real, dest, realRoot, outDir, stack)
          continue
        }
        if (!realStat.isFile()) {
          throw new Error(`irisPlugin refused to copy ${src}`)
        }
        await fs.promises.copyFile(real, dest)
        continue
      }
      if (entry.isDirectory()) {
        await copyTree(src, dest, realRoot, outDir, stack)
        continue
      }
      if (!entry.isFile()) {
        throw new Error(`irisPlugin refused to copy ${src}`)
      }
      await fs.promises.copyFile(src, dest)
    }
  } finally {
    stack.delete(dirId)
  }
}

// mkdir and copyFile follow a symlink already sitting on the destination path.
async function assertDestInside(outDir: string, dest: string): Promise<void> {
  const realDest = await realDestination(outDir, dest)
  assertInside(await fs.promises.realpath(path.resolve(outDir)), realDest)
}

async function realDestination(base: string, target: string): Promise<string> {
  assertInside(base, target)
  const resolvedBase = path.resolve(base)
  const resolvedTarget = path.resolve(target)
  const rel = path.relative(resolvedBase, resolvedTarget)
  const parts = rel === "" ? [] : rel.split(path.sep)

  let cursor = resolvedBase
  const baseStat = await fs.promises.lstat(cursor)
  if (baseStat.isSymbolicLink()) {
    throw new Error(`irisPlugin refused to copy ${target}`)
  }

  let deepest = cursor
  for (const part of parts) {
    cursor = path.join(cursor, part)
    const st = await statIfExists(cursor)
    if (!st) break
    if (st.isSymbolicLink()) {
      throw new Error(`irisPlugin refused to copy ${target}`)
    }
    if (!st.isDirectory()) break
    deepest = cursor
  }

  const realDeepest = await fs.promises.realpath(deepest)
  const rest = path.relative(deepest, resolvedTarget)
  return rest === "" ? realDeepest : path.resolve(realDeepest, rest)
}

function isSameOrInside(parent: string, target: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(target))
  if (rel === "") return true
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
}

function assertInside(base: string, target: string): void {
  const rel = path.relative(path.resolve(base), path.resolve(target))
  if (rel === "" || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`irisPlugin refused to copy ${target}`)
  }
}
