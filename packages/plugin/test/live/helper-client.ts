/**
 * Fixture for cleanup.live.ts — what a Unit's "own opencode client" looks like: the helper-session convention
 * (one `parentID` child + one fork renamed with the marker) done against the live server. A Unit runs it with
 * its shell, taking its own session id and the `wf/<runId> ` marker from the prompt directive:
 *
 *   bun <this file> "<unit session id>" "<wf/<runId> prefix>" <baseUrl> <password>
 *
 * The `x-opencode-directory` header comes from the shell's cwd — the Unit's own location.
 */
import { OpenCode } from "@opencode/client"

const [sessionID, marker, baseUrl, password] = process.argv.slice(2)
if (!sessionID || !marker || !baseUrl || !password)
  throw new Error("usage: helper-client.ts <sessionID> <marker> <baseUrl> <password>")
const client = OpenCode.make({
  baseUrl,
  headers: {
    authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
    "x-opencode-directory": process.cwd(),
  },
})
const helper = await client.session.create({ title: "helper child", parentID: sessionID } as never)
const fork = await client.session.fork({ sessionID } as never)
await client.session.update({ sessionID: fork.id, title: `${marker}check fork` } as never)
console.log("DONE", helper.id, fork.id)
