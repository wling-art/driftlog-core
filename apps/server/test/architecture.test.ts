import { expect, test } from "bun:test"
import { Glob } from "bun"
import { join } from "node:path"

const root = join(import.meta.dir, "../../..")

/** 每个包能 import 的工作区包，外部依赖不限 */
const allowed: Record<string, string[]> = {
  "packages/schema": [],
  "packages/db": ["@driftlog/schema"],
  "packages/markdown": ["@driftlog/schema"],
  "packages/client": ["@driftlog/schema", "@driftlog/server"],
  "apps/server": ["@driftlog/db", "@driftlog/markdown", "@driftlog/schema"],
}

const IMPORT = /^\s*(?:import|export)\s+(type\s+)?[^"']*?from\s+["'](@driftlog\/[\w-]+)["']/gm

async function imports(pkg: string) {
  const found: { file: string; name: string; typeOnly: boolean }[] = []
  for await (const file of new Glob("src/**/*.{ts,tsx}").scan({ cwd: join(root, pkg) }))
    for (const m of (await Bun.file(join(root, pkg, file)).text()).matchAll(IMPORT))
      found.push({ file, name: m[2]!, typeOnly: Boolean(m[1]) })
  return found
}

test("包之间只能按依赖方向 import", async () => {
  for (const [pkg, ok] of Object.entries(allowed)) {
    const bad = (await imports(pkg)).filter((i) => !ok.includes(i.name))
    expect(bad.map((i) => `${pkg}/${i.file} → ${i.name}`)).toEqual([])
  }
})

test("client 只能用 type 引用 server，否则网页端会把整个服务端打进去", async () => {
  const runtime = (await imports("packages/client")).filter(
    (i) => i.name === "@driftlog/server" && !i.typeOnly,
  )
  expect(runtime).toEqual([])
})
