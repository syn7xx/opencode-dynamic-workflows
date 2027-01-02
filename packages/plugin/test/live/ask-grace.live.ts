/**
 * Live checks for the `askGraceMinutes` deadline: recommended-first options with the flag in the RPC, a human
 * answer beating the timer, the timer picking the recommended label over the declared fallback, a Unit's
 * question getting a deadline, and `0` meaning "no deadline — wait".
 *
 *     bun test ./packages/plugin/test/live/ask-grace.live.ts --timeout 600000
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"

import { startLive, until, untilRun, succeeded, warmUp, type LiveServer } from "./harness"

const GRACE_ASK = `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"
export default defineWorkflow({
  meta: { name: "grace-ask", description: "asks with a recommended option and no author graceMs" },
  async run({ ask }) {
    const [[env]] = await ask(
      { header: "Env", prompt: "Which environment?", options: [{ label: "Prod", description: "" }, { label: "Staging", description: "", recommended: true }] },
      { fallback: [["Prod"]] },
    )
    return env
  },
})
`

const TIMER = `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"
export default defineWorkflow({
  meta: { name: "timer", description: "author graceMs with recommended vs fallback labels" },
  async run({ ask }) {
    const [[env]] = await ask(
      { header: "Env", prompt: "Which environment?", options: [{ label: "Prod", description: "" }, { label: "Staging", description: "", recommended: true }, { label: "Canary", description: "" }] },
      { graceMs: 3000, fallback: [["Prod"]] },
    )
    return env
  },
})
`

const UNIT_QUESTION = `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"
export default defineWorkflow({
  meta: { name: "unit-question", description: "a Unit asks the person through the workflow_question tool" },
  async run({ agent }) {
    return agent("Use the workflow_question tool exactly once to ask the user which colour they prefer, with the options red and blue. Then reply with exactly: COLOUR=<their answer>, or COLOUR=none if nobody answered.")
  },
})
`

let server: LiveServer
const w = () => server.workflow as any

/** Fail fast but legibly: dump the Units' transcripts and the serve log before rethrowing. */
async function diagnose<T>(runId: string, body: () => Promise<T>): Promise<T> {
  try {
    return await body()
  } catch (error) {
    const { run } = await w().getRun({ runId })
    for (const unit of run.units) {
      try {
        const transcript = await w().getTranscript({ runId, unitId: unit.unitId })
        console.log(`transcript of unit ${unit.unitId}:`, JSON.stringify(transcript))
      } catch (transcriptError) {
        console.log(`transcript of unit ${unit.unitId} unavailable:`, transcriptError)
      }
    }
    console.log(`serve log tail:\n${server.logs().slice(-3000)}`)
    throw error
  }
}

async function pending(runId: string, ms = 120_000) {
  return until(
    async () => {
      const { run } = await w().getRun({ runId })
      return run.interactions[0]
    },
    ms,
    300,
  )
}

beforeAll(async () => {
  server = await startLive({
    pluginOptions: { askGraceMinutes: 1 },
    files: {
      ".opencode/workflows/grace-ask.ts": GRACE_ASK,
      ".opencode/workflows/timer.ts": TIMER,
      ".opencode/workflows/unit-question.ts": UNIT_QUESTION,
    },
  })
  await warmUp(server)
})
afterAll(async () => {
  await server?.stop()
})

describe("live: askGraceMinutes = 1", () => {
  test("a script ask without author graceMs gets a ~60s deadline, recommended first, and a human answer wins", async () => {
    await w().attach({ surface: "live-test", ttlMs: 120_000 })
    const { runId } = await w().startRun({ name: "grace-ask" })
    const interaction = await diagnose(runId, () => pending(runId))
    expect(interaction.origin).toBe("script")
    const left = interaction.graceEndsAt - Date.now()
    expect(left).toBeGreaterThan(45_000)
    expect(left).toBeLessThanOrEqual(61_000)
    const options = interaction.questions[0]!.options
    expect(options.map((option: any) => option.label)).toEqual(["Staging", "Prod"])
    expect(options[0]!.recommended).toBe(true)
    expect(options[1]!.recommended).toBeFalsy()

    await w().replyInteraction({ runId, interactionId: interaction.interactionId, answers: [["Prod"]] })
    await diagnose(runId, () => untilRun(server, runId, succeeded, 30_000))
    expect((await w().getResult({ runId })).result).toBe("Prod")
    const { run } = await w().getRun({ runId })
    expect(run.resolved[0]).toMatchObject({ by: "human", answers: [["Prod"]] })
  }, 60_000)

  test("the timer picks the recommended label over the declared fallback", async () => {
    const { runId } = await w().startRun({ name: "timer" })
    await diagnose(runId, () => untilRun(server, runId, succeeded, 60_000))
    expect((await w().getResult({ runId })).result).toBe("Staging")
    const { run } = await w().getRun({ runId })
    expect(run.resolved[0]).toMatchObject({ by: "automation", answers: [["Staging"]] })
  }, 60_000)

  test("a Unit's question gets a deadline while the option is on", async () => {
    await w().attach({ surface: "live-test", ttlMs: 120_000 })
    const { runId } = await w().startRun({ name: "unit-question" })
    const interaction = await diagnose(runId, () => pending(runId, 180_000))
    expect(interaction.origin).toBe("agent")
    expect(interaction.graceEndsAt).not.toBeNull()
    const left = interaction.graceEndsAt - Date.now()
    expect(left).toBeGreaterThan(45_000)
    expect(left).toBeLessThanOrEqual(61_000)
    await w().replyInteraction({
      runId,
      interactionId: interaction.interactionId,
      answers: interaction.questions.map(() => ["blue"]),
    })
    await diagnose(runId, () => untilRun(server, runId, succeeded, 180_000))
  }, 240_000)
})

describe("live: askGraceMinutes default 0", () => {
  test("a question waits: no graceEndsAt, and a manual reply resolves it", async () => {
    const plain = await startLive({
      files: { ".opencode/workflows/grace-ask.ts": GRACE_ASK },
    })
    try {
      await warmUp(plain)
      ;(plain.workflow as any).attach({ surface: "live-test", ttlMs: 120_000 })
      const { runId } = await (plain.workflow as any).startRun({ name: "grace-ask" })
      const interaction = await until(
        async () => {
          const { run } = await (plain.workflow as any).getRun({ runId })
          return run.interactions[0]
        },
        120_000,
        300,
      )
      expect(interaction.graceEndsAt).toBeNull()
      await (plain.workflow as any).replyInteraction({
        runId,
        interactionId: interaction.interactionId,
        answers: [["Prod"]],
      })
      await untilRun(plain, runId, succeeded, 30_000)
    } finally {
      await plain.stop()
    }
  }, 300_000)
})
