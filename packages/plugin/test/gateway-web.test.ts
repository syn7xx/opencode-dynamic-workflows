import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { startGateway, type GatewayHandle } from "../src/gateway/server"
import { DEFAULT_CONFIG, type GatewayConfig } from "../src/service/config"

// A built web directory: an unhashed file from `public/` next to a content-hashed Vite asset. Only the latter may be
// cached forever — pinning the former would keep a stale copy in the browser for a year after a deploy.
const webDir = await mkdtemp(path.join(os.tmpdir(), "wf-gw-web-"))
await mkdir(path.join(webDir, "assets"), { recursive: true })
await writeFile(path.join(webDir, "index.html"), "<!doctype html><title>Workflows</title>")
await writeFile(path.join(webDir, "theme-init.js"), "// theme")
await writeFile(path.join(webDir, "favicon.svg"), "<svg/>")
await writeFile(path.join(webDir, "assets", "index-abc123.js"), "// bundled")

const config: GatewayConfig = { ...DEFAULT_CONFIG.gateway, enabled: true, port: 0, web: true, auth: "none" }
let handle: GatewayHandle
beforeAll(async () => {
  handle = await startGateway(config, {
    webDir,
    tokenFile: path.join(os.tmpdir(), `wf-gw-web-${process.pid}.json`),
  })
})
afterAll(async () => {
  await handle.stop()
  await rm(webDir, { recursive: true, force: true })
})

describe("gateway web cache policy", () => {
  it("serves index.html with no-store, since its asset names change every build", async () => {
    const response = await fetch(`${handle.url}/`)
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-store")
  })

  it("caches a content-hashed asset forever", async () => {
    const response = await fetch(`${handle.url}/assets/index-abc123.js`)
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toContain("immutable")
  })

  it("keeps an unhashed public/ file revalidating instead of pinning it for a year", async () => {
    for (const name of ["theme-init.js", "favicon.svg"]) {
      const response = await fetch(`${handle.url}/${name}`)
      expect(response.status).toBe(200)
      expect(response.headers.get("cache-control")).toBe("no-cache")
    }
  })

  it("serves index.html for an unknown path so the client router can take it", async () => {
    const response = await fetch(`${handle.url}/runs/some-id`)
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(await response.text()).toContain("<title>Workflows</title>")
  })
})
