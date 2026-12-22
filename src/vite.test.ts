import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { promisify } from "node:util"
import { fileURLToPath } from "node:url"

const execFileAsync = promisify(execFile)

import react from "@vitejs/plugin-react"
import { build } from "vite"

import { irisPlugin } from "./vite.ts"

const packageRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")

test("irisPlugin resolves the shared specifiers", () => {
  const plugin = irisPlugin()
  assert.equal(plugin.name, "iris-shared-runtime")
  assert.equal(plugin.resolveId("react"), "\0iris-shared:react")
  assert.equal(plugin.resolveId("react-dom"), "\0iris-shared:react-dom")
  assert.equal(plugin.resolveId("react/jsx-runtime"), "\0iris-shared:react/jsx-runtime")
  assert.equal(
    plugin.resolveId("@assistant-ui/react"),
    "\0iris-shared:@assistant-ui/react",
  )
  assert.equal(plugin.resolveId("@baojiliu/iris-plugin-ui/button"), "\0iris-shared:@baojiliu/iris-plugin-ui/button")
  assert.equal(plugin.resolveId("@baojiliu/iris-plugin-ui/card"), "\0iris-shared:@baojiliu/iris-plugin-ui/card")
  assert.equal(plugin.resolveId("camelcase"), null)
  assert.equal(plugin.enforce, "pre")
})


test("irisPlugin build externalizes React via shared runtime", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-plugin-"))
  const entryFile = path.join(root, "entry.tsx")
  const pkgPath = path.join(root, "package.json")
  const outDir = path.join(root, "dist")

  await fs.writeFile(
    pkgPath,
    JSON.stringify(
      {
        name: "iris-plugin-fixture",
        type: "module",
        peerDependencies: {
          react: "^19.0.0",
          "react-dom": "^19.0.0",
        },
      },
      null,
      2,
    ),
  )
  await fs.writeFile(
    entryFile,
    [
      'import { useState } from "react"',
      "",
      "export function Widget() {",
      "  const [n, setN] = useState(0)",
      "  return <button type=\"button\" onClick={() => setN(n + 1)}>{n}</button>",
      "}",
      "",
    ].join("\n"),
  )
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  try {
    await build({
      root,
      logLevel: "silent",
      plugins: [react(), irisPlugin()],
      build: {
        lib: {
          entry: entryFile,
          formats: ["es"],
          fileName: "plugin",
        },
        minify: false,
        modulePreload: false,
        preserveEntrySignatures: "exports-only",
        outDir,
        rollupOptions: {
          input: entryFile,
        },
      },
    })

    const bundle = await readJsBundle(outDir)

    assert.match(bundle, /__IRIS_PLUGIN_SHARED__/)
    assert.match(
      bundle,
      /(?:export const peers\s*=|const peers\s*=\s*\{[^}]*\};\s*export\s*\{[^}]*\bpeers\b)/,
    )
    assert.match(bundle, /"react"\s*:\s*"\^19\.0\.0"/)
    assert.match(bundle, /"react-dom"\s*:\s*"\^19\.0\.0"/)
    assert.doesNotMatch(bundle, /react\.production\.js/)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test("irisPlugin remaps iris-plugin-ui via uiRoot export names", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-ui-"))
  const entryFile = path.join(root, "entry.tsx")
  const pkgPath = path.join(root, "package.json")
  const outDir = path.join(root, "dist")
  const uiRoot = path.join(root, "ui")

  await fs.mkdir(uiRoot)
  await fs.writeFile(
    path.join(uiRoot, "button.tsx"),
    [
      "export function Button() { return null }",
      "export function buttonVariants() { return '' }",
      "",
    ].join("\n"),
  )
  await fs.writeFile(
    pkgPath,
    JSON.stringify(
      {
        name: "iris-plugin-ui-fixture",
        type: "module",
        peerDependencies: {
          react: "^19.0.0",
          "react-dom": "^19.0.0",
        },
      },
      null,
      2,
    ),
  )
  await fs.writeFile(
    entryFile,
    [
      'import { Button } from "@baojiliu/iris-plugin-ui/button"',
      "",
      "export function Widget() {",
      "  return <Button>ok</Button>",
      "}",
      "",
    ].join("\n"),
  )
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  try {
    await build({
      root,
      logLevel: "silent",
      plugins: [react(), irisPlugin({ uiRoot })],
      build: {
        lib: {
          entry: entryFile,
          formats: ["es"],
          fileName: "plugin",
        },
        minify: false,
        modulePreload: false,
        preserveEntrySignatures: "exports-only",
        outDir,
        rollupOptions: {
          input: entryFile,
        },
      },
    })

    const bundle = await readJsBundle(outDir)
    assert.match(bundle, /__IRIS_PLUGIN_SHARED__/)
    assert.match(bundle, /loadUi\("button"\)/)
    assert.match(bundle, /Button = api\.Button/)
    assert.doesNotMatch(bundle, /uiButton/)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test("irisPlugin writes the bundle under js and copies skills and mcp.json", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-layout-"))
  const entryFile = path.join(root, "entry.tsx")
  const pageFile = path.join(root, "page.tsx")
  const outDir = path.join(root, "dist")
  const skill = "---\nname: ping\ndescription: ping\n---\n只回复 ok。\n"
  const marker = "ok\n"
  const blob = Buffer.alloc(5000, 1)
  const mcp = "{\n  \"mcpServers\": {\n    \"bi\": {\n      \"transport\": \"http\",\n      \"url\": \"https://admin.dsers.dev/mcp/bi\"\n    }\n  }\n}\n"

  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "iris-plugin-layout",
      type: "module",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
    }),
  )
  await fs.mkdir(path.join(root, "skills", "ping", "references"), { recursive: true })
  await fs.writeFile(path.join(root, "skills", "ping", "SKILL.md"), skill)
  await fs.writeFile(path.join(root, "skills", "ping", "references", "marker.txt"), marker)
  await fs.writeFile(path.join(root, "mcp.json"), mcp)
  await fs.writeFile(path.join(root, "blob.bin"), blob)
  await fs.writeFile(pageFile, "export function Page() { return <p>page</p> }\n")
  await fs.writeFile(
    entryFile,
    [
      'import blobUrl from "./blob.bin?url"',
      "",
      "export function Widget() {",
      "  const load = () => import(\"./page\")",
      "  return <button type=\"button\" onClick={() => void load()}>{blobUrl}</button>",
      "}",
      "",
    ].join("\n"),
  )
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  try {
    await build(layoutBuild(root, entryFile, outDir))
    assert.equal(await fs.readFile(path.join(outDir, "js", "index.js"), "utf8") !== "", true)
    const chunks = (await fs.readdir(path.join(outDir, "js"))).filter((name) => name.startsWith("chunk-") && name.endsWith(".js"))
    assert.equal(chunks.length > 0, true)
    assert.equal(await fs.readFile(path.join(outDir, "skills", "ping", "SKILL.md"), "utf8"), skill)
    assert.equal(await fs.readFile(path.join(outDir, "skills", "ping", "references", "marker.txt"), "utf8"), marker)
    assert.equal(await fs.readFile(path.join(outDir, "mcp.json"), "utf8"), mcp)
    assert.deepEqual(await fs.readFile(path.join(outDir, "js", "blob.bin")), blob)
    await assert.rejects(fs.access(path.join(outDir, "index.js")))
    await assert.rejects(fs.access(path.join(outDir, "blob.bin")))
    const top = await fs.readdir(outDir)
    assert.deepEqual(top.sort(), ["js", "mcp.json", "skills"])
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test("irisPlugin build succeeds when skills and mcp.json are absent", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-empty-"))
  const entryFile = path.join(root, "entry.tsx")
  const outDir = path.join(root, "dist")
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "iris-plugin-empty",
      type: "module",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
    }),
  )
  await fs.writeFile(entryFile, "export function Widget() { return <p>ok</p> }\n")
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  try {
    await build(layoutBuild(root, entryFile, outDir))
    await fs.access(path.join(outDir, "js", "index.js"))
    assert.deepEqual(await fs.readdir(outDir), ["js"])
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test("irisPlugin build fails when skills is a file or mcp.json is a directory", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-bad-"))
  const entryFile = path.join(root, "entry.tsx")
  const outDir = path.join(root, "dist")
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "iris-plugin-bad",
      type: "module",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
    }),
  )
  await fs.writeFile(entryFile, "export function Widget() { return <p>ok</p> }\n")
  await fs.writeFile(path.join(root, "skills"), "nope\n")
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  try {
    await assert.rejects(
      build(layoutBuild(root, entryFile, outDir)),
      /irisPlugin expected skills to be a directory/,
    )
    await fs.rm(path.join(root, "skills"))
    await fs.mkdir(path.join(root, "mcp.json"))
    await assert.rejects(
      build(layoutBuild(root, entryFile, outDir)),
      /irisPlugin expected mcp.json to be a file/,
    )
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
)

test("irisPlugin copies public to dist/assets", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-public-"))
  const entryFile = path.join(root, "entry.tsx")
  const outDir = path.join(root, "dist")
  const skill = "---\nname: ping\ndescription: ping\n---\n只回复 ok。\n"
  const mcp = "{\"mcpServers\":{}}\n"
  const note = "{\"ok\":true}\n"

  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "iris-plugin-public",
      type: "module",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
    }),
  )
  await fs.mkdir(path.join(root, "skills", "ping"), { recursive: true })
  await fs.writeFile(path.join(root, "skills", "ping", "SKILL.md"), skill)
  await fs.writeFile(path.join(root, "mcp.json"), mcp)
  await fs.mkdir(path.join(root, "public", "icons"), { recursive: true })
  await fs.writeFile(path.join(root, "public", "icons", "default.png"), onePixelPng)
  await fs.writeFile(path.join(root, "public", "note.json"), note)
  await fs.writeFile(entryFile, "export function Widget() { return <p>ok</p> }\n")
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  try {
    await build({ ...layoutBuild(root, entryFile, outDir), publicDir: "public" })
    assert.deepEqual(await fs.readFile(path.join(outDir, "assets", "icons", "default.png")), onePixelPng)
    assert.equal(await fs.readFile(path.join(outDir, "assets", "note.json"), "utf8"), note)
    assert.equal(await fs.readFile(path.join(outDir, "skills", "ping", "SKILL.md"), "utf8"), skill)
    assert.equal(await fs.readFile(path.join(outDir, "mcp.json"), "utf8"), mcp)
    await assert.rejects(fs.access(path.join(outDir, "public")))
    await assert.rejects(fs.access(path.join(outDir, "icons", "default.png")))
    await assert.rejects(fs.access(path.join(outDir, "note.json")))
    const top = await fs.readdir(outDir)
    assert.deepEqual(top.sort(), ["assets", "js", "mcp.json", "skills"])
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test("irisPlugin build copies an empty public directory to assets", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-public-empty-"))
  const entryFile = path.join(root, "entry.tsx")
  const outDir = path.join(root, "dist")
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "iris-plugin-public-empty",
      type: "module",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
    }),
  )
  await fs.mkdir(path.join(root, "public"))
  await fs.writeFile(entryFile, "export function Widget() { return <p>ok</p> }\n")
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  try {
    await build(layoutBuild(root, entryFile, outDir))
    assert.deepEqual(await fs.readdir(path.join(outDir, "assets")), [])
    assert.deepEqual((await fs.readdir(outDir)).sort(), ["assets", "js"])
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test("irisPlugin build fails when public is a file", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-public-file-"))
  const entryFile = path.join(root, "entry.tsx")
  const outDir = path.join(root, "dist")
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "iris-plugin-public-file",
      type: "module",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
    }),
  )
  await fs.writeFile(entryFile, "export function Widget() { return <p>ok</p> }\n")
  await fs.writeFile(path.join(root, "public"), "nope\n")
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  try {
    await assert.rejects(
      build(layoutBuild(root, entryFile, outDir)),
      /irisPlugin expected public to be a directory/,
    )
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test("irisPlugin build fails when a skill symlink leaves the plugin root", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-link-"))
  const entryFile = path.join(root, "entry.tsx")
  const outDir = path.join(root, "dist")
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "iris-plugin-link",
      type: "module",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
    }),
  )
  await fs.writeFile(entryFile, "export function Widget() { return <p>ok</p> }\n")
  await fs.mkdir(path.join(root, "skills", "ping"), { recursive: true })
  await fs.writeFile(path.join(root, "skills", "ping", "SKILL.md"), "---\nname: ping\ndescription: ping\n---\nok\n")
  await fs.symlink("/etc/hostname", path.join(root, "skills", "ping", "leak"))
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  try {
    await assert.rejects(
      build(layoutBuild(root, entryFile, outDir)),
      /irisPlugin refused to copy/,
    )
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test("irisPlugin build fails when a skill directory symlink cycles inside the plugin root", { timeout: 10_000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-cycle-"))
  const entryFile = path.join(root, "entry.tsx")
  const outDir = path.join(root, "dist")
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "iris-plugin-cycle",
      type: "module",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
    }),
  )
  await fs.writeFile(entryFile, "export function Widget() { return <p>ok</p> }\n")
  await fs.mkdir(path.join(root, "skills", "ping"), { recursive: true })
  await fs.writeFile(path.join(root, "skills", "ping", "SKILL.md"), "---\nname: ping\ndescription: ping\n---\nok\n")
  await fs.symlink(".", path.join(root, "skills", "ping", "self"))
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  try {
    await assert.rejects(
      build(layoutBuild(root, entryFile, outDir)),
      /irisPlugin refused to copy/,
    )
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test("irisPlugin build fails when a skill symlink points at the output directory", { timeout: 10_000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-out-loop-"))
  const entryFile = path.join(root, "entry.tsx")
  const outDir = path.join(root, "dist")
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "iris-plugin-out-loop",
      type: "module",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
    }),
  )
  await fs.writeFile(entryFile, "export function Widget() { return <p>ok</p> }\n")
  await fs.mkdir(path.join(root, "skills", "ping"), { recursive: true })
  await fs.writeFile(path.join(root, "skills", "ping", "SKILL.md"), "---\nname: ping\ndescription: ping\n---\nok\n")
  await fs.symlink(path.join("..", "..", "dist"), path.join(root, "skills", "ping", "loop"))
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  const real = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-out-loop-real-"))
  const linkParent = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-out-loop-link-"))
  const linked = path.join(linkParent, "app")
  await fs.symlink(real, linked)
  const linkedEntry = path.join(linked, "entry.tsx")
  const linkedOut = path.join(linked, "dist")
  await fs.writeFile(
    path.join(linked, "package.json"),
    JSON.stringify({
      name: "iris-plugin-out-loop-link",
      type: "module",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
    }),
  )
  await fs.writeFile(linkedEntry, "export function Widget() { return <p>ok</p> }\n")
  await fs.mkdir(path.join(linked, "skills", "ping"), { recursive: true })
  await fs.writeFile(path.join(linked, "skills", "ping", "SKILL.md"), "---\nname: ping\ndescription: ping\n---\nok\n")
  await fs.symlink(path.join("..", "..", "dist"), path.join(linked, "skills", "ping", "loop"))
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(linked, "node_modules"))

  try {
    await assert.rejects(
      build(layoutBuild(root, entryFile, outDir)),
      /irisPlugin refused to copy/,
    )
    await assert.rejects(
      build(layoutBuild(linked, linkedEntry, linkedOut)),
      /irisPlugin refused to copy/,
    )
  } finally {
    await fs.rm(root, { recursive: true, force: true })
    await fs.rm(linkParent, { recursive: true, force: true })
    await fs.rm(real, { recursive: true, force: true })
  }
})

test("irisPlugin build fails when dist/skills is a symlink", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-dest-link-"))
  const entryFile = path.join(root, "entry.tsx")
  const outDir = path.join(root, "dist")
  const outside = path.join(root, "outside")
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "iris-plugin-dest-link",
      type: "module",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
    }),
  )
  await fs.writeFile(entryFile, "export function Widget() { return <p>ok</p> }\n")
  await fs.mkdir(path.join(root, "skills", "ping"), { recursive: true })
  await fs.writeFile(path.join(root, "skills", "ping", "SKILL.md"), "---\nname: ping\ndescription: ping\n---\nok\n")
  await fs.mkdir(outside)
  await fs.writeFile(path.join(outside, "marker.txt"), "keep\n")
  await fs.mkdir(outDir)
  await fs.symlink(outside, path.join(outDir, "skills"))
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  const config = layoutBuild(root, entryFile, outDir)
  config.build.emptyOutDir = false

  try {
    await assert.rejects(build(config), /irisPlugin refused to copy/)
    assert.equal((await fs.lstat(path.join(outDir, "skills"))).isSymbolicLink(), true)
    assert.deepEqual(await fs.readdir(outside), ["marker.txt"])
    assert.equal(await fs.readFile(path.join(outside, "marker.txt"), "utf8"), "keep\n")
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test("irisPlugin build copies skills when the project root is a symlink", async () => {
  const real = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-real-"))
  const linkParent = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-root-link-"))
  const root = path.join(linkParent, "app")
  const entryFile = path.join(root, "entry.tsx")
  const outDir = path.join(root, "dist")
  const skill = "---\nname: ping\ndescription: ping\n---\n通过符号链接根复制。\n"
  await fs.symlink(real, root)
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "iris-plugin-root-link",
      type: "module",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
    }),
  )
  await fs.writeFile(entryFile, "export function Widget() { return <p>ok</p> }\n")
  await fs.mkdir(path.join(root, "skills", "ping"), { recursive: true })
  await fs.writeFile(path.join(root, "skills", "ping", "SKILL.md"), skill)
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  try {
    await build(layoutBuild(root, entryFile, outDir))
    assert.equal(await fs.readFile(path.join(outDir, "skills", "ping", "SKILL.md"), "utf8"), skill)
    assert.equal(await fs.realpath(root), await fs.realpath(real))
  } finally {
    await fs.rm(linkParent, { recursive: true, force: true })
    await fs.rm(real, { recursive: true, force: true })
  }
})

test("irisPlugin build copies a sibling directory linked from a skill", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-sibling-"))
  const entryFile = path.join(root, "entry.tsx")
  const outDir = path.join(root, "dist")
  const shared = "shared-once\n"
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "iris-plugin-sibling",
      type: "module",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
    }),
  )
  await fs.writeFile(entryFile, "export function Widget() { return <p>ok</p> }\n")
  await fs.mkdir(path.join(root, "skills", "shared"), { recursive: true })
  await fs.mkdir(path.join(root, "skills", "ping"), { recursive: true })
  await fs.writeFile(path.join(root, "skills", "shared", "marker.txt"), shared)
  await fs.writeFile(path.join(root, "skills", "ping", "SKILL.md"), "---\nname: ping\ndescription: ping\n---\nok\n")
  await fs.symlink(path.join("..", "shared"), path.join(root, "skills", "ping", "extra"))
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  try {
    await build(layoutBuild(root, entryFile, outDir))
    assert.equal(await fs.readFile(path.join(outDir, "skills", "shared", "marker.txt"), "utf8"), shared)
    assert.equal(await fs.readFile(path.join(outDir, "skills", "ping", "extra", "marker.txt"), "utf8"), shared)
    assert.deepEqual(await fs.readdir(path.join(outDir, "skills", "ping", "extra")), ["marker.txt"])
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test("irisPlugin build copies a file whose name starts with two dots", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-dots-"))
  const entryFile = path.join(root, "entry.tsx")
  const outDir = path.join(root, "dist")
  const keep = "keep\n"
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "iris-plugin-dots",
      type: "module",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
    }),
  )
  await fs.writeFile(entryFile, "export function Widget() { return <p>ok</p> }\n")
  await fs.mkdir(path.join(root, "skills", "ping"), { recursive: true })
  await fs.writeFile(path.join(root, "skills", "ping", "..keep.txt"), keep)
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  try {
    await build(layoutBuild(root, entryFile, outDir))
    assert.equal(await fs.readFile(path.join(outDir, "skills", "ping", "..keep.txt"), "utf8"), keep)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test("irisPlugin build fails when skills contains a fifo", { timeout: 10_000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "iris-vite-fifo-"))
  const entryFile = path.join(root, "entry.tsx")
  const outDir = path.join(root, "dist")
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "iris-plugin-fifo",
      type: "module",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
    }),
  )
  await fs.writeFile(entryFile, "export function Widget() { return <p>ok</p> }\n")
  await fs.mkdir(path.join(root, "skills", "ping"), { recursive: true })
  await fs.writeFile(path.join(root, "skills", "ping", "SKILL.md"), "---\nname: ping\ndescription: ping\n---\nok\n")
  await execFileAsync("mkfifo", [path.join(root, "skills", "ping", "pipe")])
  await fs.symlink(path.join(packageRoot, "node_modules"), path.join(root, "node_modules"))

  try {
    await assert.rejects(
      build(layoutBuild(root, entryFile, outDir)),
      /irisPlugin refused to copy/,
    )
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

function layoutBuild(root: string, entryFile: string, outDir: string) {
  return {
    root,
    logLevel: "silent" as const,
    plugins: [react(), irisPlugin()],
    build: {
      target: "es2022" as const,
      outDir,
      emptyOutDir: true,
      minify: false,
      modulePreload: false,
      rollupOptions: {
        input: entryFile,
        preserveEntrySignatures: "exports-only" as const,
        output: { format: "es" as const },
      },
    },
  }
}

async function readJsBundle(dir: string): Promise<string> {
  const files: string[] = []
  async function walk(current: string) {
    const entries = await fs.readdir(current, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(fullPath)
      else if (entry.name.endsWith(".js")) files.push(fullPath)
    }
  }
  await walk(dir)
  const chunks = await Promise.all(files.map((file) => fs.readFile(file, "utf8")))
  return chunks.join("\n")
}