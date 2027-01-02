import { afterAll, describe, expect, it } from "bun:test"
import { existsSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { parse, type ParseError } from "jsonc-parser"

import { createBroker } from "../src/broker"
import { createJournal, journalRoot, processStartedAt, type Journal, type JournalRecord } from "../src/journal"
import { emptyUsage, WorkflowProtocolError, type Run, type Unit } from "../src/protocol"
import { globalConfigDir } from "../src/registry"
import { newRun, createRunStore } from "../src/runs"
import { DEFAULT_CONFIG, parseConfig, type PluginConfig } from "../src/service/config"
import { PLUGIN_NAME, originalSessions, WorkflowService } from "../src/service/service"
import { SettingsOutput } from "../src/service/settings"
import { realish } from "../src/service/settings-file"
import { createUnitIndex } from "../src/units"
import { createFakeHost, type FakeHostOptions } from "./fake-host"

const project = await mkdtemp(path.join(os.tmpdir(), "wf-service-"))
afterAll(() => rm(project, { recursive: true, force: true }))

function service(
  options: {
    approved?: boolean
    attached?: boolean
    location?: string
    host?: FakeHostOptions
    config?: PluginConfig
  } = {},
) {
  const index = createUnitIndex()
  const location = options.location ?? project
  const store = createRunStore(location)
  const journal = createJournal(journalRoot(location), { onError: () => {} })
  const host = createFakeHost(index, options.host)
  let approved = options.approved === true
  return {
    journal,
    store,
    host,
    service: new WorkflowService({
      location,
      host,
      index,
      store,
      journal,
      broker: createBroker({ store, attached: () => options.attached === true }),
      config: options.config ?? DEFAULT_CONFIG,
      instance: "test",
      opencodeVersion: "2.1.0",
      approvals: {
        get: async () => approved,
        set: async () => {
          approved = true
        },
        clear: async () => {
          approved = false
        },
      },
      gatewayUrl: () => null,
    }),
  }
}

// Top-level code that marks the process when the module is loaded, i.e. when its code runs.
const sideEffect = (flag: string) => `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"
;(globalThis as Record<string, unknown>)[${JSON.stringify(flag)}] = true
export default defineWorkflow({
  meta: { name: "marker", description: "marks the process", phases: [{ title: "only" }] },
  async run() {
    return "ran"
  },
})
`
const marked = (flag: string) => (globalThis as Record<string, unknown>)[flag] === true

describe("inline source runs only after approval", () => {
  it("a refused inline Run never loads its script (top-level code does not run)", async () => {
    const { service: svc } = service()
    const started = await svc.startRun({ source: sideEffect("wfRefused"), parentSessionID: "p" })
    const { error, run } = await started.done
    expect(error).toContain("no one approved")
    expect(run.status).toBe("failed")
    expect(run.workflow.name).toBe("unapproved script")
    expect(marked("wfRefused")).toBe(false)
  })

  it("resuming a refused inline Run asks again; the script still does not run", async () => {
    const { service: svc } = service()
    const started = await svc.startRun({ source: sideEffect("wfResumed"), parentSessionID: "p" })
    await started.done
    const resumed = await svc.resumeRun(started.runId)
    const { error } = await resumed.done
    expect(error).toContain("no one approved")
    expect(marked("wfResumed")).toBe(false)
  })

  it("an approved inline Run loads, then takes its name and phases from meta", async () => {
    const { service: svc } = service({ approved: true })
    const started = await svc.startRun({ source: sideEffect("wfApproved"), parentSessionID: "p" })
    const { output, run } = await started.done
    expect(marked("wfApproved")).toBe(true)
    expect(output?.result).toBe("ran")
    expect(run.workflow.name).toBe("marker")
    expect(run.phases).toEqual(["only"])
  })
})

describe("saving inline source needs the same approval as running it", () => {
  const made: string[] = []
  afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true, force: true }))))
  const fresh = async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wf-save-"))
    made.push(dir)
    return dir
  }
  const saved = (location: string, name: string) =>
    existsSync(path.join(location, ".opencode", "workflows", `${name}.ts`))

  it("an unapproved save is refused, and the script neither runs nor is written", async () => {
    const location = await fresh()
    const { service: svc } = service({ location })
    await expect(svc.saveInline(sideEffect("wfSaveRefused"), "kept", "p")).rejects.toThrow("no one approved saving")
    expect(marked("wfSaveRefused")).toBe(false)
    expect(saved(location, "kept")).toBe(false)
  })

  it("a project that allows inline Workflows saves at once", async () => {
    const location = await fresh()
    const { service: svc } = service({ location, approved: true })
    const result = await svc.saveInline(sideEffect("wfSaveAllowed"), "kept", "p")
    expect(result.key).toBe("marker")
    expect(saved(location, "kept")).toBe(true)
  })

  it("save_run of a refused Run asks again instead of saving the refused script", async () => {
    const location = await fresh()
    const { service: svc } = service({ location })
    const started = await svc.startRun({ source: sideEffect("wfSaveRunRefused"), parentSessionID: "p" })
    await started.done
    await expect(svc.saveRun(started.runId, "kept")).rejects.toThrow("no one approved saving")
    expect(marked("wfSaveRunRefused")).toBe(false)
    expect(saved(location, "kept")).toBe(false)
  })

  it("save_run of a Run the person approved saves without asking again", async () => {
    const location = await fresh()
    const { service: svc, store } = service({ location, attached: true })
    const started = await svc.startRun({ source: sideEffect("wfSaveRunApproved"), parentSessionID: "p" })
    let pending = store.get(started.runId)?.interactions[0]
    for (let tries = 0; !pending && tries < 50; tries++) {
      await Bun.sleep(10)
      pending = store.get(started.runId)?.interactions[0]
    }
    expect(pending?.approval?.action).toBe("run")
    await svc.replyInteraction(started.runId, pending!.interactionId, [["Run once"]])
    await started.done
    const result = await svc.saveRun(started.runId, "kept")
    expect(result.key).toBe("marker")
    expect(saved(location, "kept")).toBe(true)
  })
})

describe("a cancelled request never runs or saves inline code, even when the project allows it", () => {
  it("startRun with an aborted signal does not load the script", async () => {
    const { service: svc } = service({ approved: true })
    const controller = new AbortController()
    controller.abort()
    const started = await svc.startRun(
      { source: sideEffect("wfAbortedRun"), parentSessionID: "p" },
      { signal: controller.signal },
    )
    const { run } = await started.done
    expect(run.status).toBe("stopped")
    expect(marked("wfAbortedRun")).toBe(false)
  })

  it("saveInline with an aborted signal writes nothing and does not load the script", async () => {
    const location = await mkdtemp(path.join(os.tmpdir(), "wf-save-abort-"))
    const { service: svc } = service({ approved: true, location })
    const controller = new AbortController()
    controller.abort()
    await expect(svc.saveInline(sideEffect("wfAbortedSave"), "kept", "p", controller.signal)).rejects.toThrow(
      "cancelled",
    )
    expect(marked("wfAbortedSave")).toBe(false)
    expect(existsSync(path.join(location, ".opencode", "workflows", "kept.ts"))).toBe(false)
    await rm(location, { recursive: true, force: true })
  })
})

describe("durable resume — a decomposed Workflow resumes from its own journal", () => {
  const made: string[] = []
  afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true, force: true }))))

  /** A project with a decomposed durable Workflow (entry + lib/helper) and a service over it. */
  async function decomposed() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wf-durable-"))
    made.push(dir)
    const root = path.join(dir, ".opencode", "workflows")
    await Bun.write(path.join(root, "lib", "demo", "util.ts"), `export const greeting = () => "hi-from-lib"\n`)
    await Bun.write(
      path.join(root, "demo.ts"),
      `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"\n` +
        `import { greeting } from "./lib/demo/util.ts"\n` +
        `export default defineWorkflow({ meta: { name: "demo", description: "d" }, async run({ agent, log }) { log(greeting()); return agent("Say hi.", { label: "hi" }) } })\n`,
    )
    return { dir, ...service({ location: dir }) }
  }

  it("journals execution.ts, and resumes even after the durable file and its lib/ are deleted", async () => {
    const { dir, service: svc } = await decomposed()
    const started = await svc.startRun({ name: "demo", args: {}, parentSessionID: "p" })
    expect((await started.done).run.status).toBe("succeeded")
    expect(existsSync(path.join(journalRoot(dir), started.runId, "execution.ts"))).toBe(true)

    // The whole durable tree is gone; the Run must still resume from the journal alone.
    await rm(path.join(dir, ".opencode", "workflows", "demo.ts"), { force: true })
    await rm(path.join(dir, ".opencode", "workflows", "lib"), { recursive: true, force: true })

    const resumed = await svc.resumeRun(started.runId)
    const { error, run } = await resumed.done
    expect(error).toBeUndefined()
    expect(run.status).toBe("succeeded")
    // The replayed Unit returns its recorded result without prompting anyone.
    expect(run.units[0]?.resultPath).toBe("replay")
  })

  it("fails with a clear error for a decomposed Run journaled before execution.ts existed", async () => {
    const { dir, journal, service: svc } = await decomposed()
    const run = newRun({
      runId: "legacy",
      workflow: { key: "gone", name: "gone", description: "d", provenance: "durable" },
      location: dir,
      parentSessionID: "p",
    })
    // A legacy record: a script with relative imports, no execution.ts, and no registered durable file.
    await journal.begin(run, {
      source: `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"\nimport { x } from "./lib/gone/util.ts"\nexport default defineWorkflow({ meta: { name: "gone", description: "d" }, async run() { return x } })\n`,
      args: null,
      instance: "i",
    })
    await expect(svc.resumeRun("legacy")).rejects.toThrow(/cannot be resumed/i)
  })

  it("legacy fallback bundles the journaled source, even when the durable file was edited", async () => {
    const { dir, journal, service: svc } = await decomposed()
    // A registered durable file ("demo") whose on-disk body differs from what the Run journaled.
    const run = newRun({
      runId: "legacy-edited",
      workflow: { key: "demo", name: "demo", description: "d", provenance: "durable" },
      location: dir,
      parentSessionID: "p",
    })
    await journal.begin(run, {
      source:
        `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"\n` +
        `import { greeting } from "./lib/demo/util.ts"\n` +
        `export default defineWorkflow({ meta: { name: "demo", description: "d" }, async run() { return "JOURNALED_" + greeting() } })\n`,
      args: null,
      instance: "i",
    })
    const { output, error } = await (await svc.resumeRun("legacy-edited")).done
    expect(error).toBeUndefined()
    // The name comes from the journaled script; the on-disk demo.ts has no such return value.
    expect(output?.result).toBe("JOURNALED_hi-from-lib")
  })

  it("still resumes a single-file durable Run (unchanged behaviour)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wf-single-"))
    made.push(dir)
    await Bun.write(
      path.join(dir, ".opencode", "workflows", "single.ts"),
      `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"\nexport default defineWorkflow({ meta: { name: "single", description: "d" }, async run() { return "ok" } })\n`,
    )
    const { service: svc } = service({ location: dir })
    const started = await svc.startRun({ name: "single", args: {}, parentSessionID: "p" })
    expect((await started.done).run.status).toBe("succeeded")
    // No bundling ⇒ no snapshot written; resume takes the same inline path as before.
    expect(existsSync(path.join(journalRoot(dir), started.runId, "execution.ts"))).toBe(false)
    const resumed = await svc.resumeRun(started.runId)
    expect((await resumed.done).run.status).toBe("succeeded")
  })

  it("records the caller's model and keeps it across a resume, even when the launching session is gone", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wf-inherit-"))
    made.push(dir)
    await Bun.write(
      path.join(dir, ".opencode", "workflows", "inherit.ts"),
      `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"\n` +
        `export default defineWorkflow({ meta: { name: "inherit", description: "d" }, async run({ agent }) {\n` +
        `  await agent("a", { label: "a", model: "inherit" })\n` +
        `  await agent("b", { label: "b", model: "inherit" })\n` +
        `  return "done"\n` +
        `} })\n`,
    )
    const caller = { providerID: "acme", id: "caller-model" }
    // The Run fails at Unit "b" so a resume re-runs it LIVE — the case that must still inherit the caller's model.
    const first = service({
      location: dir,
      host: {
        model: caller,
        seedSessions: [{ id: "p" }],
        reply: (call) => (call.prompt.includes("b") ? { error: "boom" } : { text: "ok" }),
      },
    })
    const started = await first.service.startRun({ name: "inherit", args: {}, parentSessionID: "p" })
    await started.done
    // Both Units ran on the caller's model; the model is journaled with the Run.
    expect(first.host.creates.map((create) => create.model)).toEqual([caller, caller])
    expect((await first.journal.read(started.runId))?.callerModel).toBe("acme/caller-model")

    // Resume in a fresh process: the launching session is unknown, and the resuming host would resolve a DIFFERENT
    // model for "p". The journaled caller model must win, so Unit "b" still inherits acme/caller-model.
    const second = service({
      location: dir,
      host: { model: { providerID: "other", id: "some-parent" }, reply: { text: "ok" } },
    })
    const resumed = await second.service.resumeRun(started.runId)
    expect((await resumed.done).run.status).toBe("succeeded")
    // "a" replayed (no new session); only "b" ran live — on the journaled caller model, not the resuming host's.
    expect(second.host.creates.map((create) => create.model)).toEqual([caller])
  })

  it("keeps a headless caller's null across a resume (never resolves a live model into it)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wf-headless-resume-"))
    made.push(dir)
    await Bun.write(
      path.join(dir, ".opencode", "workflows", "headless.ts"),
      `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"\n` +
        `export default defineWorkflow({ meta: { name: "headless", description: "d" }, async run({ agent }) {\n` +
        `  return agent("only", { label: "only", model: "inherit" })\n` +
        `} })\n`,
    )
    // A synthetic starter: no session to read, so the caller model is null. Its Unit cannot inherit, and fails
    // so a resume re-runs it live (the case where a wrong live resolution would show up).
    const first = service({ location: dir, host: { reply: { error: "boom" } } })
    const started = await first.service.startRun({ name: "headless", args: {}, parentSessionID: "p" })
    await started.done
    expect(first.host.creates[0]!.model).toBeUndefined()
    expect((await first.journal.read(started.runId))?.callerModel).toBeNull()

    // The resuming host WOULD resolve a model for "p"; the journaled null must win, so the re-run Unit still
    // inherits nothing — the headless decision is reproduced, not silently upgraded.
    const second = service({
      location: dir,
      host: {
        model: { providerID: "other", id: "some-parent" },
        // Seed "p" so a live resolution would yield other/some-parent: without the sentinel, this test's
        // `model === undefined` assertion would fail — making the null-preservation load-bearing.
        seedSessions: [{ id: "p" }],
        reply: { text: "ok" },
      },
    })
    const resumed = await second.service.resumeRun(started.runId)
    await resumed.done
    expect(second.host.creates).toHaveLength(1)
    expect(second.host.creates[0]!.model).toBeUndefined()
  })
})

describe("isolation comes from a JSON import in the Workflow, intersected with meta and caller (narrow-only)", () => {
  const made: string[] = []
  afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true, force: true }))))

  /**
   * A Workflow that IMPORTS its isolation from `workflows.json` (no filesystem read by the plugin) and passes it to
   * `meta.isolation`. This is how a preset/manifest policy reaches a Run: an ordinary JSON import, inlined by the
   * bundler.
   */
  async function projectWith(importedIsolation: unknown, metaIsolation?: unknown): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wf-iso-levels-"))
    made.push(dir)
    await Bun.write(
      path.join(dir, ".opencode", "workflows", "workflows.json"),
      JSON.stringify({ workflows: { levels: { isolation: importedIsolation } } }),
    )
    const meta = metaIsolation ? `, ${JSON.stringify(metaIsolation)}` : ""
    await Bun.write(
      path.join(dir, ".opencode", "workflows", "levels.ts"),
      `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"\n` +
        `import manifest from "./workflows.json"\n` +
        `const iso = manifest.workflows.levels.isolation\n` +
        `export default defineWorkflow({ meta: { name: "levels", description: "d", isolation: iso${meta} }, async run({ agent }) {\n` +
        `  return agent("hi", { label: "u", subagent: "NodeJsDeveloper" })\n` +
        `} })\n`,
    )
    return dir
  }

  it("the Workflow's imported + meta isolation is applied to every Unit session", async () => {
    const dir = await projectWith({ skills: ["b"], subagents: ["NodeJsDeveloper"] })
    const { service: svc, host } = service({ location: dir, host: { reply: { text: "ok" } } })
    const started = await svc.startRun({ name: "levels", args: {}, parentSessionID: "p" })
    expect((await started.done).run.status).toBe("succeeded")
    const created = host.creates.find((create) => create.agent === "NodeJsDeveloper")!
    const skillRules = created.permissions.filter((rule) => rule.action === "skill")
    expect(skillRules).toEqual([
      { action: "skill", resource: "*", effect: "deny" },
      { action: "skill", resource: "b", effect: "allow" },
    ])
  })

  it("a caller override cannot widen the Workflow's policy: intersection, never replacement", async () => {
    const dir = await projectWith({ skills: ["a"] })
    const { service: svc, host } = service({ location: dir, host: { reply: { text: "ok" } } })
    // Caller asks for ["a","z"] — "z" is not in the Workflow's policy, so the intersection keeps only "a".
    const started = await svc.startRun(
      { name: "levels", args: {}, parentSessionID: "p" },
      { isolation: { skills: ["a", "z"] } },
    )
    expect((await started.done).run.status).toBe("succeeded")
    const created = host.creates.find((create) => create.agent === "NodeJsDeveloper")!
    const skillRules = created.permissions.filter((rule) => rule.action === "skill")
    expect(skillRules).toEqual([
      { action: "skill", resource: "*", effect: "deny" },
      { action: "skill", resource: "a", effect: "allow" },
    ])
  })
})

describe("isolation from a Workflow's meta reaches every Unit session", () => {
  const made: string[] = []
  afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true, force: true }))))

  it("meta.isolation is applied to the Unit's ruleset, appended last", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wf-isolation-"))
    made.push(dir)
    await Bun.write(
      path.join(dir, ".opencode", "workflows", "iso.ts"),
      `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"\n` +
        `export default defineWorkflow({ meta: { name: "iso", description: "d", isolation: { subagents: ["NodeJsDeveloper"] } }, async run({ agent }) {\n` +
        `  return agent("hi", { label: "u", subagent: "NodeJsDeveloper" })\n` +
        `} })\n`,
    )
    const { service: svc, host } = service({ location: dir, host: { reply: { text: "ok" } } })
    const started = await svc.startRun({ name: "iso", args: {}, parentSessionID: "p" })
    expect((await started.done).run.status).toBe("succeeded")
    const created = host.creates.find((create) => create.agent === "NodeJsDeveloper")
    expect(created).toBeDefined()
    // Isolation rules are last in the session's ruleset (last match wins).
    expect(created!.permissions.slice(-2)).toEqual([
      { action: "subagent", resource: "*", effect: "deny" },
      { action: "subagent", resource: "NodeJsDeveloper", effect: "allow" },
    ])
  })

  it("a Workflow naming a subagent outside meta.isolation fails fast (no session created)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wf-isolation-deny-"))
    made.push(dir)
    await Bun.write(
      path.join(dir, ".opencode", "workflows", "iso-bad.ts"),
      `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"\n` +
        `export default defineWorkflow({ meta: { name: "iso-bad", description: "d", isolation: { subagents: ["NodeJsDeveloper"] } }, async run({ agent }) {\n` +
        `  return agent("hi", { label: "u", subagent: "ForeignAgent" })\n` +
        `} })\n`,
    )
    const { service: svc, host } = service({ location: dir, host: { reply: { text: "ok" } } })
    const started = await svc.startRun({ name: "iso-bad", args: {}, parentSessionID: "p" })
    const { run } = await started.done
    // The Unit was rejected before any session existed for that agent.
    expect(host.creates.some((create) => create.agent === "ForeignAgent")).toBe(false)
    // A Unit-less failure is recorded on the Run's errors (no Unit emitted).
    expect(run.units.length).toBe(0)
    expect(run.errors[0]?.error).toContain("is not in the isolation allow-list")
  })
})

describe("resume — a replayed Unit's receipt reads the original Run's session", () => {
  it("threads the recorded sessionID through the ReplayPlan to the receipt's toolCalls, across repeated resumes", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wf-receipt-resume-"))
    try {
      await Bun.write(
        path.join(dir, ".opencode", "workflows", "receipts.ts"),
        `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"\n` +
          `export default defineWorkflow({ meta: { name: "receipts", description: "d" }, async run({ agent }) {\n` +
          `  const receipt = await agent("do the work", { label: "worker", receipts: true })\n` +
          `  const calls = await receipt.toolCalls\n` +
          `  return calls.map((call) => call.name).join(",")\n` +
          `} })\n`,
      )
      const chat = {
        reply: {
          tools: [{ name: "write", input: { path: "a.txt" }, content: "ok" }],
          text: "done",
        },
      }
      const { service: first, host } = service({ location: dir, host: chat })
      const started = await first.startRun({ name: "receipts", args: {}, parentSessionID: "p" })
      expect((await started.done).output?.result).toBe("write")
      // The session the first Run created, and the calls it recorded — the evidence a later resume must find.
      const sessionID = host.creates.length === 1 ? host.sessions.keys().next().value : undefined
      expect(sessionID).toBeString()
      const recorded = [...host.sessions.get(sessionID!)!.messages]

      // Each resume is a NEW run in a NEW service (a plugin reload): only the journal and the host session carry over.
      const resumeWith = async (runId: string) => {
        const { service: resumed } = service({
          location: dir,
          host: { ...chat, seedSessions: [{ id: sessionID!, messages: recorded }] },
        })
        const done = await (await resumed.resumeRun(runId)).done
        expect(done.error).toBeUndefined()
        expect(done.run.units[0]?.status).toBe("replayed")
        return done
      }

      // Hop 1: the journaled sessionID reaches the receipt.
      const hop1 = await resumeWith(started.runId)
      // Without the threading the receipt reports [] and the script returns "".
      expect(hop1.output?.result).toBe("write")

      // Hop 2: a replayed Unit is journaled with `sessionID: null`, so this only works because resume follows
      // `resumeOf` back to the Run that actually ran the Unit.
      const hop2 = await resumeWith(hop1.run.runId)
      expect(hop2.output?.result).toBe("write")
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe("resume — matching a replayed Unit to the session it was recorded with", () => {
  /** A journaled Unit at `ordinal`, with the session its Run recorded (or none). */
  const recorded = (runId: string, ordinal: number, prompt: string, sessionID: string | null): Unit => ({
    unitId: `${runId}-u${ordinal}`,
    runId,
    ordinal,
    label: null,
    subagent: "general",
    phase: null,
    status: sessionID ? "succeeded" : "replayed",
    sessionID,
    location: null,
    prompt,
    model: { requested: null, resolved: null },
    schema: false,
    resultPath: null,
    attempts: [],
    usage: emptyUsage(),
    startedAt: null,
    endedAt: null,
  })

  /** A Run as the journal would hand it back, with `resumeOf` pointing at the Run it resumed. */
  const runRecord = (runId: string, resumeOf: string | null, units: Unit[]): Run => ({
    ...newRun({
      runId,
      workflow: { key: null, name: "w", description: "", provenance: "durable" },
      location: "/p",
      parentSessionID: "p",
    }),
    resumeOf,
    units,
  })

  /** A journal over fixed records: anything else is simply absent, like a cleaned-up Run. */
  const journalOf = (records: Run[]): Journal => {
    const byId = new Map(records.map((run) => [run.runId, run] as const))
    return {
      read: async (runId: string): Promise<JournalRecord | null> => {
        const run = byId.get(runId)
        return run ? { run, source: "", args: undefined, callerModel: null, transitions: [], owner: null } : null
      },
    } as unknown as Journal
  }

  it("adopts the nearest ancestor's session for a Unit that only replayed, and keeps a live one", async () => {
    const original = runRecord("a", null, [recorded("a", 1, "first", "ses_1"), recorded("a", 2, "second", "ses_2")])
    // Hop b replayed Unit 1 but RAN Unit 2 live (a divergence): its own session must win.
    const middle = runRecord("b", "a", [recorded("b", 1, "first", null), recorded("b", 2, "second", "ses_b2")])
    const sessions = await originalSessions(journalOf([original, middle]), middle)
    expect(sessions.get(1)).toBe("ses_1")
    expect(sessions.get(2)).toBe("ses_b2")
  })

  it("never adopts a session recorded for a DIFFERENT prompt at the same ordinal", async () => {
    const original = runRecord("a", null, [recorded("a", 1, "the old prompt", "ses_old")])
    const current = runRecord("b", "a", [recorded("b", 1, "a rewritten prompt", null)])
    expect(await originalSessions(journalOf([original, current]), current)).toEqual(new Map())
  })

  it("never adopts a session for an ordinal the current Run does not have", async () => {
    const original = runRecord("a", null, [recorded("a", 1, "first", "ses_1"), recorded("a", 2, "second", "ses_2")])
    const current = runRecord("b", "a", [recorded("b", 1, "first", null)])
    const sessions = await originalSessions(journalOf([original, current]), current)
    expect([...sessions.keys()]).toEqual([1])
  })

  it("stops quietly at a missing, cleaned-up ancestor instead of throwing", async () => {
    const current = runRecord("b", "gone", [recorded("b", 1, "first", null)])
    expect(await originalSessions(journalOf([]), current)).toEqual(new Map())
  })

  it("terminates on a resumeOf cycle that recorded no sessions", async () => {
    // The realistic cycle: resume-of-resume journals carry `sessionID: null`, so nothing is ever adopted and only the
    // visited set stops the walk — without it this loops forever.
    const first = runRecord("a", "b", [recorded("a", 1, "first", null)])
    const second = runRecord("b", "a", [recorded("b", 1, "first", null)])
    const journal = journalOf([first, second])
    const reads: string[] = []
    const counted = {
      read: async (runId: string) => {
        reads.push(runId)
        // A walk that is not stopped by the visited set spins forever on resolved promises (so a per-test timeout could
        // not even fire). Fail it from here — the walk treats a rejected read as "no journal" and gives up.
        if (reads.length > 5) throw new Error("runaway resume walk: the cycle was not stopped")
        return journal.read(runId)
      },
    } as unknown as Journal
    expect(await originalSessions(counted, second)).toEqual(new Map())
    // b → a, then stop: "a" points back at "b", which was already visited.
    expect(reads).toEqual(["a"])
  })

  it("terminates on a cyclic chain that DOES have sessions", async () => {
    const first = runRecord("a", "b", [recorded("a", 1, "first", "ses_1")])
    const second = runRecord("b", "a", [recorded("b", 1, "first", null)])
    const journal = journalOf([first, second])
    expect((await originalSessions(journal, second)).get(1)).toBe("ses_1")
    expect((await originalSessions(journal, first)).get(1)).toBe("ses_1")
  })

  it("walks further back when the nearest hop recorded nothing for that Unit", async () => {
    const original = runRecord("a", null, [recorded("a", 1, "first", "ses_deep")])
    const middle = runRecord("b", "a", [recorded("b", 1, "first", null)])
    const current = runRecord("c", "b", [recorded("c", 1, "first", null)])
    expect((await originalSessions(journalOf([original, middle, current]), current)).get(1)).toBe("ses_deep")
  })
})

describe("audit round 4 — resume never duplicates a Run another process is running", () => {
  it("refuses while the journaled owner (another live process) still runs it", async () => {
    const { journal, service: svc } = service()
    const run = newRun({
      runId: "busy",
      workflow: { key: null, name: "w", description: "", provenance: "inline" },
      location: project,
      parentSessionID: "p",
    })
    await journal.begin(run, { source: "export default 1", args: null, instance: "other" })
    const ppid = process.ppid
    await journal.update({ ...run, status: "running" })
    await journal.flush()
    // Rewrite the owner as the parent process: alive, and not us.
    const file = path.join(journalRoot(project), "busy", "run.json")
    const doc = JSON.parse(await Bun.file(file).text())
    doc.owner = { pid: ppid, instance: "other", startedAt: processStartedAt(ppid) ?? undefined }
    await Bun.write(file, JSON.stringify(doc))
    await expect(svc.resumeRun("busy")).rejects.toThrow("still running in another OpenCode process")
  })
})

describe("transcripts", () => {
  it("maps text, reasoning and tool parts, and clips large outputs", async () => {
    const { toTranscript } = await import("../src/service/service")
    const out = toTranscript("ses_x", [
      { type: "user", content: [{ type: "text", text: "hi" }] },
      {
        type: "assistant",
        model: { providerID: "p", id: "m" },
        content: [
          { type: "reasoning", text: "thinking" },
          {
            type: "tool",
            name: "read",
            state: {
              status: "completed",
              input: { path: "a.ts" },
              content: [{ type: "text", text: "x".repeat(25_000) }],
            },
          },
          { type: "text", text: "done" },
        ],
      },
    ])
    expect(out.messages.map((m) => m.role)).toEqual(["user", "assistant"])
    const tool = out.messages[1]!.parts[1]!.tool!
    expect(tool.name).toBe("read")
    expect(tool.input).toContain('"path": "a.ts"')
    expect(tool.output!.length).toBeLessThan(21_000)
    expect(out.clipped).toBe(true)
    expect(out.messages[1]!.model).toBe("p/m")
  })

  it("finds each turn's start in a shared session, including a repeated prompt", async () => {
    const { turnBoundaries, toTranscript } = await import("../src/service/service")
    const out = toTranscript("ses_x", [
      { type: "user", content: [{ type: "text", text: "review" }] },
      { type: "assistant", content: [{ type: "text", text: "a1" }] },
      { type: "user", content: [{ type: "text", text: "fix" }] },
      { type: "assistant", content: [{ type: "text", text: "a2" }] },
      { type: "user", content: [{ type: "text", text: "review" }] },
      { type: "assistant", content: [{ type: "text", text: "a3" }] },
    ])
    const bounds = turnBoundaries(out.messages, [
      { ordinal: 1, prompt: "review" },
      { ordinal: 2, prompt: "fix" },
      { ordinal: 3, prompt: "review" },
    ])
    // A verbatim repeat resolves to the LATER occurrence: turns advance, so the first "review" cannot be turn 3.
    expect([...bounds.entries()]).toEqual([
      [1, 0],
      [2, 2],
      [3, 4],
    ])
  })

  it("leaves an unmatched prompt out instead of guessing a boundary", async () => {
    const { turnBoundaries, toTranscript } = await import("../src/service/service")
    const out = toTranscript("ses_x", [
      { type: "user", content: [{ type: "text", text: "review" }] },
      { type: "assistant", content: [{ type: "text", text: "a1" }] },
    ])
    const bounds = turnBoundaries(out.messages, [
      { ordinal: 1, prompt: "review" },
      { ordinal: 2, prompt: "a prompt the host never sent" },
    ])
    expect(bounds.has(2)).toBe(false)
  })

  it("matches the prompt a helper-session directive rides on: the sent text carries it as a suffix", async () => {
    const { turnBoundaries, toTranscript } = await import("../src/service/service")
    const out = toTranscript("ses_x", [
      {
        type: "user",
        content: [{ type: "text", text: "review\n\nHelper sessions: create them with `session.create` …" }],
      },
      { type: "assistant", content: [{ type: "text", text: "a1" }] },
    ])
    const bounds = turnBoundaries(out.messages, [{ ordinal: 1, prompt: "review" }])
    expect([...bounds.entries()]).toEqual([[1, 0]])
  })

  it("matches a restarted Unit's turn: the opening carries the restart prefix before the prompt", async () => {
    const { turnBoundaries, toTranscript } = await import("../src/service/service")
    const { RESTART_TURN_PREFIX } = await import("../src/helper-marker")
    const out = toTranscript("ses_x", [
      { type: "user", content: [{ type: "text", text: "review" }] },
      { type: "assistant", content: [{ type: "text", text: "a1" }] },
      {
        type: "user",
        content: [
          {
            type: "text",
            text: `${RESTART_TURN_PREFIX}review\n\nHelper sessions: create them with \`session.create\` …`,
          },
        ],
      },
      { type: "assistant", content: [{ type: "text", text: "a2" }] },
    ])
    const bounds = turnBoundaries(out.messages, [
      { ordinal: 1, prompt: "review" },
      { ordinal: 2, prompt: "review" },
    ])
    expect([...bounds.entries()]).toEqual([
      [1, 0],
      [2, 2],
    ])
  })

  it("a user reply that merely starts with a prompt is not that turn's opening", async () => {
    const { turnBoundaries, toTranscript } = await import("../src/service/service")
    const prompt = "continue\n\nHelper sessions: create them with `session.create` …"
    const out = toTranscript("ses_x", [
      { type: "user", content: [{ type: "text", text: prompt }] },
      { type: "assistant", content: [{ type: "text", text: "a1" }] },
      // An ask answer in the shared session that happens to begin with the next turn's prompt.
      { type: "user", content: [{ type: "text", text: "continue with option B" }] },
      { type: "assistant", content: [{ type: "text", text: "a2" }] },
      { type: "user", content: [{ type: "text", text: prompt }] },
      { type: "assistant", content: [{ type: "text", text: "a3" }] },
    ])
    const bounds = turnBoundaries(out.messages, [
      { ordinal: 1, prompt: "continue" },
      { ordinal: 2, prompt: "continue" },
    ])
    // The bare-prefix reply is skipped; turn 2 opens at the real directed prompt.
    expect([...bounds.entries()]).toEqual([
      [1, 0],
      [2, 4],
    ])
  })

  it("a continued Unit's transcript is its own turn; `whole` returns the conversation", async () => {
    const { service: svc } = service({ approved: true })
    const started = await svc.startRun({
      source: `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"
export default defineWorkflow({
  meta: { name: "convo", description: "two turns in one session" },
  async run({ agent }) {
    const first = await agent("first turn", { label: "one", keepSession: true })
    await first.ask("second turn", { label: "two" })
    return "done"
  },
})
`,
      parentSessionID: "p",
    })
    const { run } = await started.done
    const units = run.units.toSorted((a, b) => a.ordinal - b.ordinal)
    expect(units).toHaveLength(2)
    const second = units[1]!

    const own = await svc.getTranscript(run.runId, second.unitId)
    expect(own.turns).toBe(2)
    expect(own.earlier).toBe(2)
    // Only the second turn: its prompt and its answer, nothing from the first.
    expect(own.messages.map((message) => message.role)).toEqual(["user", "assistant"])
    expect(own.messages[0]!.parts[0]).toMatchObject({ text: expect.stringContaining("second turn") })

    const whole = await svc.getTranscript(run.runId, second.unitId, { whole: true })
    expect(whole.turns).toBe(2)
    expect(whole.earlier).toBeUndefined()
    expect(whole.messages.length).toBeGreaterThan(own.messages.length)

    // The first turn is the whole session from its own start: no `earlier`, and it does not include turn two.
    const firstTurn = await svc.getTranscript(run.runId, units[0]!.unitId)
    expect(firstTurn.earlier).toBeUndefined()
    expect(firstTurn.messages.map((message) => message.role)).toEqual(["user", "assistant"])
    expect(firstTurn.messages[0]!.parts[0]).toMatchObject({ text: expect.stringContaining("first turn") })
  })
})

describe("settings — what the desktop settings page reads and writes", () => {
  const made: string[] = []
  afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true, force: true }))))
  const fresh = async (prefix = "wf-settings-") => {
    const dir = await mkdtemp(path.join(os.tmpdir(), prefix))
    made.push(dir)
    return dir
  }
  /** The protocol error code a call failed with ("resolved" when it did not fail). */
  const codeOf = async (run: () => Promise<unknown>): Promise<string> => {
    try {
      await run()
      return "resolved"
    } catch (error) {
      return error instanceof WorkflowProtocolError ? error.code : `unexpected: ${String(error)}`
    }
  }
  /** Set an env var for the calls inside `try`, restoring whatever was there before. */
  const withEnv = (key: string, value: string | undefined, run: () => Promise<void>): Promise<void> => {
    const prev = process.env[key]
    const restore = () => {
      if (prev === undefined) delete process.env[key]
      else process.env[key] = prev
    }
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
    return run().then(restore, (error) => {
      restore()
      throw error
    })
  }

  it("settings() reports the effective config, defaults, inline approval, dirs and project-config flag", async () => {
    const { service: svc } = service({
      approved: true,
      config: parseConfig({ inline: "bogus", maxConcurrentUnits: 2 }),
    })
    delete process.env.OPENCODE_DISABLE_PROJECT_CONFIG
    delete process.env.OPENCODE_CONFIG_PROJECT_DISABLE
    const out = await svc.settings()
    // `config` is the parsed options (invalid `inline` fell back to the default; the valid limit is kept)…
    expect(out.config).toEqual({ ...DEFAULT_CONFIG, inline: "ask", maxConcurrentUnits: 2 })
    // …`defaults` is DEFAULT_CONFIG itself.
    expect(out.defaults).toEqual(DEFAULT_CONFIG)
    expect(out.inlineApproval).toBe(true)
    expect(out.projectConfig).toBe(true)
    expect(out.globalDir).toBe(globalConfigDir())
    // The plugin's own directory on disk (for the "record written by a path install" case).
    expect(out.packageDir.endsWith(path.join("packages", "plugin"))).toBe(true)
    // The output speaks the protocol shape the RPC will publish.
    expect(SettingsOutput.parse(out)).toEqual(out)
  })

  it("settings() points defaultFile at the existing global opencode.json(c), else <globalDir>/opencode.jsonc", async () => {
    const root = await fresh("wf-settings-xdg-")
    await withEnv("XDG_CONFIG_HOME", path.join(root, "xdg"), async () => {
      const { service: svc } = service()
      const dir = globalConfigDir()
      expect(dir).toBe(path.join(root, "xdg", "opencode"))
      // The page receives real-pathed files (entry paths arrive realpath'd), so compare canonically —
      // a temp dir on macOS lives under a symlinked prefix.
      const real = realish(dir)
      // Nothing exists yet: the file OpenCode itself would create.
      expect((await svc.settings()).defaultFile).toBe(path.join(real, "opencode.jsonc"))
      // An existing opencode.json is preferred over the not-yet-existing jsonc…
      await Bun.write(path.join(dir, "opencode.json"), "{}")
      expect((await svc.settings()).defaultFile).toBe(path.join(real, "opencode.json"))
      // …and when both exist the jsonc wins, like OpenCode's own config writer (last existing candidate).
      await Bun.write(path.join(dir, "opencode.jsonc"), "{}")
      expect((await svc.settings()).defaultFile).toBe(path.join(real, "opencode.jsonc"))
    })
  })

  it("settings() reports projectConfig: false when project configs are disabled by env", async () => {
    const { service: svc } = service()
    await withEnv("OPENCODE_DISABLE_PROJECT_CONFIG", undefined, async () => {
      await withEnv("OPENCODE_CONFIG_PROJECT_DISABLE", undefined, async () => {
        expect((await svc.settings()).projectConfig).toBe(true)
      })
      expect((await svc.settings()).projectConfig).toBe(true)
    })
    await withEnv("OPENCODE_DISABLE_PROJECT_CONFIG", "true", async () => {
      expect((await svc.settings()).projectConfig).toBe(false)
    })
    // The documented alias.
    await withEnv("OPENCODE_CONFIG_PROJECT_DISABLE", "1", async () => {
      expect((await svc.settings()).projectConfig).toBe(false)
    })
  })

  it("resetInlineApproval clears the project approval, so the inline gate asks again", async () => {
    const location = await fresh("wf-settings-reset-")
    const { service: svc } = service({ location, approved: true })
    expect((await svc.settings()).inlineApproval).toBe(true)
    await svc.resetInlineApproval()
    expect((await svc.settings()).inlineApproval).toBe(false)
    // inlineGate now falls through to a person: an unattached save is refused again, and the script never loads.
    await expect(svc.saveInline(sideEffect("wfResetGate"), "kept", "p")).rejects.toThrow("no one approved")
    expect(marked("wfResetGate")).toBe(false)
  })

  it("saveSettings applies a patch to an allowed config file and keeps the rest verbatim", async () => {
    const location = await fresh()
    const file = path.join(location, "opencode.jsonc")
    await Bun.write(file, '{\n  // kept\n  "plugins": []\n}\n')
    const { service: svc } = service({ location })
    const result = await svc.saveSettings({ file, patch: { maxConcurrentUnits: 3, "limits.maxUnits": 7 } })
    expect(result).toEqual({ ok: true, file })
    const errors: ParseError[] = []
    const parsed = parse(await Bun.file(file).text(), errors, { allowTrailingComma: true })
    expect(errors).toEqual([])
    expect(parsed).toEqual({
      plugins: [{ package: PLUGIN_NAME, options: { maxConcurrentUnits: 3, limits: { maxUnits: 7 } } }],
    })
    expect(await Bun.file(file).text()).toContain("// kept")
  })

  it("saveSettings({ removeEntry: true }) removes our entry and keeps the rest", async () => {
    const location = await fresh()
    const file = path.join(location, "opencode.json")
    await Bun.write(
      file,
      JSON.stringify({ plugins: [{ package: "other/pkg" }, { package: PLUGIN_NAME, options: { notify: false } }] }),
    )
    const { service: svc } = service({ location })
    expect(await svc.saveSettings({ file, removeEntry: true })).toEqual({ ok: true, file })
    const errors: ParseError[] = []
    const parsed = parse(await Bun.file(file).text(), errors, { allowTrailingComma: true })
    expect(errors).toEqual([])
    expect(parsed).toEqual({ plugins: [{ package: "other/pkg" }] })
  })

  it("saveSettings refuses a file outside the editable locations: forbidden, naming the path", async () => {
    const location = await fresh()
    const outside = await fresh("wf-settings-outside-")
    const file = path.join(outside, "opencode.jsonc") // the right name, but not a config location for this project
    await Bun.write(file, "{}")
    const { service: svc } = service({ location })
    expect(await codeOf(() => svc.saveSettings({ file, patch: { notify: false } }))).toBe("forbidden")
    await expect(svc.saveSettings({ file, patch: { notify: false } })).rejects.toThrow(file)
    await expect(svc.saveSettings({ file, patch: { notify: false } })).rejects.toThrow(
      "which the settings page does not edit",
    )
    // The wrong file name is refused the same way — and nothing was written anywhere.
    expect(await codeOf(() => svc.saveSettings({ file: path.join(location, "config.json"), patch: {} }))).toBe(
      "forbidden",
    )
    expect(await Bun.file(file).text()).toBe("{}")
  })

  it("saveSettings rejects an invalid patch with invalid_args and writes nothing", async () => {
    const location = await fresh()
    const file = path.join(location, "opencode.jsonc")
    const original = '{\n  "plugins": []\n}\n'
    await Bun.write(file, original)
    const { service: svc } = service({ location })
    expect(await codeOf(() => svc.saveSettings({ file, patch: { "gateway.port": 70_000 } }))).toBe("invalid_args")
    expect(await codeOf(() => svc.saveSettings({ file, patch: { "not.an.option": 1 } }))).toBe("invalid_args")
    expect(await Bun.file(file).text()).toBe(original)
  })

  it("saveSettings reports an unparseable file as invalid_state", async () => {
    const location = await fresh()
    const file = path.join(location, "opencode.json")
    await Bun.write(file, "{ not json ]")
    const { service: svc } = service({ location })
    expect(await codeOf(() => svc.saveSettings({ file, patch: { notify: false } }))).toBe("invalid_state")
  })
})

/**
 * Stage 3 of plan web-interactions-form-answer-fit: the "service → store" link of the chain that must carry an
 * answer given outside the desktop (web form via the Gateway route, or any RPC) to the desktop panel. The call
 * lands in `service.replyInteraction` → `broker.reply` → `store.apply("interaction.resolved")` →
 * `store.subscribe`. The Gateway hooks exactly this seam (`gateway/server.ts`) and that is all the web needs.
 * The only bridge that re-emits protocol events onto the OpenCode bus `rpc.workflow.event` — the stream the
 * desktop panel reads (`gui-ps/host.ts` `subscribeEvents` over `Server.OnEvent`) — is the plugin's rpc bridge
 * (`host/plugin.ts`, `unsubscribeRpc`), subscribed to its OWN location's `service.deps.store`.
 *
 * Stage-3 verdict: THIS link is intact — the test below is green: a store subscriber receives
 * `interaction.resolved` with the correct `data.interactionId`/`answers`, and the pending card leaves
 * `run.interactions`. The rest of the chain, by code: the reducer applies the event correctly
 * (`ui/state.ts` `applyToRun` case "interaction.resolved" removes the card); the panel renders the card from
 * the live state (`gui-ps/views.ts` `run.interactions[0]`) and `onNotice` (`gui-ps/model.ts`) only raises
 * toasts; the catch-up is structurally sound — the heartbeat every 20 s (`HEARTBEAT_SECONDS`) calls
 * `sync.poll()` → `catchup(state.seq)` → RPC `eventsSince` (window `EVENT_WINDOW = 5000`, `runs.ts`;
 * `ATTACH_TTL_MS` only bounds the attach surface).
 *
 * THE GAP (stage 4's target) is DELIVERY inside the desktop host VM: `rpc.events.emit("event", …)`
 * (`host/plugin.ts`, failures swallowed) → OpenCode bus → `Server.OnEvent("rpc.workflow.event",
 * { allServers: true })` in the sandbox (`gui-ps/host.ts`, which expects a `{ data: ProtocolEvent }`
 * envelope). Bun fixtures cannot cover it — there is no VM host here. Two suspects in order: (1) the bus
 * events never reach the VM, or reach it in a different envelope (if the host delivers the ProtocolEvent
 * itself, `event.data` is the inner payload and the reducer silently drops it as a foreign event at
 * `ui/state.ts` `applyEvent` because `event.location` is undefined); (2) if a stuck card outlives the 20 s
 * heartbeat in practice, the VM heartbeat itself (`task.delay`) or the busy-queue (`GuiSync.receive` while
 * `busy`) is also suspect — instrument `subscribeEvents` and `poll()` in the VM first. Note the
 * multi-location asymmetry seen along the way: run-scoped RPC methods resolve the owning instance
 * (`serviceForRun`), but `listRuns`/`eventsSince`/`attach` and the bridge subscription serve the instance's
 * own location only, so a Run of another location is neither listed nor catch-up-able from a panel bound to
 * its own directory (the observed stuck-card repro must be the same-location case).
 *
 * Stage-4 verdict: suspect (1) is refuted by the installed host types (`@opencode/plugin` 2.6.7): `Server.OnEvent`
 * fires `ServerEvent<T> = { type, data: T, … }` and the RPC runtime publishes the emitted payload as `data`
 * verbatim (`rpc-runtime`'s `event()` validates `event.data` against the event schema), so `gui-ps/host.ts`
 * unwraps it correctly; suspect (2) is VM-runtime behavior unverifiable from bun. The actual in-repo gap was the
 * state that HOLDS the card: the desktop's answer mode (`PanelState.answer`) was never pruned when the
 * interaction settled elsewhere — the TUI has that prune (`src/tui/views.tsx`), the Psychoscript port lost it
 * (its `ask.settledElsewhere` copy existed in every locale catalog with no user). Stage 4 restored it:
 * `settledElsewhere` (`src/ui/answer.ts`, regression-tested in `test/tui/answer.test.ts`) wired into the run
 * pane (`gui-ps/views.ts`), so any state refresh — live event or heartbeat catch-up — clears the held form.
 */
describe("an API answer reaches store subscribers as interaction.resolved", () => {
  it("replyInteraction publishes the resolved record with the answered interactionId, and the pending card leaves", async () => {
    const { service: svc, store } = service({ attached: true })
    const resolved: Array<{ seq: number; runId: string; data: { interactionId: string; answers?: string[][] } }> = []
    const off = store.subscribe((event) => {
      if (event.type === "interaction.resolved")
        resolved.push({
          seq: event.seq,
          runId: event.runId,
          data: event.data as { interactionId: string; answers?: string[][] },
        })
    })

    const started = await svc.startRun({ source: sideEffect("wfAnswerEvent"), parentSessionID: "p" })
    let pending = store.get(started.runId)?.interactions[0]
    for (let tries = 0; !pending && tries < 50; tries++) {
      await Bun.sleep(10)
      pending = store.get(started.runId)?.interactions[0]
    }
    expect(pending?.approval?.action).toBe("run")

    // The web form / RPC path: the same call the Gateway route and the rpc bridge make.
    await svc.replyInteraction(started.runId, pending!.interactionId, [["Run once"]])
    await started.done

    const record = resolved.find((entry) => entry.runId === started.runId)
    expect(record).toBeDefined()
    expect(record!.data.interactionId).toBe(pending!.interactionId)
    expect(record!.data.answers).toEqual([["Run once"]])
    // The reducer's input is correct: the card is out of the live state the panel renders from.
    expect(store.get(started.runId)?.interactions).toEqual([])
    off()
  })

  it("replyInteraction tells an unknown or settled interaction from an answer that does not fit", async () => {
    const { service: svc, store } = service({ attached: true })
    const started = await svc.startRun({ source: sideEffect("wfAnswerFit"), parentSessionID: "p" })
    let pending = store.get(started.runId)?.interactions[0]
    for (let tries = 0; !pending && tries < 50; tries++) {
      await Bun.sleep(10)
      pending = store.get(started.runId)?.interactions[0]
    }
    expect(pending?.approval?.action).toBe("run")

    // Distinct conflict texts over the same error kind: already-answered/absent vs mismatched answer.
    await expect(svc.replyInteraction(started.runId, "no-such-interaction", [["Run once"]])).rejects.toThrow(
      "That interaction is not pending.",
    )
    await expect(svc.replyInteraction(started.runId, pending!.interactionId, [["Bogus"]])).rejects.toThrow(
      "The answer does not fit this interaction's options.",
    )

    // Clean up: the bad answer left the approval pending.
    await svc.replyInteraction(started.runId, pending!.interactionId, [["Run once"]])
    await started.done
  })
})

describe("parseConfig — startMode", () => {
  it("defaults to background when the option is absent", () => {
    expect(parseConfig(undefined).startMode).toBe("background")
    expect(parseConfig({}).startMode).toBe("background")
  })
  it("keeps startMode: sync", () => {
    expect(parseConfig({ startMode: "sync" }).startMode).toBe("sync")
  })
  it("keeps startMode: background", () => {
    expect(parseConfig({ startMode: "background" }).startMode).toBe("background")
  })
  it("falls back to background for any other value", () => {
    expect(parseConfig({ startMode: "bogus" }).startMode).toBe("background")
    expect(parseConfig({ startMode: 1 }).startMode).toBe("background")
  })
})

describe("startRun — plugin ask grace from the config", () => {
  const askWf = `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"
export default defineWorkflow({
  meta: { name: "grace", description: "asks once" },
  async run(ctx) {
    return await ctx.ask(
      [{ header: "Env", prompt: "Which?", options: [{ label: "A", description: "" }] }],
      { fallback: [["A"]] },
    )
  },
})
`

  it("askGraceMinutes 5 gives script asks a 300000ms deadline; 0 leaves none", async () => {
    const location = await mkdtemp(path.join(os.tmpdir(), "wf-grace-"))
    const five = service({
      approved: true,
      attached: true,
      location,
      config: { ...DEFAULT_CONFIG, askGraceMinutes: 5 },
    })
    const started = await five.service.startRun({ source: askWf, parentSessionID: "p" })
    await new Promise((resolve) => setTimeout(resolve, 20))
    const interaction = five.store.get(started.runId)!.interactions[0]!
    expect(Math.abs(interaction.graceEndsAt! - (interaction.raisedAt + 300000)) <= 5).toBe(true)
    five.service.stopRun(started.runId)
    await started.done
    await rm(location, { recursive: true, force: true })

    const none = service({
      approved: true,
      attached: true,
      location,
      config: { ...DEFAULT_CONFIG, askGraceMinutes: 0 },
    })
    const quiet = await none.service.startRun({ source: askWf, parentSessionID: "p" })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(none.store.get(quiet.runId)!.interactions[0]!.graceEndsAt).toBeNull()
    none.service.stopRun(quiet.runId)
    await quiet.done
    await rm(location, { recursive: true, force: true })
  })
})
