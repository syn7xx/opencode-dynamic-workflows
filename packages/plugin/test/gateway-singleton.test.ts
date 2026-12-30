import { afterEach, describe, expect, it } from "bun:test"
import os from "node:os"
import path from "node:path"

import { engineGlobal } from "../src/engine-global"
import { ensureGateway, stopGateway, type GatewayHandle } from "../src/gateway/server"
import { DEFAULT_CONFIG, type GatewayConfig } from "../src/service/config"
import type { WorkflowService } from "../src/service/service"

/** Two configs that differ in a bind-time axis (`web`), so each needs its own listener. */
const base: GatewayConfig = { ...DEFAULT_CONFIG.gateway, enabled: true, port: 0, auth: "none", allowedOrigins: [] }
const webOff: GatewayConfig = { ...base, web: false }
const webOn: GatewayConfig = { ...base, web: true }
const options = { tokenFile: path.join(os.tmpdir(), `wf-gw-singleton-${process.pid}.json`) }

const live = () => engineGlobal().singletons.get("gateway") as GatewayHandle | undefined

/** The singleton lives on the process; every test starts from an empty one, and leaves none behind. */
async function clearSingletons() {
  const current = live()
  engineGlobal().singletons.clear()
  await current?.stop().catch(() => {})
}

/** Is `url` refusing connections (the listener behind it is stopped)? */
async function stopped(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(1_000) })
    return false
  } catch {
    return true
  }
}

afterEach(clearSingletons)

describe("ensureGateway reconcile", () => {
  it("a caller with a different config is not handed the listener of an in-flight start", async () => {
    // The first start is deliberately left in flight: the second caller must reconcile against it, not join it.
    const first = ensureGateway(webOff, options)
    const second = ensureGateway(webOn, options)
    const [a, b] = await Promise.all([first, second])

    expect(a.web).toBe(false)
    expect(b.web).toBe(true)
    // The second caller's config won, and the singleton is that listener — not the first one's.
    expect(live()).toBe(b)
    expect(live()?.signature).toBe(b.signature)
    // The first caller's listener was stopped by the reconcile instead of being left bound.
    expect(await stopped(a.url)).toBe(true)
  })

  it("the same config joins the in-flight start instead of restarting it", async () => {
    const [a, b] = await Promise.all([ensureGateway(webOff, options), ensureGateway(webOff, options)])
    expect(a).toBe(b)
  })
})

describe("stopGateway scope", () => {
  it("leaves the listener up while another location is still registered", async () => {
    const handle = await ensureGateway(webOff, options)
    const off = handle.register("/proj/a", {} as WorkflowService)
    expect(handle.locations()).toBe(1)

    await stopGateway()
    // Still serving: the singleton is untouched and the port answers.
    expect(live()).toBe(handle)
    expect(await stopped(handle.url)).toBe(false)

    off()
    await stopGateway()
    expect(live()).toBeUndefined()
    expect(await stopped(handle.url)).toBe(true)
  })

  it("does nothing when no Gateway was ever started", async () => {
    await stopGateway()
    expect(live()).toBeUndefined()
  })
})
