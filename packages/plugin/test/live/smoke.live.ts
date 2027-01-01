/**
 * Live smoke: the environment is up — the plugin loads and the RPC answers. Run with:
 *
 *     bun run verify:live:smoke
 *
 * When a suite fails, run this first: it separates the environment (host version, provider, model) from the
 * branch's code.
 *
 * With `WF_LIVE_FAKE=1` it runs against the local fake provider (`fake/local-model`, see `fake-provider.ts`):
 * no account, API key or quota needed.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"

import { startFakeProvider, type FakeProvider } from "./fake-provider"
import { startLive, warmUp, type LiveServer } from "./harness"

let server: LiveServer
let fake: FakeProvider | undefined
beforeAll(async () => {
  if (process.env.WF_LIVE_FAKE === "1") {
    fake = startFakeProvider()
    server = await startLive({ providers: fake.providers })
  } else {
    server = await startLive()
  }
  await warmUp(server)
})
afterAll(async () => {
  await server?.stop()
  fake?.stop()
})

describe("live: smoke", () => {
  test("the workflow RPC answers on a fresh serve", async () => {
    const info = (await server.workflow.info({})) as any
    expect(info.protocol).toBe(1)
    expect(info.location).toContain("project")
  })
})
