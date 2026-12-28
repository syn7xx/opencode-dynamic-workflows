import { afterEach, describe, expect, test } from "bun:test"

import { setLocale } from "../src/i18n/i18n"
import { ixHeader, ixPrompt, serverMessage } from "../src/server-text"

// The locale signal is module state shared across test files in one `bun test` run: leave it at `en`,
// or later files (api.test.ts asserts English copy) see whatever language the last test picked.
afterEach(() => setLocale("en"))

// Copied verbatim from the server (packages/plugin/src/broker.ts: the `Permission:` and inline-Workflow prompts;
// packages/plugin/src/service/service.ts: `session is gone`). The UI parses that wording: a change there must be
// mirrored in server-text.ts and the catalogs.
const SERVER = {
  permissionHeader: "Permission: read",
  permissionPrompt: "A Unit wants to read: notes.txt, ../shared/plan.md",
  permissionNoResource: "A Unit wants to bash: (no resource)",
  saveHeader: "Save inline Workflow?",
  savePrompt:
    "A model wants to save an inline Workflow as my-flow (120 bytes, sha256 abc123def456). " +
    "A saved Workflow runs by name, without approval, with your permissions.",
  runHeader: "Run inline Workflow?",
  runPrompt:
    "A model wants to run an inline Workflow (120 bytes, sha256 abc123def456). " +
    "Inline Workflows run with your permissions inside the OpenCode service.",
  sessionGone: "The Unit's session is gone (Session not found).",
}

describe("server wording", () => {
  test("English reproduces the server's wording: the catalogs mirror what the UI parses", () => {
    setLocale("en")
    expect(ixHeader(SERVER.permissionHeader)).toBe(SERVER.permissionHeader)
    expect(ixPrompt(SERVER.permissionPrompt)).toBe(SERVER.permissionPrompt)
    expect(ixPrompt(SERVER.permissionNoResource)).toBe(SERVER.permissionNoResource)
    expect(ixHeader(SERVER.saveHeader)).toBe(SERVER.saveHeader)
    expect(ixPrompt(SERVER.savePrompt)).toBe(SERVER.savePrompt)
    expect(ixHeader(SERVER.runHeader)).toBe(SERVER.runHeader)
    expect(ixPrompt(SERVER.runPrompt)).toBe(SERVER.runPrompt)
    expect(serverMessage(SERVER.sessionGone)).toBe(SERVER.sessionGone)
  })

  test("Russian localizes the known shapes", () => {
    setLocale("ru")
    expect(ixHeader(SERVER.permissionHeader)).toBe("Разрешение: read")
    expect(ixPrompt(SERVER.permissionPrompt)).toBe("Запрос юнита — read: notes.txt, ../shared/plan.md")
    expect(ixPrompt(SERVER.permissionNoResource)).toBe("Запрос юнита — bash: (нет ресурса)")
    expect(ixHeader(SERVER.saveHeader)).toBe("Сохранить встроенный воркфлоу?")
    expect(ixPrompt(SERVER.savePrompt)).toBe(
      "Модель хочет сохранить встроенный воркфлоу как «my-flow» (120 байт, sha256 abc123def456). " +
        "Сохранённый воркфлоу запускается по имени, без подтверждения, с вашими правами.",
    )
    expect(ixHeader(SERVER.runHeader)).toBe("Запустить встроенный воркфлоу?")
    expect(ixPrompt(SERVER.runPrompt)).toBe(
      "Модель хочет запустить встроенный воркфлоу (120 байт, sha256 abc123def456). " +
        "Встроенные воркфлоу выполняются с вашими правами внутри сервиса OpenCode.",
    )
    expect(serverMessage(SERVER.sessionGone)).toBe("Сессия юнита недоступна (Session not found).")
  })

  test("wording the UI does not know shows verbatim", () => {
    setLocale("ru")
    expect(ixHeader("Approve deployment?")).toBe("Approve deployment?")
    expect(ixPrompt("Deploy to production?")).toBe("Deploy to production?")
    expect(serverMessage("Something else went wrong.")).toBe("Something else went wrong.")
  })
})
